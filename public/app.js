(function () {
  'use strict';

  const { Chess, sqToAlgebraic } = window.ChessEngine;
  const { getPieceSvg } = window.ChessPieces;
  const Sound = window.ChessSound;
  const Bot = window.ChessBot;
  const P2P = window.ChessP2P;

  const $ = (id) => document.getElementById(id);

  function isStaticHost() {
    return (
      window.location.hostname.endsWith('.github.io') ||
      window.location.hostname.endsWith('.pages.dev') ||
      window.location.hostname.endsWith('.netlify.app') ||
      window.location.protocol === 'file:'
    );
  }

  function cleanBasePath() {
    return window.location.pathname.replace(/index\.html$/, '') || '/';
  }

  // Elements
  const lobbyView = $('lobbyView');
  const gameView = $('gameView');
  const boardEl = $('board');
  const waitingBanner = $('waitingBanner');
  const shareCodeText = $('shareCodeText');
  const roomCodeBadge = $('roomCodeBadge');
  const modeBadge = $('modeBadge');
  const turnBanner = $('turnBanner');
  const activeRulesPill = $('activeRulesPill');
  const spectatorInfo = $('spectatorInfo');
  const customRulesToggle = $('customRulesToggle');
  const movesList = $('movesList');
  const chatCard = $('chatCard');
  const chatMessages = $('chatMessages');
  const chatForm = $('chatForm');
  const chatInput = $('chatInput');
  const offerBanner = $('offerBanner');
  const offerText = $('offerText');
  const btnOfferAccept = $('btnOfferAccept');
  const btnOfferDecline = $('btnOfferDecline');
  const onlineControls = $('onlineControls');
  const localControls = $('localControls');
  const btnDraw = $('btnDraw');
  const btnResign = $('btnResign');
  const btnRematch = $('btnRematch');
  const btnShareSmall = $('btnShareSmall');
  const btnMute = $('btnMute');
  const promoModal = $('promoModal');
  const promoGrid = $('promoGrid');
  const gameOverModal = $('gameOverModal');
  const resultIcon = $('resultIcon');
  const resultTitle = $('resultTitle');
  const resultSubtitle = $('resultSubtitle');
  const btnModalRematch = $('btnModalRematch');
  const inviteJoinModal = $('inviteJoinModal');
  const inviteModalCode = $('inviteModalCode');
  const inviteJoinForm = $('inviteJoinForm');
  const inviteJoinName = $('inviteJoinName');

  // App state
  const state = {
    mode: 'lobby', // 'lobby' | 'online' | 'local'
    roomCode: null,
    role: null, // 'player' | 'spectator'
    myColor: null, // 'w' | 'b' | null
    token: null,
    playerName: '',
    flipped: false,
    customRules: true,
    chess: new Chess(undefined, { customRules: true }),
    roomState: null,
    selectedSq: null,
    legalFromSelected: [],
    pendingPromo: null, // { from, to, color }
    lastModalKey: null,
    ws: null,
    p2p: null,
    transport: isStaticHost() ? 'p2p' : 'auto', // 'ws' | 'p2p' | 'auto'
    reconnectTimer: null,
    reconnectAttempts: 0,
    manualClose: false,
    clockRaf: null,
    clockAnchor: null, // { w, b, at, turn, running }
    selectedColorPref: 'random',
    selectedTimePref: 'unlimited',
    botLevel: 'medium',
    botTimer: null,
    botThinking: false,
  };

  // Dragging state
  let dragState = null;

  // --- Utilities ---
  function toast(message, kind = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    $('toastContainer').appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function formatClock(ms) {
    if (ms === null || ms === undefined) return '—:—';
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hours > 0) {
      return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function saveToken(code, token) {
    try {
      localStorage.setItem(`sachy_token_${code}`, token);
    } catch {}
  }

  function loadToken(code) {
    try {
      return localStorage.getItem(`sachy_token_${code}`);
    } catch {
      return null;
    }
  }

  function saveName(name) {
    try {
      if (name) localStorage.setItem('sachy_name', name);
    } catch {}
  }

  function loadName() {
    try {
      return localStorage.getItem('sachy_name') || '';
    } catch {
      return '';
    }
  }

  function inviteUrl() {
    return `${window.location.origin}${cleanBasePath()}?room=${state.roomCode}`;
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(successMsg, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(successMsg, 'success');
    }
  }

  function setTheme(theme) {
    document.body.dataset.theme = theme;
    try {
      localStorage.setItem('sachy_theme', theme);
    } catch {}
    document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeBtn === theme);
    });
  }

  function updateMuteButton() {
    btnMute.textContent = Sound.isMuted() ? '🔇' : '🔊';
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function reasonLabel(reason) {
    switch (reason) {
      case 'queen-captured': return 'Královna byla sebrána králem!';
      case 'checkmate': return 'Šachmat';
      case 'stalemate': return 'Pat — remíza';
      case 'timeout': return 'Vypršel čas';
      case 'resign': return 'Soupeř se vzdal';
      case 'agreement': return 'Remíza dohodou';
      case 'insufficient': return 'Nedostatek materiálu';
      case 'repetition': return 'Trojnásobné opakování pozice';
      case 'fifty-move': return 'Pravidlo 50 tahů';
      default: return 'Konec partie';
    }
  }

  // --- Views ---
  function showLobby() {
    closeSocket();
    cancelBotTimer();
    state.mode = 'lobby';
    state.roomCode = null;
    state.roomState = null;
    state.selectedSq = null;
    state.legalFromSelected = [];
    state.lastModalKey = null;
    stopClockLoop();
    promoModal.classList.add('hidden');
    gameOverModal.classList.add('hidden');
    inviteJoinModal.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    gameView.classList.add('hidden');
    if (window.location.search) {
      window.history.replaceState({}, '', cleanBasePath());
    }
  }

  function showGameView() {
    lobbyView.classList.add('hidden');
    gameView.classList.remove('hidden');
  }

  // --- WebSocket ---
  function closeSocket() {
    state.manualClose = true;
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }
    if (state.p2p) {
      try { state.p2p.close(); } catch {}
      state.p2p = null;
    }
  }

  function enterOnlineView(code, name) {
    state.mode = 'online';
    state.roomCode = code.toUpperCase();
    state.playerName = name || loadName() || '';
    state.token = loadToken(state.roomCode);
    state.lastModalKey = null;
    saveName(state.playerName);

    window.history.replaceState({}, '', `${cleanBasePath()}?room=${state.roomCode}`);
    showGameView();

    modeBadge.textContent = 'ONLINE';
    roomCodeBadge.textContent = state.roomCode;
    shareCodeText.textContent = state.roomCode;
    btnShareSmall.classList.remove('hidden');
    onlineControls.classList.remove('hidden');
    localControls.classList.add('hidden');
    chatCard.classList.remove('hidden');
  }

  async function detectTransport() {
    if (state.transport === 'p2p' || state.transport === 'ws') return state.transport;
    try {
      const res = await fetch('./api/health', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        state.transport = 'ws';
        return 'ws';
      }
    } catch {}
    state.transport = 'p2p';
    return 'p2p';
  }

  async function createOnlineRoom(name, colorPref, timeControlId, customRules) {
    const transport = await detectTransport();
    if (transport === 'ws') {
      const res = await fetch('./api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color: colorPref, timeControl: timeControlId, customRules }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Nepodařilo se vytvořit místnost.');
      saveToken(data.roomCode, data.token);
      saveName(name);
      connectToRoom(data.roomCode, name);
      return;
    }

    // P2P static host mode (no backend, no sign-up!)
    closeSocket();
    state.manualClose = false;
    state.customRules = Boolean(customRules);
    const session = P2P.createHostSession({
      name,
      colorPref,
      timeControlId,
      customRules: state.customRules,
      onMessage: handleServerMessage,
      onStatus: () => {},
    });
    state.p2p = session;
    if (session.token) saveToken(session.roomCode, session.token);
    enterOnlineView(session.roomCode, name);
    waitingBanner.classList.remove('hidden');
  }

  async function connectToRoom(code, name) {
    closeSocket();
    state.manualClose = false;
    const cleanCode = code.toUpperCase();
    enterOnlineView(cleanCode, name);

    const transport = await detectTransport();
    if (transport === 'ws') {
      openSocket();
      return;
    }

    turnBanner.textContent = 'Připojování k místnosti…';
    state.p2p = P2P.createGuestSession({
      roomCode: cleanCode,
      name: state.playerName,
      token: state.token,
      onMessage: handleServerMessage,
      onStatus: (st) => {
        if (st === 'connecting') {
          turnBanner.textContent = 'Připojování ke kamarádovi…';
        }
      },
    });
  }

  function openSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.addEventListener('open', () => {
      state.reconnectAttempts = 0;
      ws.send(JSON.stringify({
        type: 'join',
        roomCode: state.roomCode,
        token: state.token || undefined,
        name: state.playerName || undefined,
      }));
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleServerMessage(msg);
    });

    ws.addEventListener('close', () => {
      if (state.manualClose || state.mode !== 'online') return;
      state.reconnectAttempts += 1;
      const delay = Math.min(8000, 600 * Math.pow(1.6, state.reconnectAttempts));
      toast('Spojení přerušeno, připojuji znovu…', 'error');
      state.reconnectTimer = setTimeout(() => {
        if (!state.manualClose && state.mode === 'online') {
          openSocket();
        }
      }, delay);
    });
  }

  function sendWs(obj) {
    if (state.p2p) {
      state.p2p.send(obj);
      return;
    }
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(obj));
    }
  }

  function handleServerMessage(msg) {
    if (msg.type === 'error') {
      toast(msg.message || 'Chyba', 'error');
      if (msg.code === 'ROOM_NOT_FOUND') {
        setTimeout(showLobby, 1200);
      }
      return;
    }

    if (msg.type === 'seat') {
      const colorChanged = state.myColor !== msg.color;
      state.role = msg.role;
      state.myColor = msg.color;
      if (msg.token) {
        state.token = msg.token;
        saveToken(state.roomCode, msg.token);
      }
      if (msg.color === 'b' && colorChanged) {
        state.flipped = true;
      } else if (msg.color === 'w' && colorChanged) {
        state.flipped = false;
      }
      return;
    }

    if (msg.type === 'chat') {
      if (state.roomState) {
        state.roomState.chat.push(msg.message);
        renderChat(state.roomState.chat);
        if (!msg.message.system && msg.message.color !== state.myColor) {
          Sound.play('notify');
        }
      }
      return;
    }

    if (msg.type === 'state') {
      const prevStatus = state.roomState ? state.roomState.status : null;
      state.roomState = msg;
      state.customRules = msg.customRules !== undefined ? Boolean(msg.customRules) : false;
      state.chess.loadFen(msg.fen, { customRules: state.customRules });
      state.selectedSq = null;
      state.legalFromSelected = [];

      // Sync clock anchor
      if (msg.timeControl && msg.timeControl.initial > 0) {
        state.clockAnchor = {
          w: msg.clocks.w,
          b: msg.clocks.b,
          at: performance.now(),
          turn: msg.turn,
          running: msg.status === 'playing' && msg.clockRunning,
        };
        startClockLoop();
      } else {
        state.clockAnchor = null;
        stopClockLoop();
      }

      if (msg.event === 'move' || msg.event === 'capture' || msg.event === 'castle' || msg.event === 'check' || msg.event === 'promote') {
        Sound.play(msg.event);
      } else if (msg.event === 'rematch_start') {
        state.lastModalKey = null;
        gameOverModal.classList.add('hidden');
        toast('Odveta začala! Barvy byly prohozeny.', 'success');
        Sound.play('notify');
      } else if (msg.event === 'draw_offer' && msg.drawOffer !== state.myColor) {
        Sound.play('notify');
      } else if (msg.event === 'game_over' || (prevStatus === 'playing' && msg.status === 'ended')) {
        if (msg.result) {
          if (msg.result.winner === null) Sound.play('draw');
          else if (msg.result.winner === state.myColor) Sound.play('win');
          else Sound.play('loss');
        }
      }

      renderAll();
    }
  }

  // --- Clocks ---
  function startClockLoop() {
    if (state.clockRaf) return;
    const tick = () => {
      updateClockDisplays();
      state.clockRaf = requestAnimationFrame(tick);
    };
    state.clockRaf = requestAnimationFrame(tick);
  }

  function stopClockLoop() {
    if (state.clockRaf) {
      cancelAnimationFrame(state.clockRaf);
      state.clockRaf = null;
    }
    updateClockDisplays();
  }

  function updateClockDisplays() {
    const topClock = $('topClock');
    const bottomClock = $('bottomClock');
    if (state.mode !== 'online' || !state.clockAnchor) {
      topClock.textContent = '—:—';
      bottomClock.textContent = '—:—';
      topClock.className = 'clock';
      bottomClock.className = 'clock';
      return;
    }

    const elapsed = state.clockAnchor.running ? (performance.now() - state.clockAnchor.at) : 0;
    const clocks = {
      w: state.clockAnchor.turn === 'w' ? Math.max(0, state.clockAnchor.w - elapsed) : state.clockAnchor.w,
      b: state.clockAnchor.turn === 'b' ? Math.max(0, state.clockAnchor.b - elapsed) : state.clockAnchor.b,
    };

    const bottomColor = state.flipped ? 'b' : 'w';
    const topColor = state.flipped ? 'w' : 'b';

    topClock.textContent = formatClock(clocks[topColor]);
    bottomClock.textContent = formatClock(clocks[bottomColor]);

    const topActive = state.clockAnchor.running && state.clockAnchor.turn === topColor;
    const bottomActive = state.clockAnchor.running && state.clockAnchor.turn === bottomColor;

    topClock.className = 'clock' + (topActive ? (clocks[topColor] < 15000 ? ' low' : ' running') : '');
    bottomClock.className = 'clock' + (bottomActive ? (clocks[bottomColor] < 15000 ? ' low' : ' running') : '');
  }

  // --- Bot mode ---
  function cancelBotTimer() {
    if (state.botTimer) {
      clearTimeout(state.botTimer);
      state.botTimer = null;
    }
    state.botThinking = false;
  }

  function botLevelLabel(level) {
    if (level === 'easy') return 'Lehký';
    if (level === 'hard') return 'Těžký';
    return 'Střední';
  }

  function startBotGame() {
    closeSocket();
    cancelBotTimer();
    state.mode = 'bot';
    state.roomCode = null;
    state.role = 'player';
    let color = state.selectedColorPref;
    if (color !== 'w' && color !== 'b') {
      color = Math.random() < 0.5 ? 'w' : 'b';
    }
    state.myColor = color;
    state.playerName = $('createName').value.trim() || loadName() || 'Ty';
    saveName(state.playerName);
    state.flipped = color === 'b';
    state.roomState = null;
    state.selectedSq = null;
    state.legalFromSelected = [];
    state.lastModalKey = null;
    state.customRules = customRulesToggle ? customRulesToggle.checked : true;
    state.chess.reset(undefined, { customRules: state.customRules });
    state.clockAnchor = null;
    stopClockLoop();

    window.history.replaceState({}, '', cleanBasePath());
    showGameView();

    modeBadge.textContent = 'BOT';
    roomCodeBadge.textContent = botLevelLabel(state.botLevel);
    btnShareSmall.classList.add('hidden');
    waitingBanner.classList.add('hidden');
    onlineControls.classList.add('hidden');
    localControls.classList.remove('hidden');
    chatCard.classList.add('hidden');
    offerBanner.classList.add('hidden');
    spectatorInfo.classList.add('hidden');
    gameOverModal.classList.add('hidden');

    renderAll();
    maybeScheduleBotMove();
  }

  function maybeScheduleBotMove() {
    if (state.mode !== 'bot') return;
    if (state.chess.status().over) return;
    const botColor = state.myColor === 'w' ? 'b' : 'w';
    if (state.chess.turn() !== botColor) return;

    cancelBotTimer();
    state.botThinking = true;
    renderStatus();

    const delay = state.botLevel === 'hard' ? 280 : 380;
    const fen = state.chess.fen();
    const level = state.botLevel;
    const customRules = state.customRules;

    state.botTimer = setTimeout(() => {
      state.botTimer = null;
      if (state.mode !== 'bot' || state.chess.status().over) {
        state.botThinking = false;
        return;
      }
      const move = Bot.chooseMove(fen, { level, customRules });
      state.botThinking = false;
      if (!move) {
        renderAll();
        return;
      }
      const moved = state.chess.move(move);
      if (moved) {
        playSoundForLocalMove(moved);
      }
      renderAll();
    }, delay);
  }

  function playSoundForLocalMove(moved) {
    const st = state.chess.status();
    if (st.over) {
      if (!st.winner) Sound.play('draw');
      else if (state.mode === 'bot') Sound.play(st.winner === state.myColor ? 'win' : 'loss');
      else Sound.play('win');
      return;
    }
    if (state.chess.inCheck()) Sound.play('check');
    else if (moved.flags === 'castle-k' || moved.flags === 'castle-q') Sound.play('castle');
    else if (moved.promotion) Sound.play('promote');
    else if (moved.captured) Sound.play('capture');
    else Sound.play('move');
  }

  // --- Local mode ---
  function startLocalGame() {
    closeSocket();
    cancelBotTimer();
    state.mode = 'local';
    state.roomCode = null;
    state.role = 'player';
    state.myColor = null;
    state.flipped = false;
    state.roomState = null;
    state.selectedSq = null;
    state.legalFromSelected = [];
    state.lastModalKey = null;
    state.customRules = customRulesToggle ? customRulesToggle.checked : true;
    state.chess.reset(undefined, { customRules: state.customRules });
    state.clockAnchor = null;
    stopClockLoop();

    window.history.replaceState({}, '', cleanBasePath());
    showGameView();

    modeBadge.textContent = 'LOKÁLNÍ';
    roomCodeBadge.textContent = '2 hráči';
    btnShareSmall.classList.add('hidden');
    waitingBanner.classList.add('hidden');
    onlineControls.classList.add('hidden');
    localControls.classList.remove('hidden');
    chatCard.classList.add('hidden');
    offerBanner.classList.add('hidden');
    spectatorInfo.classList.add('hidden');
    gameOverModal.classList.add('hidden');

    renderAll();
  }

  // --- Move interaction ---
  function canMoveNow() {
    if (state.mode === 'local') {
      return !state.chess.status().over;
    }
    if (state.mode === 'bot') {
      return !state.botThinking && !state.chess.status().over && state.chess.turn() === state.myColor;
    }
    if (state.mode === 'online' && state.roomState) {
      return (
        state.role === 'player' &&
        state.roomState.status === 'playing' &&
        state.roomState.turn === state.myColor
      );
    }
    return false;
  }

  function isOwnPiece(piece) {
    if (!piece) return false;
    if (state.mode === 'local') return piece[0] === state.chess.turn();
    return piece[0] === state.myColor;
  }

  function tryMove(fromSq, toSq) {
    const matches = state.legalFromSelected.filter((m) => m.fromSq === fromSq && m.toSq === toSq);
    if (matches.length === 0) return false;

    const isPromo = matches.some((m) => m.promotion);
    if (isPromo) {
      openPromotionModal(fromSq, toSq, state.chess.turn());
      return true;
    }

    commitMove(sqToAlgebraic(fromSq), sqToAlgebraic(toSq), null);
    return true;
  }

  function commitMove(from, to, promotion) {
    state.selectedSq = null;
    state.legalFromSelected = [];

    if (state.mode === 'local' || state.mode === 'bot') {
      const moved = state.chess.move({ from, to, promotion });
      if (!moved) return;
      playSoundForLocalMove(moved);
      renderAll();
      if (state.mode === 'bot') maybeScheduleBotMove();
      return;
    }

    sendWs({ type: 'move', from, to, promotion: promotion || undefined });
  }

  function openPromotionModal(fromSq, toSq, color) {
    state.pendingPromo = { fromSq, toSq, color };
    promoGrid.innerHTML = '';
    ['Q', 'R', 'B', 'N'].forEach((type) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-choice';
      btn.innerHTML = getPieceSvg(color + type);
      btn.addEventListener('click', () => {
        const p = state.pendingPromo;
        state.pendingPromo = null;
        promoModal.classList.add('hidden');
        if (p) {
          commitMove(sqToAlgebraic(p.fromSq), sqToAlgebraic(p.toSq), type);
        }
      });
      promoGrid.appendChild(btn);
    });
    promoModal.classList.remove('hidden');
  }

  function selectSquare(sq) {
    if (!canMoveNow()) {
      state.selectedSq = null;
      state.legalFromSelected = [];
      renderBoard();
      return;
    }
    const piece = state.chess.get(sq);
    if (isOwnPiece(piece)) {
      state.selectedSq = sq;
      state.legalFromSelected = state.chess.legalMoves(sq);
    } else {
      state.selectedSq = null;
      state.legalFromSelected = [];
    }
    renderBoard();
  }

  function onSquareClick(sq) {
    if (state.selectedSq !== null) {
      if (state.selectedSq === sq) {
        state.selectedSq = null;
        state.legalFromSelected = [];
        renderBoard();
        return;
      }
      if (tryMove(state.selectedSq, sq)) {
        return;
      }
    }
    selectSquare(sq);
  }

  // Pointer-based drag & drop (works smoothly on desktop & mobile!)
  function onPiecePointerDown(ev, sq) {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    if (!canMoveNow()) return;
    const piece = state.chess.get(sq);
    if (!isOwnPiece(piece)) return;

    ev.preventDefault();
    const wasSelected = state.selectedSq === sq;
    state.selectedSq = sq;
    state.legalFromSelected = state.chess.legalMoves(sq);
    renderBoard();

    const originEl = boardEl.querySelector(`[data-sq="${sq}"] .piece`);
    const rect = boardEl.getBoundingClientRect();
    const sqSize = rect.width / 8;

    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.style.width = `${sqSize * 1.05}px`;
    ghost.style.height = `${sqSize * 1.05}px`;
    ghost.style.left = `${ev.clientX}px`;
    ghost.style.top = `${ev.clientY}px`;
    ghost.innerHTML = getPieceSvg(piece);
    document.body.appendChild(ghost);

    if (originEl) originEl.classList.add('dragging-origin');

    dragState = {
      fromSq: sq,
      wasSelected,
      ghost,
      originEl,
      startX: ev.clientX,
      startY: ev.clientY,
      moved: false,
      hoverSqEl: null,
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    window.addEventListener('pointercancel', onPointerUp, { once: true });
  }

  function findSquareAtPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const sqEl = el.closest('.square');
    if (!sqEl || !boardEl.contains(sqEl)) return null;
    return sqEl;
  }

  function onPointerMove(ev) {
    if (!dragState) return;
    dragState.ghost.style.left = `${ev.clientX}px`;
    dragState.ghost.style.top = `${ev.clientY}px`;
    if (Math.hypot(ev.clientX - dragState.startX, ev.clientY - dragState.startY) > 6) {
      dragState.moved = true;
    }

    const sqEl = findSquareAtPoint(ev.clientX, ev.clientY);
    if (sqEl !== dragState.hoverSqEl) {
      if (dragState.hoverSqEl) dragState.hoverSqEl.classList.remove('drag-over');
      if (sqEl) sqEl.classList.add('drag-over');
      dragState.hoverSqEl = sqEl;
    }
  }

  function onPointerUp(ev) {
    window.removeEventListener('pointermove', onPointerMove);
    if (!dragState) return;

    const ds = dragState;
    dragState = null;

    ds.ghost.remove();
    if (ds.originEl) ds.originEl.classList.remove('dragging-origin');
    if (ds.hoverSqEl) ds.hoverSqEl.classList.remove('drag-over');

    if (!ds.moved) {
      if (ds.wasSelected) {
        state.selectedSq = null;
        state.legalFromSelected = [];
        renderBoard();
      }
      return;
    }

    const targetEl = findSquareAtPoint(ev.clientX, ev.clientY);
    if (targetEl) {
      const toSq = Number(targetEl.dataset.sq);
      if (toSq !== ds.fromSq && tryMove(ds.fromSq, toSq)) {
        return;
      }
    }
    renderBoard();
  }

  // --- Rendering ---
  function renderAll() {
    renderBoard();
    renderPlayerBars();
    renderStatus();
    renderMoves();
    renderControls();
    if (state.mode === 'online' && state.roomState) {
      renderChat(state.roomState.chat);
      waitingBanner.classList.toggle('hidden', state.roomState.status !== 'waiting');
      renderOfferBanner();
      maybeShowGameOverModal();
    } else if (state.mode === 'local' || state.mode === 'bot') {
      maybeShowLocalGameOverModal();
    }
    updateClockDisplays();
  }

  function renderBoard() {
    const board = state.chess.board();
    const lastMove = state.mode === 'online'
      ? (state.roomState && state.roomState.lastMove)
      : (state.chess.history.length > 0 ? state.chess.history[state.chess.history.length - 1] : null);
    const inCheck = state.chess.inCheck();
    const checkSq = inCheck ? state.chess.kingSquare() : -1;

    const legalTargets = new Map();
    for (const m of state.legalFromSelected) {
      legalTargets.set(m.toSq, Boolean(m.captured || m.flags === 'ep'));
    }

    const forcedMoves = (state.customRules && !state.chess.status().over &&
      (state.mode === 'local' || state.mode === 'bot' || (state.roomState && state.roomState.status === 'playing')))
      ? state.chess.forcedQueenCaptures()
      : [];
    const forcedOrigins = new Set(forcedMoves.map((m) => m.fromSq));
    const forcedTargets = new Set(forcedMoves.map((m) => m.toSq));

    const lastFrom = lastMove ? lastMove.from : null;
    const lastTo = lastMove ? lastMove.to : null;

    boardEl.innerHTML = '';

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = state.flipped ? 7 - vr : vr;
        const c = state.flipped ? 7 - vc : vc;
        const sq = r * 8 + c;
        const alg = sqToAlgebraic(sq);
        const isLight = (r + c) % 2 === 0;

        const sqEl = document.createElement('div');
        sqEl.className = `square ${isLight ? 'light' : 'dark'}`;
        sqEl.dataset.sq = String(sq);
        sqEl.dataset.alg = alg;
        sqEl.setAttribute('role', 'gridcell');

        if (alg === lastFrom || alg === lastTo) sqEl.classList.add('last-move');
        if (state.selectedSq === sq) sqEl.classList.add('selected');
        if (sq === checkSq) sqEl.classList.add('in-check');
        if (forcedOrigins.has(sq)) sqEl.classList.add('forced-origin');
        if (forcedTargets.has(sq)) sqEl.classList.add('forced-target');
        if (legalTargets.has(sq)) {
          sqEl.classList.add(legalTargets.get(sq) ? 'legal-capture' : 'legal-dot');
        }

        // Coordinates along board edges
        if (vc === 0) {
          const rankEl = document.createElement('span');
          rankEl.className = 'coord-rank';
          rankEl.textContent = String(8 - r);
          sqEl.appendChild(rankEl);
        }
        if (vr === 7) {
          const fileEl = document.createElement('span');
          fileEl.className = 'coord-file';
          fileEl.textContent = 'abcdefgh'[c];
          sqEl.appendChild(fileEl);
        }

        const piece = board[sq];
        if (piece) {
          const pEl = document.createElement('div');
          pEl.className = 'piece';
          pEl.innerHTML = getPieceSvg(piece);
          pEl.addEventListener('pointerdown', (ev) => onPiecePointerDown(ev, sq));
          sqEl.appendChild(pEl);
        }

        sqEl.addEventListener('click', (ev) => {
          // Own-piece selection/deselection is handled cleanly in pointerdown/pointerup
          if (ev.target.closest('.piece') && isOwnPiece(piece)) return;
          onSquareClick(sq);
        });

        boardEl.appendChild(sqEl);
      }
    }
  }

  function renderCaptured(container, pieces, advantage) {
    container.innerHTML = '';
    for (const p of pieces) {
      const span = document.createElement('span');
      span.className = 'captured-piece';
      span.innerHTML = getPieceSvg(p, 'captured-svg');
      container.appendChild(span);
    }
    if (advantage > 0) {
      const adv = document.createElement('span');
      adv.className = 'material-adv';
      adv.textContent = `+${advantage}`;
      container.appendChild(adv);
    }
  }

  function renderPlayerBars() {
    const bottomColor = state.flipped ? 'b' : 'w';
    const topColor = state.flipped ? 'w' : 'b';
    const captured = state.chess.capturedPieces();
    const turn = state.chess.turn();

    const colorAdv = (c) => (c === 'w' ? Math.max(0, captured.advantage) : Math.max(0, -captured.advantage));
    const colorCap = (c) => (c === 'w' ? captured.byWhite : captured.byBlack);

    $('topColorBadge').textContent = topColor === 'w' ? '♔' : '♚';
    $('bottomColorBadge').textContent = bottomColor === 'w' ? '♔' : '♚';

    renderCaptured($('topCaptured'), colorCap(topColor), colorAdv(topColor));
    renderCaptured($('bottomCaptured'), colorCap(bottomColor), colorAdv(bottomColor));

    if (state.mode === 'local' || state.mode === 'bot') {
      const over = state.chess.status().over;
      if (state.mode === 'bot') {
        const botName = `🤖 Bot (${botLevelLabel(state.botLevel)})`;
        $('topName').textContent = topColor === state.myColor ? `${state.playerName} (ty)` : botName;
        $('bottomName').textContent = bottomColor === state.myColor ? `${state.playerName} (ty)` : botName;
      } else {
        $('topName').textContent = topColor === 'w' ? 'Bílý hráč' : 'Černý hráč';
        $('bottomName').textContent = bottomColor === 'w' ? 'Bílý hráč' : 'Černý hráč';
      }
      $('topDot').className = 'status-dot online';
      $('bottomDot').className = 'status-dot online';
      $('topPlayerBar').classList.toggle('active-turn', !over && turn === topColor);
      $('bottomPlayerBar').classList.toggle('active-turn', !over && turn === bottomColor);
      return;
    }

    const rs = state.roomState;
    if (!rs) return;
    const pTop = rs.players[topColor];
    const pBot = rs.players[bottomColor];
    const youSuffix = (c) => (state.role === 'player' && state.myColor === c ? ' (ty)' : '');

    $('topName').textContent = pTop ? pTop.name + youSuffix(topColor) : 'Čekání na soupeře…';
    $('bottomName').textContent = pBot ? pBot.name + youSuffix(bottomColor) : 'Čekání na soupeře…';

    $('topDot').className = 'status-dot ' + (pTop ? (pTop.connected ? 'online' : 'offline') : '');
    $('bottomDot').className = 'status-dot ' + (pBot ? (pBot.connected ? 'online' : 'offline') : '');

    const active = rs.status === 'playing';
    $('topPlayerBar').classList.toggle('active-turn', active && rs.turn === topColor);
    $('bottomPlayerBar').classList.toggle('active-turn', active && rs.turn === bottomColor);
  }

  function renderStatus() {
    turnBanner.className = 'turn-banner';
    activeRulesPill.classList.toggle('hidden', !state.customRules);

    if (state.mode === 'local' || state.mode === 'bot') {
      const st = state.chess.status();
      if (st.over) {
        turnBanner.classList.add('game-over');
        if (st.winner) {
          turnBanner.textContent = `${reasonLabel(st.reason)} — vyhrává ${st.winner === 'w' ? 'bílý' : 'černý'}`;
        } else {
          turnBanner.textContent = reasonLabel(st.reason);
        }
      } else if (state.mode === 'bot' && state.botThinking) {
        turnBanner.textContent = '🤖 Bot přemýšlí…';
      } else {
        const turnText = state.chess.turn() === 'w' ? 'bílý' : 'černý';
        const isMine = state.mode === 'bot' && state.chess.turn() === state.myColor;
        const forced = state.chess.forcedQueenCaptures();
        if (forced.length > 0) {
          turnBanner.classList.add('forced-move');
          turnBanner.textContent = isMine
            ? '⚠ Povinný tah: Dáma musí vzít pěšáka!'
            : `⚠ Povinný tah (${turnText}): Dáma musí vzít pěšáka!`;
        } else if (state.chess.inCheck()) {
          turnBanner.classList.add('in-check');
          turnBanner.textContent = isMine ? 'Šach! Jsi na tahu' : `Šach! Na tahu je ${turnText}`;
        } else {
          turnBanner.textContent = isMine ? 'Jsi na tahu!' : `Na tahu je ${turnText}`;
        }
      }
      return;
    }

    const rs = state.roomState;
    if (!rs) {
      turnBanner.textContent = 'Připojování…';
      return;
    }

    if (rs.status === 'waiting') {
      turnBanner.textContent = 'Čekání na druhého hráče…';
    } else if (rs.status === 'ended' && rs.result) {
      turnBanner.classList.add('game-over');
      if (rs.result.winner) {
        turnBanner.textContent = `${reasonLabel(rs.result.reason)} — vyhrává ${rs.result.winner === 'w' ? 'bílý' : 'černý'}`;
      } else {
        turnBanner.textContent = reasonLabel(rs.result.reason);
      }
    } else {
      const isMine = state.role === 'player' && rs.turn === state.myColor;
      const who = rs.turn === 'w' ? 'bílý' : 'černý';
      const forced = state.chess.forcedQueenCaptures();
      if (forced.length > 0) {
        turnBanner.classList.add('forced-move');
        turnBanner.textContent = isMine
          ? '⚠ Povinný tah: Dáma musí vzít pěšáka!'
          : `⚠ Povinný tah (${who}): Dáma musí vzít pěšáka`;
      } else if (rs.inCheck) {
        turnBanner.classList.add('in-check');
        turnBanner.textContent = isMine ? 'Šach! Jsi na tahu' : `Šach! Na tahu je ${who}`;
      } else {
        turnBanner.textContent = isMine ? 'Jsi na tahu!' : `Na tahu je ${who}`;
      }
    }

    if (state.role === 'spectator' || rs.spectatorCount > 0) {
      spectatorInfo.classList.remove('hidden');
      const parts = [];
      if (state.role === 'spectator') parts.push('Sleduješ jako divák');
      if (rs.spectatorCount > 0) parts.push(`Diváci: ${rs.spectatorCount}`);
      spectatorInfo.textContent = parts.join(' • ');
    } else {
      spectatorInfo.classList.add('hidden');
    }
  }

  function renderMoves() {
    const history = state.chess.history;
    if (state.mode === 'online' && state.roomState) {
      const serverHist = state.roomState.history;
      if (serverHist.length === 0) {
        movesList.innerHTML = '<div class="moves-empty">Zatím nebyly provedeny žádné tahy.</div>';
        return;
      }
      renderMovePairs(serverHist);
      return;
    }
    if (history.length === 0) {
      movesList.innerHTML = '<div class="moves-empty">Zatím nebyly provedeny žádné tahy.</div>';
      return;
    }
    renderMovePairs(history);
  }

  function renderMovePairs(list) {
    let html = '';
    for (let i = 0; i < list.length; i += 2) {
      const num = Math.floor(i / 2) + 1;
      const wMove = list[i];
      const bMove = list[i + 1];
      const wLatest = i === list.length - 1 ? 'latest' : '';
      const bLatest = i + 1 === list.length - 1 ? 'latest' : '';
      html += `<div class="move-row">
        <span class="move-num">${num}.</span>
        <span class="move-san ${wLatest}">${escapeHtml(wMove.san)}</span>
        <span class="move-san ${bLatest}">${bMove ? escapeHtml(bMove.san) : ''}</span>
      </div>`;
    }
    movesList.innerHTML = html;
    movesList.scrollTop = movesList.scrollHeight;
  }

  function renderControls() {
    if (state.mode !== 'online' || !state.roomState) return;
    const rs = state.roomState;
    const isPlayer = state.role === 'player';

    btnDraw.classList.toggle('hidden', !isPlayer || rs.status !== 'playing');
    btnResign.classList.toggle('hidden', !isPlayer || rs.status !== 'playing');
    btnRematch.classList.toggle('hidden', !isPlayer || rs.status !== 'ended');

    btnDraw.disabled = rs.drawOffer === state.myColor;
    btnDraw.textContent = rs.drawOffer === state.myColor ? 'Remíza nabídnuta…' : '½ Nabídnout remízu';

    btnRematch.disabled = rs.rematchOffer === state.myColor;
    btnRematch.textContent = rs.rematchOffer === state.myColor ? 'Čekám na soupeře…' : '↻ Odveta';
  }

  function renderOfferBanner() {
    const rs = state.roomState;
    if (!rs || state.role !== 'player') {
      offerBanner.classList.add('hidden');
      return;
    }

    if (rs.status === 'playing' && rs.drawOffer && rs.drawOffer !== state.myColor) {
      offerBanner.classList.remove('hidden');
      offerText.textContent = 'Soupeř ti nabízí remízu. Přijmeš ji?';
      offerBanner.dataset.kind = 'draw';
      return;
    }

    if (rs.status === 'ended' && rs.rematchOffer && rs.rematchOffer !== state.myColor) {
      offerBanner.classList.remove('hidden');
      offerText.textContent = 'Soupeř chce odvetu (se změnou barev)!';
      offerBanner.dataset.kind = 'rematch';
      return;
    }

    offerBanner.classList.add('hidden');
  }

  function renderChat(messages) {
    chatMessages.innerHTML = '';
    for (const msg of messages) {
      const div = document.createElement('div');
      if (msg.system) {
        div.className = 'chat-msg system';
        div.textContent = msg.text;
      } else {
        div.className = 'chat-msg';
        const author = document.createElement('span');
        author.className = `chat-author ${msg.color || 'spectator'}`;
        author.textContent = `${msg.name}:`;
        div.appendChild(author);
        div.appendChild(document.createTextNode(msg.text));
      }
      chatMessages.appendChild(div);
    }
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function maybeShowGameOverModal() {
    const rs = state.roomState;
    if (!rs || rs.status !== 'ended' || !rs.result) return;
    const key = `${rs.gameNumber}-${rs.result.reason}-${rs.result.winner}`;
    if (state.lastModalKey === key) return;
    state.lastModalKey = key;

    const { winner, reason } = rs.result;
    if (!winner) {
      resultIcon.textContent = '🤝';
      resultTitle.textContent = 'Remíza!';
    } else if (state.role === 'player' && winner === state.myColor) {
      resultIcon.textContent = '🏆';
      resultTitle.textContent = 'Vyhrál jsi!';
    } else if (state.role === 'player') {
      resultIcon.textContent = '😔';
      resultTitle.textContent = 'Prohrál jsi';
    } else {
      resultIcon.textContent = '🏁';
      resultTitle.textContent = `Vyhrává ${winner === 'w' ? 'bílý' : 'černý'}`;
    }

    resultSubtitle.textContent = reasonLabel(reason);
    btnModalRematch.classList.toggle('hidden', state.role !== 'player');
    gameOverModal.classList.remove('hidden');
  }

  function maybeShowLocalGameOverModal() {
    const st = state.chess.status();
    if (!st.over) return;
    const key = `local-${state.chess.history.length}-${st.reason}`;
    if (state.lastModalKey === key) return;
    state.lastModalKey = key;

    if (!st.winner) {
      resultIcon.textContent = '🤝';
      resultTitle.textContent = 'Remíza!';
    } else if (state.mode === 'bot') {
      const won = st.winner === state.myColor;
      resultIcon.textContent = won ? '🏆' : '🤖';
      resultTitle.textContent = won ? 'Porazil jsi bota!' : 'Bot vyhrál!';
    } else {
      resultIcon.textContent = '🏆';
      resultTitle.textContent = `Vyhrává ${st.winner === 'w' ? 'bílý' : 'černý'}!`;
    }
    resultSubtitle.textContent = reasonLabel(st.reason);
    btnModalRematch.classList.remove('hidden');
    btnModalRematch.textContent = '↻ Nová partie';
    gameOverModal.classList.remove('hidden');
  }

  // --- Event Listeners ---
  $('btnHome').addEventListener('click', showLobby);
  $('btnModalLobby').addEventListener('click', showLobby);
  $('btnModalClose').addEventListener('click', () => gameOverModal.classList.add('hidden'));

  btnMute.addEventListener('click', () => {
    Sound.toggleMute();
    updateMuteButton();
  });

  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.dataset.themeBtn));
  });

  document.querySelectorAll('#colorChoice .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#colorChoice .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.selectedColorPref = btn.dataset.color;
    });
  });

  document.querySelectorAll('#timeChoice .time-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#timeChoice .time-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.selectedTimePref = btn.dataset.time;
    });
  });

  $('createForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('createName').value.trim();
    const btnCreate = $('btnCreate');
    btnCreate.disabled = true;
    try {
      const customRules = customRulesToggle ? customRulesToggle.checked : true;
      await createOnlineRoom(name, state.selectedColorPref, state.selectedTimePref, customRules);
      toast('Místnost vytvořena! Pošli odkaz kamarádovi.', 'success');
    } catch (err) {
      toast(err.message || 'Chyba při vytváření hry.', 'error');
    } finally {
      btnCreate.disabled = false;
    }
  });

  $('joinForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('joinName').value.trim();
    const code = $('joinCode').value.trim().toUpperCase();
    if (code.length < 4) {
      toast('Zadej platný kód místnosti.', 'error');
      return;
    }
    const transport = await detectTransport();
    if (transport === 'ws') {
      try {
        const res = await fetch(`./api/rooms/${encodeURIComponent(code)}`);
        if (!res.ok) {
          toast('Místnost s tímto kódem nebyla nalezena.', 'error');
          return;
        }
      } catch {
        toast('Nepodařilo se ověřit místnost.', 'error');
        return;
      }
    }
    connectToRoom(code, name);
  });

  inviteJoinForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const code = inviteModalCode.textContent.trim().toUpperCase();
    const name = inviteJoinName.value.trim();
    inviteJoinModal.classList.add('hidden');
    connectToRoom(code, name);
  });

  $('btnInviteCancel').addEventListener('click', () => {
    inviteJoinModal.classList.add('hidden');
    window.history.replaceState({}, '', cleanBasePath());
  });

  document.querySelectorAll('#botLevelChoice .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#botLevelChoice .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.botLevel = btn.dataset.level;
    });
  });

  $('btnBotGame').addEventListener('click', startBotGame);
  $('btnLocalGame').addEventListener('click', startLocalGame);

  $('btnCopyInvite').addEventListener('click', () => copyText(inviteUrl(), 'Odkaz zkopírován do schránky!'));
  $('btnCopyCode').addEventListener('click', () => copyText(state.roomCode, 'Kód místnosti zkopírován!'));
  btnShareSmall.addEventListener('click', () => copyText(inviteUrl(), 'Odkaz zkopírován do schránky!'));

  $('btnFlip').addEventListener('click', () => {
    state.flipped = !state.flipped;
    renderBoard();
    renderPlayerBars();
    updateClockDisplays();
  });

  $('btnCopyPgn').addEventListener('click', () => {
    const rs = state.roomState;
    const headers = {};
    if (rs && rs.players) {
      if (rs.players.w) headers.White = rs.players.w.name;
      if (rs.players.b) headers.Black = rs.players.b.name;
      if (rs.result) {
        headers.Result = rs.result.winner === 'w' ? '1-0' : rs.result.winner === 'b' ? '0-1' : '1/2-1/2';
      }
    }
    copyText(state.chess.pgn(headers), 'PGN zápis zkopírován!');
  });

  btnDraw.addEventListener('click', () => sendWs({ type: 'draw_offer' }));

  btnResign.addEventListener('click', () => {
    if (confirm('Opravdu se chceš vzdát této partie?')) {
      sendWs({ type: 'resign' });
    }
  });

  btnRematch.addEventListener('click', () => sendWs({ type: 'rematch_offer' }));

  btnModalRematch.addEventListener('click', () => {
    gameOverModal.classList.add('hidden');
    if (state.mode === 'local') {
      startLocalGame();
    } else if (state.mode === 'bot') {
      startBotGame();
    } else {
      sendWs({ type: 'rematch_offer' });
      toast('Nabídka odvety odeslána.', 'info');
    }
  });

  btnOfferAccept.addEventListener('click', () => {
    const kind = offerBanner.dataset.kind;
    if (kind === 'draw') sendWs({ type: 'draw_respond', accept: true });
    else if (kind === 'rematch') sendWs({ type: 'rematch_respond', accept: true });
  });

  btnOfferDecline.addEventListener('click', () => {
    const kind = offerBanner.dataset.kind;
    if (kind === 'draw') sendWs({ type: 'draw_respond', accept: false });
    else if (kind === 'rematch') sendWs({ type: 'rematch_respond', accept: false });
  });

  $('btnLocalUndo').addEventListener('click', () => {
    cancelBotTimer();
    if (state.mode === 'bot') {
      // Undo back to player's turn
      const botColor = state.myColor === 'w' ? 'b' : 'w';
      if (state.chess.turn() === state.myColor && state.chess.history.length >= 2) {
        state.chess.undo();
        state.chess.undo();
      } else if (state.chess.turn() === botColor && state.chess.history.length >= 1) {
        state.chess.undo();
      }
    } else {
      state.chess.undo();
    }
    state.selectedSq = null;
    state.legalFromSelected = [];
    state.lastModalKey = null;
    gameOverModal.classList.add('hidden');
    renderAll();
  });

  $('btnLocalReset').addEventListener('click', () => {
    if (state.mode === 'bot') startBotGame();
    else startLocalGame();
  });

  chatForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    sendWs({ type: 'chat', text });
    chatInput.value = '';
  });

  // --- Initialization ---
  const savedTheme = (() => {
    try { return localStorage.getItem('sachy_theme') || 'wood'; } catch { return 'wood'; }
  })();
  setTheme(savedTheme);
  updateMuteButton();

  const savedName = loadName();
  if (savedName) {
    $('createName').value = savedName;
    $('joinName').value = savedName;
  }

  // Auto-open quick nickname dialog if ?room=CODE is in the URL
  const urlParams = new URLSearchParams(window.location.search);
  const urlRoom = urlParams.get('room');
  if (urlRoom && /^[A-Za-z0-9]{4,10}$/.test(urlRoom.trim())) {
    const code = urlRoom.trim().toUpperCase();
    $('joinCode').value = code;
    if (loadToken(code) && !isStaticHost()) {
      connectToRoom(code, savedName);
    } else {
      inviteModalCode.textContent = code;
      inviteJoinName.value = savedName;
      inviteJoinModal.classList.remove('hidden');
      setTimeout(() => inviteJoinName.focus(), 50);
    }
  }

  window.addEventListener('beforeunload', (ev) => {
    if (state.mode === 'online' && state.p2p && state.roomState && state.roomState.status === 'playing') {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
})();
