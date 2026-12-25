'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { Chess } = require('./lib/chess.js');
const { acceptWebSocket } = require('./lib/ws.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const LIB_CHESS_PATH = path.join(__dirname, 'lib', 'chess.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const ALLOWED_TIME_CONTROLS = [
  { id: 'unlimited', initial: 0, increment: 0, label: 'Bez času' },
  { id: '1+0', initial: 60, increment: 0, label: '1+0' },
  { id: '3+0', initial: 180, increment: 0, label: '3+0' },
  { id: '3+2', initial: 180, increment: 2, label: '3+2' },
  { id: '5+0', initial: 300, increment: 0, label: '5+0' },
  { id: '5+3', initial: 300, increment: 3, label: '5+3' },
  { id: '10+0', initial: 600, increment: 0, label: '10+0' },
  { id: '15+10', initial: 900, increment: 10, label: '15+10' },
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const ROOM_TTL_MS = 1000 * 60 * 60 * 4; // 4h without activity

function sanitizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 24);
  return cleaned || fallback;
}

function generateRoomCode(rooms) {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function generateToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function resolveTimeControl(raw) {
  if (!raw) return { id: 'unlimited', initial: 0, increment: 0 };
  if (typeof raw === 'string') {
    const found = ALLOWED_TIME_CONTROLS.find((t) => t.id === raw);
    return found
      ? { id: found.id, initial: found.initial, increment: found.increment }
      : { id: 'unlimited', initial: 0, increment: 0 };
  }
  if (typeof raw === 'object') {
    const initial = Number(raw.initial) || 0;
    const increment = Number(raw.increment) || 0;
    if (initial <= 0) return { id: 'unlimited', initial: 0, increment: 0 };
    const clampedInit = Math.min(Math.max(Math.round(initial), 15), 7200);
    const clampedInc = Math.min(Math.max(Math.round(increment), 0), 120);
    return { id: `${Math.round(clampedInit / 60)}+${clampedInc}`, initial: clampedInit, increment: clampedInc };
  }
  return { id: 'unlimited', initial: 0, increment: 0 };
}

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Tělo požadavku je příliš velké.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Neplatný JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function createRoom(rooms, options = {}) {
  const code = generateRoomCode(rooms);
  const timeControl = resolveTimeControl(options.timeControl);
  const customRules = options.customRules !== undefined ? Boolean(options.customRules) : true;
  let creatorColor = options.color;
  if (creatorColor !== 'w' && creatorColor !== 'b') {
    creatorColor = crypto.randomInt(2) === 0 ? 'w' : 'b';
  }
  const creatorToken = generateToken();
  const creatorName = sanitizeName(options.name, creatorColor === 'w' ? 'Bílý hráč' : 'Černý hráč');
  const now = Date.now();

  const room = {
    code,
    customRules,
    createdAt: now,
    lastActivity: now,
    chess: new Chess(undefined, { customRules }),
    timeControl,
    players: {
      w: null,
      b: null,
    },
    spectators: new Set(),
    clients: new Set(),
    status: 'waiting', // 'waiting' | 'playing' | 'ended'
    result: null, // { winner: 'w'|'b'|null, reason: string }
    clocks: {
      w: timeControl.initial * 1000,
      b: timeControl.initial * 1000,
    },
    clockRunning: false,
    lastTickAt: null,
    drawOffer: null, // 'w' | 'b' | null
    rematchOffer: null, // 'w' | 'b' | null
    chat: [],
    gameNumber: 1,
  };

  room.players[creatorColor] = {
    token: creatorToken,
    color: creatorColor,
    name: creatorName,
    connected: false,
    sockets: new Set(),
  };

  rooms.set(code, room);
  return { room, creatorColor, creatorToken };
}

function getEffectiveClocks(room, now = Date.now()) {
  const clocks = { w: room.clocks.w, b: room.clocks.b };
  if (room.timeControl.initial > 0 && room.status === 'playing' && room.clockRunning && room.lastTickAt !== null) {
    const turn = room.chess.turn();
    const elapsed = Math.max(0, now - room.lastTickAt);
    clocks[turn] = Math.max(0, clocks[turn] - elapsed);
  }
  return clocks;
}

function syncClocks(room, now = Date.now()) {
  if (room.timeControl.initial <= 0) return;
  if (room.status === 'playing' && room.clockRunning && room.lastTickAt !== null) {
    const turn = room.chess.turn();
    const elapsed = Math.max(0, now - room.lastTickAt);
    room.clocks[turn] = Math.max(0, room.clocks[turn] - elapsed);
    room.lastTickAt = now;
  }
}

function buildRoomState(room, now = Date.now()) {
  const history = room.chess.history;
  const lastMove = history.length > 0 ? history[history.length - 1] : null;
  const clocks = getEffectiveClocks(room, now);
  const inCheck = room.chess.inCheck();

  return {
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
    clocks,
    clockRunning: room.clockRunning,
    serverNow: now,
    players: {
      w: room.players.w
        ? { name: room.players.w.name, connected: room.players.w.connected }
        : null,
      b: room.players.b
        ? { name: room.players.b.name, connected: room.players.b.connected }
        : null,
    },
    spectatorCount: room.spectators.size,
    drawOffer: room.drawOffer,
    rematchOffer: room.rematchOffer,
    chat: room.chat,
  };
}

function broadcast(room, payload) {
  const text = JSON.stringify(payload);
  for (const client of room.clients) {
    client.send(text);
  }
}

function broadcastState(room, extra = null) {
  const state = buildRoomState(room);
  if (extra) {
    Object.assign(state, extra);
  }
  broadcast(room, state);
}

function addSystemChat(room, text) {
  const msg = {
    id: crypto.randomBytes(6).toString('hex'),
    system: true,
    text,
    ts: Date.now(),
  };
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  return msg;
}

function startRematch(room) {
  const oldW = room.players.w;
  const oldB = room.players.b;
  if (!oldW || !oldB) return;

  // Swap colors for fairness
  oldW.color = 'b';
  oldB.color = 'w';
  room.players.w = oldB;
  room.players.b = oldW;

  // Update attached socket metadata
  for (const s of room.players.w.sockets) {
    if (s._meta) s._meta.color = 'w';
  }
  for (const s of room.players.b.sockets) {
    if (s._meta) s._meta.color = 'b';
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
  room.lastActivity = Date.now();

  addSystemChat(room, `Nová partie #${room.gameNumber} začala! Barvy byly prohozeny.`);

  // Notify each player of their new assigned color
  for (const color of ['w', 'b']) {
    const p = room.players[color];
    for (const s of p.sockets) {
      s.sendJson({
        type: 'seat',
        role: 'player',
        color,
        token: p.token,
        name: p.name,
      });
    }
  }

  broadcastState(room, { event: 'rematch_start' });
}

function endGame(room, winner, reason, systemMessage) {
  if (room.status === 'ended') return;
  syncClocks(room);
  room.status = 'ended';
  room.clockRunning = false;
  room.lastTickAt = null;
  room.drawOffer = null;
  room.result = { winner, reason };
  room.lastActivity = Date.now();
  if (systemMessage) {
    addSystemChat(room, systemMessage);
  }
  broadcastState(room, { event: 'game_over' });
}

function createApp() {
  const rooms = new Map();

  function handleWsConnection(ws) {
    ws._meta = {
      room: null,
      role: null,
      color: null,
      token: null,
      lastChatAt: 0,
    };

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        ws.sendJson({ type: 'error', message: 'Neplatný formát zprávy.' });
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      handleWsMessage(ws, msg);
    });

    ws.on('close', () => {
      const meta = ws._meta;
      if (!meta || !meta.room) return;
      const room = meta.room;
      room.clients.delete(ws);

      if (meta.role === 'player' && meta.color) {
        const player = room.players[meta.color];
        if (player) {
          player.sockets.delete(ws);
          player.connected = player.sockets.size > 0;
        }
        room.lastActivity = Date.now();
        broadcastState(room);
      } else if (meta.role === 'spectator') {
        room.spectators.delete(ws);
        broadcastState(room);
      }
    });
  }

  function handleWsMessage(ws, msg) {
    const meta = ws._meta;

    if (msg.type === 'ping') {
      ws.sendJson({ type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        ws.sendJson({ type: 'error', code: 'ROOM_NOT_FOUND', message: 'Místnost nebyla nalezena. Zkontrolujte kód.' });
        return;
      }

      // Detach from previous room if any
      if (meta.room && meta.room !== room) {
        meta.room.clients.delete(ws);
        meta.room.spectators.delete(ws);
      }

      const providedToken = typeof msg.token === 'string' && msg.token ? msg.token : null;
      let assignedRole = 'spectator';
      let assignedColor = null;
      let assignedToken = null;
      let assignedName = sanitizeName(msg.name, '');

      // 1) Reconnect existing player by token
      if (providedToken) {
        for (const c of ['w', 'b']) {
          const p = room.players[c];
          if (p && p.token === providedToken) {
            assignedRole = 'player';
            assignedColor = c;
            assignedToken = p.token;
            if (assignedName) p.name = assignedName;
            p.sockets.add(ws);
            p.connected = true;
            assignedName = p.name;
            break;
          }
        }
      }

      // 2) Claim empty seat if available
      if (assignedRole === 'spectator') {
        const emptyColor = !room.players.w ? 'w' : (!room.players.b ? 'b' : null);
        if (emptyColor) {
          const token = generateToken();
          const defaultName = emptyColor === 'w' ? 'Bílý hráč' : 'Černý hráč';
          const name = assignedName || defaultName;
          room.players[emptyColor] = {
            token,
            color: emptyColor,
            name,
            connected: true,
            sockets: new Set([ws]),
          };
          assignedRole = 'player';
          assignedColor = emptyColor;
          assignedToken = token;
          assignedName = name;

          if (room.players.w && room.players.b && room.status === 'waiting') {
            room.status = 'playing';
            addSystemChat(room, `${name} se připojil. Partie může začít! Na tahu je bílý.`);
          }
        } else {
          room.spectators.add(ws);
          assignedName = assignedName || 'Divák';
        }
      }

      room.clients.add(ws);
      room.lastActivity = Date.now();
      meta.room = room;
      meta.role = assignedRole;
      meta.color = assignedColor;
      meta.token = assignedToken;

      ws.sendJson({
        type: 'seat',
        roomCode: room.code,
        role: assignedRole,
        color: assignedColor,
        token: assignedToken,
        name: assignedName,
      });

      broadcastState(room);
      return;
    }

    const room = meta.room;
    if (!room) {
      ws.sendJson({ type: 'error', message: 'Nejste připojeni k žádné místnosti.' });
      return;
    }

    if (msg.type === 'rename') {
      if (meta.role !== 'player' || !meta.color) return;
      const p = room.players[meta.color];
      if (!p) return;
      p.name = sanitizeName(msg.name, p.name);
      room.lastActivity = Date.now();
      broadcastState(room);
      return;
    }

    if (msg.type === 'move') {
      if (meta.role !== 'player' || !meta.color) {
        ws.sendJson({ type: 'error', message: 'Diváci nemohou provádět tahy.' });
        return;
      }
      if (room.status !== 'playing') {
        ws.sendJson({ type: 'error', message: 'Partie právě neprobíhá.' });
        return;
      }
      if (room.chess.turn() !== meta.color) {
        ws.sendJson({ type: 'error', message: 'Není váš tah.' });
        return;
      }

      const now = Date.now();
      if (room.timeControl.initial > 0 && room.clockRunning && room.lastTickAt !== null) {
        syncClocks(room, now);
        if (room.clocks[meta.color] <= 0) {
          const winner = meta.color === 'w' ? 'b' : 'w';
          const loserLabel = meta.color === 'w' ? 'Bílému' : 'Černému';
          endGame(room, winner, 'timeout', `${loserLabel} vypršel čas.`);
          return;
        }
      }

      const moved = room.chess.move({
        from: msg.from,
        to: msg.to,
        promotion: msg.promotion,
      });

      if (!moved) {
        ws.sendJson({ type: 'error', message: 'Neplatný tah.' });
        ws.sendJson(buildRoomState(room, now));
        return;
      }

      // Apply increment after move, and start the clock once a move has been played
      if (room.timeControl.initial > 0) {
        if (room.clockRunning) {
          room.clocks[meta.color] += room.timeControl.increment * 1000;
        }
        room.clockRunning = true;
        room.lastTickAt = now;
      }

      // Making a move implicitly clears an opponent's draw offer
      if (room.drawOffer && room.drawOffer !== meta.color) {
        room.drawOffer = null;
      }

      room.lastActivity = now;

      const status = room.chess.status();
      let event = 'move';
      if (moved.flags === 'castle-k' || moved.flags === 'castle-q') event = 'castle';
      else if (moved.promotion) event = 'promote';
      else if (moved.captured) event = 'capture';
      if (room.chess.inCheck()) event = 'check';

      if (status.over) {
        const reasonTexts = {
          'queen-captured': `Král vzal královnu! Vyhrává ${status.winner === 'w' ? 'bílý' : 'černý'}.`,
          checkmate: `Šachmat! Vyhrává ${status.winner === 'w' ? 'bílý' : 'černý'}.`,
          stalemate: 'Pat! Partie končí remízou.',
          insufficient: 'Remíza pro nedostatek materiálu.',
          repetition: 'Remíza trojnásobným opakováním pozice.',
          'fifty-move': 'Remíza podle pravidla 50 tahů.',
        };
        endGame(room, status.winner, status.reason, reasonTexts[status.reason] || 'Konec partie.');
      } else {
        broadcastState(room, { event, lastMoveSan: moved.san });
      }
      return;
    }

    if (msg.type === 'resign') {
      if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
      const winner = meta.color === 'w' ? 'b' : 'w';
      const name = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
      endGame(room, winner, 'resign', `${name} se vzdal.`);
      return;
    }

    if (msg.type === 'draw_offer') {
      if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
      if (room.drawOffer === meta.color) return;
      if (room.drawOffer && room.drawOffer !== meta.color) {
        endGame(room, null, 'agreement', 'Hráči se dohodli na remíze.');
        return;
      }
      room.drawOffer = meta.color;
      room.lastActivity = Date.now();
      const name = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
      addSystemChat(room, `${name} nabízí remízu.`);
      broadcastState(room, { event: 'draw_offer' });
      return;
    }

    if (msg.type === 'draw_respond') {
      if (meta.role !== 'player' || !meta.color || room.status !== 'playing') return;
      if (!room.drawOffer || room.drawOffer === meta.color) return;
      if (msg.accept) {
        endGame(room, null, 'agreement', 'Remíza dohodou.');
      } else {
        room.drawOffer = null;
        const name = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
        addSystemChat(room, `${name} odmítl nabídku remízy.`);
        broadcastState(room, { event: 'draw_declined' });
      }
      return;
    }

    if (msg.type === 'rematch_offer') {
      if (meta.role !== 'player' || !meta.color || room.status !== 'ended') return;
      if (!room.players.w || !room.players.b) return;
      if (room.rematchOffer && room.rematchOffer !== meta.color) {
        startRematch(room);
        return;
      }
      room.rematchOffer = meta.color;
      room.lastActivity = Date.now();
      const name = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
      addSystemChat(room, `${name} navrhuje odvetu.`);
      broadcastState(room, { event: 'rematch_offer' });
      return;
    }

    if (msg.type === 'rematch_respond') {
      if (meta.role !== 'player' || !meta.color || room.status !== 'ended') return;
      if (!room.rematchOffer || room.rematchOffer === meta.color) return;
      if (msg.accept) {
        startRematch(room);
      } else {
        room.rematchOffer = null;
        const name = room.players[meta.color]?.name || (meta.color === 'w' ? 'Bílý' : 'Černý');
        addSystemChat(room, `${name} odmítl odvetu.`);
        broadcastState(room);
      }
      return;
    }

    if (msg.type === 'chat') {
      if (typeof msg.text !== 'string') return;
      const text = msg.text.trim().slice(0, 300);
      if (!text) return;
      const now = Date.now();
      if (now - meta.lastChatAt < 350) return;
      meta.lastChatAt = now;

      let senderName = 'Divák';
      let senderColor = 'spectator';
      if (meta.role === 'player' && meta.color && room.players[meta.color]) {
        senderName = room.players[meta.color].name;
        senderColor = meta.color;
      }

      const entry = {
        id: crypto.randomBytes(6).toString('hex'),
        system: false,
        name: senderName,
        color: senderColor,
        text,
        ts: now,
      };
      room.chat.push(entry);
      if (room.chat.length > 100) room.chat.shift();
      room.lastActivity = now;
      broadcast(room, { type: 'chat', message: entry });
    }
  }

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    try {
      // API endpoints
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, rooms: rooms.size });
      }

      if (pathname === '/api/time-controls' && req.method === 'GET') {
        return sendJson(res, 200, { timeControls: ALLOWED_TIME_CONTROLS });
      }

      if (pathname === '/api/rooms' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const { room, creatorColor, creatorToken } = createRoom(rooms, {
          name: body.name,
          color: body.color,
          timeControl: body.timeControl,
          customRules: body.customRules,
        });
        return sendJson(res, 201, {
          roomCode: room.code,
          color: creatorColor,
          token: creatorToken,
          timeControl: room.timeControl,
        });
      }

      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,10})$/);
      if (roomMatch && req.method === 'GET') {
        const code = roomMatch[1].toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          return sendJson(res, 404, { error: 'Místnost neexistuje.' });
        }
        return sendJson(res, 200, {
          roomCode: room.code,
          status: room.status,
          timeControl: room.timeControl,
          seatsOpen: Number(!room.players.w) + Number(!room.players.b),
          players: {
            w: room.players.w ? { name: room.players.w.name, connected: room.players.w.connected } : null,
            b: room.players.b ? { name: room.players.b.name, connected: room.players.b.connected } : null,
          },
        });
      }

      // Serve shared chess engine
      if (pathname === '/lib/chess.js' && (req.method === 'GET' || req.method === 'HEAD')) {
        const content = fs.readFileSync(LIB_CHESS_PATH);
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': content.length,
          'Cache-Control': 'no-cache',
        });
        res.end(req.method === 'HEAD' ? undefined : content);
        return;
      }

      // Static files from public/
      const targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, targetRel);
      if (!fullPath.startsWith(PUBLIC_DIR + path.sep) && fullPath !== path.join(PUBLIC_DIR, 'index.html')) {
        res.writeHead(403);
        res.end('Zakázáno');
        return;
      }

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        const content = fs.readFileSync(fullPath);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Length': content.length,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
        });
        res.end(req.method === 'HEAD' ? undefined : content);
        return;
      }

      // SPA fallback to index.html for unknown GET routes without extension
      if (!path.extname(pathname) && req.method === 'GET') {
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        const content = fs.readFileSync(indexPath);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': content.length,
          'Cache-Control': 'no-cache',
        });
        res.end(content);
        return;
      }

      res.writeHead(404);
      res.end('Nenalezeno');
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Chyba serveru.' });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (parsedUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const ws = acceptWebSocket(req, socket, head);
    if (ws) handleWsConnection(ws);
  });

  // Timeout checker for active timed games
  const clockInterval = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.timeControl.initial <= 0 || room.status !== 'playing' || !room.clockRunning || room.lastTickAt === null) {
        continue;
      }
      const turn = room.chess.turn();
      const elapsed = Math.max(0, now - room.lastTickAt);
      if (room.clocks[turn] - elapsed <= 0) {
        room.clocks[turn] = 0;
        const winner = turn === 'w' ? 'b' : 'w';
        const loserLabel = turn === 'w' ? 'Bílému' : 'Černému';
        endGame(room, winner, 'timeout', `${loserLabel} vypršel čas.`);
      }
    }
  }, 250);
  clockInterval.unref();

  // Keepalive ping + stale room cleanup
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      for (const client of room.clients) {
        if (!client.isAlive) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
      if (room.clients.size === 0 && now - room.lastActivity > ROOM_TTL_MS) {
        rooms.delete(code);
      }
    }
  }, 25000);
  cleanupInterval.unref();

  server.on('close', () => {
    clearInterval(clockInterval);
    clearInterval(cleanupInterval);
  });

  return { server, rooms };
}

function getLocalLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return null;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  const { server } = createApp();

  server.listen(PORT, HOST, () => {
    const lanIp = getLocalLanIp();
    console.log(`\n♟  Šachy Online běží!`);
    console.log(`   Lokálně:   http://localhost:${PORT}`);
    if (lanIp) {
      console.log(`   V síti:    http://${lanIp}:${PORT}`);
    }
    console.log(`\n   Tip: Pro hraní přes internet sdílej port ${PORT} přes Cloudflare Tunnel nebo ngrok.`);
    console.log(`   Ukončit můžeš pomocí Ctrl+C.\n`);
  });
}

module.exports = { createApp };
