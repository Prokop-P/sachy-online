(function (root) {
  'use strict';

  const { Chess } = root.ChessEngine;

  const PEER_PREFIX = 'sachy-cz-v1-';
  const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const TIME_CONTROLS = {
    unlimited: { id: 'unlimited', initial: 0, increment: 0 },
    '1+0': { id: '1+0', initial: 60, increment: 0 },
    '3+0': { id: '3+0', initial: 180, increment: 0 },
    '3+2': { id: '3+2', initial: 180, increment: 2 },
    '5+0': { id: '5+0', initial: 300, increment: 0 },
    '5+3': { id: '5+3', initial: 300, increment: 3 },
    '10+0': { id: '10+0', initial: 600, increment: 0 },
    '15+10': { id: '15+10', initial: 900, increment: 10 },
  };

  const ICE_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  };

  function randomCode(len = 6) {
    const arr = new Uint8Array(len);
    crypto.getRandomValues(arr);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += ROOM_ALPHABET[arr[i] % ROOM_ALPHABET.length];
    }
    return out;
  }

  function randomToken() {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function sanitizeName(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const s = raw.trim().replace(/\s+/g, ' ').slice(0, 24);
    return s || fallback;
  }

  function createPeerInstance(id) {
    if (typeof root.Peer !== 'function') {
      throw new Error('Knihovna pro online spojení se nepodařila načíst. Zkontroluj připojení k internetu.');
    }
    const opts = { debug: 0, config: ICE_CONFIG };
    return id ? new root.Peer(id, opts) : new root.Peer(opts);
  }

  function createHostSession({ name, colorPref, timeControlId, customRules = true, onMessage, onStatus }) {
    const roomCode = randomCode(6);
    const timeControl = TIME_CONTROLS[timeControlId] || TIME_CONTROLS.unlimited;
    let hostColor = colorPref;
    if (hostColor !== 'w' && hostColor !== 'b') {
      hostColor = Math.random() < 0.5 ? 'w' : 'b';
    }
    const hostToken = randomToken();
    const hostName = sanitizeName(name, hostColor === 'w' ? 'Bílý hráč' : 'Černý hráč');
    const useCustom = Boolean(customRules);

    const room = {
      code: roomCode,
      customRules: useCustom,
      chess: new Chess(undefined, { customRules: useCustom }),
      timeControl,
      players: { w: null, b: null },
      status: 'waiting',
      result: null,
      clocks: { w: timeControl.initial * 1000, b: timeControl.initial * 1000 },
      clockRunning: false,
      lastTickAt: null,
      drawOffer: null,
      rematchOffer: null,
      chat: [],
      gameNumber: 1,
    };

    room.players[hostColor] = {
      token: hostToken,
      color: hostColor,
      name: hostName,
      connected: true,
      isHost: true,
      conns: new Set(),
    };

    const connMeta = new Map(); // conn -> { role, color, token, lastChatAt }
    const allConns = new Set();
    let peer = null;
    let closed = false;

    function getHostColor() {
      return room.players.w && room.players.w.isHost ? 'w' : 'b';
    }

    function getEffectiveClocks(now = Date.now()) {
      const clocks = { w: room.clocks.w, b: room.clocks.b };
      if (room.timeControl.initial > 0 && room.status === 'playing' && room.clockRunning && room.lastTickAt !== null) {
        const turn = room.chess.turn();
        clocks[turn] = Math.max(0, clocks[turn] - Math.max(0, now - room.lastTickAt));
      }
      return clocks;
    }

    function syncClocks(now = Date.now()) {
      if (room.timeControl.initial <= 0) return;
      if (room.status === 'playing' && room.clockRunning && room.lastTickAt !== null) {
        const turn = room.chess.turn();
        room.clocks[turn] = Math.max(0, room.clocks[turn] - Math.max(0, now - room.lastTickAt));
        room.lastTickAt = now;
      }
    }

    function spectatorCount() {
      let count = 0;
      for (const meta of connMeta.values()) {
        if (meta.role === 'spectator') count++;
      }
      return count;
    }

    function buildState(extra = null) {
      const now = Date.now();
      const history = room.chess.history;
      const lastMove = history.length > 0 ? history[history.length - 1] : null;
      const inCheck = room.chess.inCheck();
      const st = {
        type: 'state',
        roomCode: room.code,
        customRules: room.customRules,
        status: room.status,
        result: room.result,
        gameNumber: room.gameNumber,
        fen: room.chess.fen(),
        turn: room.chess.turn(),
        inCheck,
        checkSquare: inCheck ? room.chess.kingSquare() : -1,
        history: history.map((m) => ({
          from: m.from,
          to: m.to,
          san: m.san,
          piece: m.piece,
          color: m.color,
          captured: m.captured,
          promotion: m.promotion,
          flags: m.flags,
        })),
        lastMove: lastMove ? { from: lastMove.from, to: lastMove.to } : null,
        captured: room.chess.capturedPieces(),
        timeControl: room.timeControl,
        clocks: getEffectiveClocks(now),
        clockRunning: room.clockRunning,
        serverNow: now,
        players: {
          w: room.players.w ? { name: room.players.w.name, connected: room.players.w.connected } : null,
          b: room.players.b ? { name: room.players.b.name, connected: room.players.b.connected } : null,
        },
        spectatorCount: spectatorCount(),
        drawOffer: room.drawOffer,
        rematchOffer: room.rematchOffer,
        chat: room.chat,
      };
      if (extra) Object.assign(st, extra);
      return st;
    }

    function sendToConn(conn, payload) {
      if (conn && conn.open) {
        try { conn.send(payload); } catch {}
      }
    }

    function broadcast(payload) {
      onMessage(payload);
      for (const conn of allConns) {
        sendToConn(conn, payload);
      }
    }

    function broadcastState(extra = null) {
      broadcast(buildState(extra));
    }

    function addSystemChat(text) {
      room.chat.push({
        id: randomToken().slice(0, 10),
        system: true,
        text,
        ts: Date.now(),
      });
      if (room.chat.length > 100) room.chat.shift();
    }

    function endGame(winner, reason, sysMsg) {
      if (room.status === 'ended') return;
      syncClocks();
      room.status = 'ended';
      room.clockRunning = false;
      room.lastTickAt = null;
      room.drawOffer = null;
      room.result = { winner, reason };
      if (sysMsg) addSystemChat(sysMsg);
      broadcastState({ event: 'game_over' });
    }

    function startRematch() {
      const oldW = room.players.w;
      const oldB = room.players.b;
      if (!oldW || !oldB) return;

      oldW.color = 'b';
      oldB.color = 'w';
      room.players.w = oldB;
      room.players.b = oldW;

      for (const c of ['w', 'b']) {
        const p = room.players[c];
        for (const conn of p.conns) {
          const meta = connMeta.get(conn);
          if (meta) meta.color = c;
        }
      }

      room.chess.reset();
      room.status = 'playing';
      room.result = null;
      room.clocks = {
        w: room.timeControl.initial * 1000,
        b: room.timeControl.initial * 1000,
      };
      room.clockRunning = false;
      room.lastTickAt = null;
      room.drawOffer = null;
      room.rematchOffer = null;
      room.gameNumber += 1;

      addSystemChat(`Nová partie #${room.gameNumber} začala! Barvy byly prohozeny.`);

      for (const c of ['w', 'b']) {
        const p = room.players[c];
        const seatMsg = {
          type: 'seat',
          roomCode: room.code,
          role: 'player',
          color: c,
          token: p.token,
          name: p.name,
        };
        if (p.isHost) {
          onMessage(seatMsg);
        } else {
          for (const conn of p.conns) sendToConn(conn, seatMsg);
        }
      }

      broadcastState({ event: 'rematch_start' });
    }

    function sendError(sender, message) {
      const err = { type: 'error', message };
      if (sender === 'host') onMessage(err);
      else sendToConn(sender, err);
    }

    function handleCommand(sender, meta, msg) {
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'join' && sender !== 'host') {
        const providedToken = typeof msg.token === 'string' && msg.token ? msg.token : null;
        let role = 'spectator';
        let color = null;
        let token = null;
        let playerName = sanitizeName(msg.name, '');

        if (providedToken) {
          for (const c of ['w', 'b']) {
            const p = room.players[c];
            if (p && !p.isHost && p.token === providedToken) {
              role = 'player';
              color = c;
              token = p.token;
              if (playerName) p.name = playerName;
              p.conns.add(sender);
              p.connected = true;
              playerName = p.name;
              break;
            }
          }
        }

        if (role === 'spectator') {
          const empty = !room.players.w ? 'w' : (!room.players.b ? 'b' : null);
          if (empty) {
            token = randomToken();
            const defName = empty === 'w' ? 'Bílý hráč' : 'Černý hráč';
            playerName = playerName || defName;
            room.players[empty] = {
              token,
              color: empty,
              name: playerName,
              connected: true,
              isHost: false,
              conns: new Set([sender]),
            };
            role = 'player';
            color = empty;
            if (room.players.w && room.players.b && room.status === 'waiting') {
              room.status = 'playing';
              addSystemChat(`${playerName} se připojil. Partie může začít! Na tahu je bílý.`);
            }
          } else {
            playerName = playerName || 'Divák';
          }
        }

        meta.role = role;
        meta.color = color;
        meta.token = token;

        sendToConn(sender, {
          type: 'seat',
          roomCode: room.code,
          role,
          color,
          token,
          name: playerName,
        });
        broadcastState();
        return;
      }

      if (msg.type === 'move') {
        if (meta.role !== 'player' || !meta.color) {
          sendError(sender, 'Diváci nemohou provádět tahy.');
          return;
        }
        if (room.status !== 'playing') {
          sendError(sender, 'Partie právě neprobíhá.');
          return;
        }
        if (room.chess.turn() !== meta.color) {
          sendError(sender, 'Není váš tah.');
          return;
        }

        const now = Date.now();
        if (room.timeControl.initial > 0 && room.clockRunning && room.lastTickAt !== null) {
          syncClocks(now);
          if (room.clocks[meta.color] <= 0) {
            const winner = meta.color === 'w' ? 'b' : 'w';
            endGame(winner, 'timeout', `${meta.color === 'w' ? 'Bílému' : 'Černému'} vypršel čas.`);
            return;
          }
        }

        const moved = room.chess.move({ from: msg.from, to: msg.to, promotion: msg.promotion });
        if (!moved) {
          sendError(sender, 'Neplatný tah.');
          return;
        }

        if (room.timeControl.initial > 0) {
          if (room.clockRunning) {
            room.clocks[meta.color] += room.timeControl.increment * 1000;
          }
          room.clockRunning = true;
          room.lastTickAt = now;
        }

        if (room.drawOffer && room.drawOffer !== meta.color) {
          room.drawOffer = null;
        }

        const status = room.chess.status();
        let event = 'move';
        if (moved.flags === 'castle-k' || moved.flags === 'castle-q') event = 'castle';
        else if (moved.promotion) event = 'promote';
        else if (moved.captured) event = 'capture';
        if (room.chess.inCheck()) event = 'check';

        if (status.over) {
          const texts = {
            'queen-captured': `Král vzal královnu! Vyhrává ${status.winner === 'w' ? 'bílý' : 'černý'}.`,
            checkmate: `Šachmat! Vyhrává ${status.winner === 'w' ? 'bílý' : 'černý'}.`,
            stalemate: 'Pat! Partie končí remízou.',
            insufficient: 'Remíza pro nedostatek materiálu.',
            repetition: 'Remíza trojnásobným opakováním pozice.',
            'fifty-move': 'Remíza podle pravidla 50 tahů.',
          };
          endGame(status.winner, status.reason, texts[status.reason] || 'Konec partie.');
        } else {
          broadcastState({ event, lastMoveSan: moved.san });
        }
        return;
      }

      if (msg.type === 'resign') {
        if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
        const winner = meta.color === 'w' ? 'b' : 'w';
        const pName = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
        endGame(winner, 'resign', `${pName} se vzdal.`);
        return;
      }

      if (msg.type === 'draw_offer') {
        if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
        if (room.drawOffer === meta.color) return;
        if (room.drawOffer && room.drawOffer !== meta.color) {
          endGame(null, 'agreement', 'Hráči se dohodli na remíze.');
          return;
        }
        room.drawOffer = meta.color;
        const pName = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
        addSystemChat(`${pName} nabízí remízu.`);
        broadcastState({ event: 'draw_offer' });
        return;
      }

      if (msg.type === 'draw_respond') {
        if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
        if (!room.drawOffer || room.drawOffer === meta.color) return;
        if (msg.accept) {
          endGame(null, 'agreement', 'Remíza dohodou.');
        } else {
          room.drawOffer = null;
          const pName = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
          addSystemChat(`${pName} odmítl nabídku remízy.`);
          broadcastState({ event: 'draw_declined' });
        }
        return;
      }

      if (msg.type === 'rematch_offer') {
        if (meta.role !== 'player' || !meta.color || room.status !== 'ended') return;
        if (!room.players.w || !room.players.b) return;
        if (room.rematchOffer && room.rematchOffer !== meta.color) {
          startRematch();
          return;
        }
        room.rematchOffer = meta.color;
        const pName = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
        addSystemChat(`${pName} navrhuje odvetu.`);
        broadcastState({ event: 'rematch_offer' });
        return;
      }

      if (msg.type === 'rematch_respond') {
        if (meta.role !== 'player' || !meta.color || room.status !== 'ended') return;
        if (!room.rematchOffer || room.rematchOffer === meta.color) return;
        if (msg.accept) {
          startRematch();
        } else {
          room.rematchOffer = null;
          const pName = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
          addSystemChat(`${pName} odmítl odvetu.`);
          broadcastState();
        }
        return;
      }

      if (msg.type === 'chat') {
        if (typeof msg.text !== 'string') return;
        const text = msg.text.trim().slice(0, 300);
        if (!text) return;
        const now = Date.now();
        if (now - meta.lastChatAt < 300) return;
        meta.lastChatAt = now;

        let senderName = 'Divák';
        let senderColor = 'spectator';
        if (meta.role === 'player' && meta.color && room.players[meta.color]) {
          senderName = room.players[meta.color].name;
          senderColor = meta.color;
        }
        const entry = {
          id: randomToken().slice(0, 10),
          system: false,
          name: senderName,
          color: senderColor,
          text,
          ts: now,
        };
        room.chat.push(entry);
        if (room.chat.length > 100) room.chat.shift();
        broadcast({ type: 'chat', message: entry });
      }
    }

    const clockTimer = setInterval(() => {
      if (room.timeControl.initial <= 0 || room.status !== 'playing' || !room.clockRunning || room.lastTickAt === null) {
        return;
      }
      const now = Date.now();
      const turn = room.chess.turn();
      if (room.clocks[turn] - Math.max(0, now - room.lastTickAt) <= 0) {
        room.clocks[turn] = 0;
        const winner = turn === 'w' ? 'b' : 'w';
        endGame(winner, 'timeout', `${turn === 'w' ? 'Bílému' : 'Černému'} vypršel čas.`);
      }
    }, 250);

    try {
      peer = createPeerInstance(PEER_PREFIX + roomCode);
    } catch (err) {
      clearInterval(clockTimer);
      onMessage({ type: 'error', message: err.message });
      return { roomCode, send() {}, close() {} };
    }

    peer.on('open', () => {
      if (closed) return;
      onStatus?.('ready');
      onMessage({
        type: 'seat',
        roomCode: room.code,
        role: 'player',
        color: hostColor,
        token: hostToken,
        name: hostName,
      });
      onMessage(buildState());
    });

    peer.on('connection', (conn) => {
      const meta = { role: 'spectator', color: null, token: null, lastChatAt: 0 };
      connMeta.set(conn, meta);
      allConns.add(conn);

      conn.on('data', (data) => {
        if (closed) return;
        handleCommand(conn, meta, data);
      });

      const cleanup = () => {
        allConns.delete(conn);
        connMeta.delete(conn);
        if (meta.role === 'player' && meta.color) {
          const p = room.players[meta.color];
          if (p && !p.isHost) {
            p.conns.delete(conn);
            p.connected = p.conns.size > 0;
          }
        }
        if (!closed) broadcastState();
      };

      conn.on('close', cleanup);
      conn.on('error', cleanup);
    });

    peer.on('disconnected', () => {
      if (!closed && peer && !peer.destroyed) {
        try { peer.reconnect(); } catch {}
      }
    });

    peer.on('error', (err) => {
      if (closed) return;
      const msg = err?.type === 'unavailable-id'
        ? 'Tento kód místnosti je už obsazený. Zkus vytvořit novou hru.'
        : 'Problém s online připojením. Zkus stránku obnovit.';
      onMessage({ type: 'error', message: msg });
    });

    return {
      roomCode,
      token: hostToken,
      send(msg) {
        if (closed) return;
        const hostMeta = { role: 'player', color: getHostColor(), token: hostToken, lastChatAt: 0 };
        handleCommand('host', hostMeta, msg);
      },
      close() {
        closed = true;
        clearInterval(clockTimer);
        for (const conn of allConns) {
          try { conn.close(); } catch {}
        }
        allConns.clear();
        connMeta.clear();
        if (peer) {
          try { peer.destroy(); } catch {}
          peer = null;
        }
      },
    };
  }

  function createGuestSession({ roomCode, name, token, onMessage, onStatus }) {
    const code = String(roomCode || '').trim().toUpperCase();
    let peer = null;
    let conn = null;
    let closed = false;
    let joined = false;
    let retryCount = 0;
    let retryTimer = null;

    function connectToHost() {
      if (closed || !peer || peer.destroyed) return;
      onStatus?.('connecting');

      const c = peer.connect(PEER_PREFIX + code, { reliable: true });
      conn = c;

      const openTimeout = setTimeout(() => {
        if (!joined && !closed && conn === c && !c.open) {
          try { c.close(); } catch {}
          retryOrFail();
        }
      }, 6500);

      c.on('open', () => {
        clearTimeout(openTimeout);
        if (closed) return;
        retryCount = 0;
        c.send({
          type: 'join',
          roomCode: code,
          name: sanitizeName(name, ''),
          token: token || undefined,
        });
      });

      c.on('data', (data) => {
        if (closed) return;
        if (data && data.type === 'seat') joined = true;
        onMessage(data);
      });

      c.on('close', () => {
        clearTimeout(openTimeout);
        if (closed) return;
        if (!joined) {
          retryOrFail();
        } else {
          onStatus?.('disconnected');
          onMessage({ type: 'error', message: 'Spojení s místností bylo přerušeno.' });
        }
      });

      c.on('error', () => {
        clearTimeout(openTimeout);
        if (!closed && !joined) retryOrFail();
      });
    }

    function retryOrFail() {
      if (closed) return;
      retryCount += 1;
      if (retryCount <= 3) {
        retryTimer = setTimeout(connectToHost, 1200);
      } else {
        onMessage({
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: 'Místnost nebyla nalezena nebo ji kamarád už zavřel.',
        });
      }
    }

    try {
      peer = createPeerInstance(null);
    } catch (err) {
      onMessage({ type: 'error', message: err.message });
      return { roomCode: code, send() {}, close() {} };
    }

    peer.on('open', () => {
      if (!closed) connectToHost();
    });

    peer.on('error', (err) => {
      if (closed) return;
      if (err?.type === 'peer-unavailable') {
        retryOrFail();
      } else {
        onMessage({ type: 'error', message: 'Nepodařilo se připojit k místnosti.' });
      }
    });

    return {
      roomCode: code,
      send(msg) {
        if (!closed && conn && conn.open) {
          try { conn.send(msg); } catch {}
        }
      },
      close() {
        closed = true;
        if (retryTimer) clearTimeout(retryTimer);
        if (conn) {
          try { conn.close(); } catch {}
          conn = null;
        }
        if (peer) {
          try { peer.destroy(); } catch {}
          peer = null;
        }
      },
    };
  }

  root.ChessP2P = {
    createHostSession,
    createGuestSession,
  };
})(window);
