(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChessEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FILES = 'abcdefgh';
  const RANKS = '87654321';

  const KNIGHT_OFFSETS = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const QUEEN_DIRS = [...BISHOP_DIRS, ...ROOK_DIRS];
  const KING_OFFSETS = QUEEN_DIRS;

  const PROMOTION_TYPES = ['Q', 'R', 'B', 'N'];
  const PIECE_VALUES = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

  function sqToAlgebraic(sq) {
    if (sq < 0 || sq > 63) return '-';
    return FILES[sq % 8] + RANKS[Math.floor(sq / 8)];
  }

  function algebraicToSq(str) {
    if (!str || str === '-' || str.length !== 2) return -1;
    const c = FILES.indexOf(str[0]);
    const r = RANKS.indexOf(str[1]);
    if (c < 0 || r < 0) return -1;
    return r * 8 + c;
  }

  function otherColor(color) {
    return color === 'w' ? 'b' : 'w';
  }

  function pieceColor(piece) {
    return piece ? piece[0] : null;
  }

  function pieceType(piece) {
    return piece ? piece[1] : null;
  }

  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function squareColor(sq) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;
    return (r + c) % 2; // 0 light, 1 dark
  }

  function findKing(board, color) {
    const target = color + 'K';
    for (let i = 0; i < 64; i++) {
      if (board[i] === target) return i;
    }
    return -1;
  }

  function isSquareAttacked(board, sq, byColor) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;

    // Pawns
    const pawnRow = byColor === 'w' ? r + 1 : r - 1;
    const pawn = byColor + 'P';
    if (pawnRow >= 0 && pawnRow < 8) {
      if (c > 0 && board[pawnRow * 8 + (c - 1)] === pawn) return true;
      if (c < 7 && board[pawnRow * 8 + (c + 1)] === pawn) return true;
    }

    // Knights
    const knight = byColor + 'N';
    for (let i = 0; i < KNIGHT_OFFSETS.length; i++) {
      const nr = r + KNIGHT_OFFSETS[i][0];
      const nc = c + KNIGHT_OFFSETS[i][1];
      if (inBounds(nr, nc) && board[nr * 8 + nc] === knight) return true;
    }

    // Kings
    const king = byColor + 'K';
    for (let i = 0; i < KING_OFFSETS.length; i++) {
      const kr = r + KING_OFFSETS[i][0];
      const kc = c + KING_OFFSETS[i][1];
      if (inBounds(kr, kc) && board[kr * 8 + kc] === king) return true;
    }

    // Bishops / Queens
    const bishop = byColor + 'B';
    const queen = byColor + 'Q';
    for (let i = 0; i < BISHOP_DIRS.length; i++) {
      let nr = r + BISHOP_DIRS[i][0];
      let nc = c + BISHOP_DIRS[i][1];
      while (inBounds(nr, nc)) {
        const p = board[nr * 8 + nc];
        if (p) {
          if (p === bishop || p === queen) return true;
          break;
        }
        nr += BISHOP_DIRS[i][0];
        nc += BISHOP_DIRS[i][1];
      }
    }

    // Rooks / Queens
    const rook = byColor + 'R';
    for (let i = 0; i < ROOK_DIRS.length; i++) {
      let nr = r + ROOK_DIRS[i][0];
      let nc = c + ROOK_DIRS[i][1];
      while (inBounds(nr, nc)) {
        const p = board[nr * 8 + nc];
        if (p) {
          if (p === rook || p === queen) return true;
          break;
        }
        nr += ROOK_DIRS[i][0];
        nc += ROOK_DIRS[i][1];
      }
    }

    return false;
  }

  function cloneState(state) {
    return {
      board: state.board.slice(),
      turn: state.turn,
      castling: { ...state.castling },
      epSquare: state.epSquare,
      halfMove: state.halfMove,
      fullMove: state.fullMove,
    };
  }

  function applyMoveRaw(state, move) {
    const board = state.board.slice();
    const castling = { ...state.castling };
    const piece = board[move.from];
    const color = pieceColor(piece);
    const type = pieceType(piece);
    let captured = board[move.to];
    let epSquare = -1;

    board[move.from] = null;

    if (move.flags === 'ep') {
      const capSq = color === 'w' ? move.to + 8 : move.to - 8;
      captured = board[capSq];
      board[capSq] = null;
      board[move.to] = piece;
    } else if (move.flags === 'castle-k') {
      board[move.to] = piece;
      if (color === 'w') {
        board[61] = board[63];
        board[63] = null;
      } else {
        board[5] = board[7];
        board[7] = null;
      }
    } else if (move.flags === 'castle-q') {
      board[move.to] = piece;
      if (color === 'w') {
        board[59] = board[56];
        board[56] = null;
      } else {
        board[3] = board[0];
        board[0] = null;
      }
    } else if (move.promotion) {
      board[move.to] = color + move.promotion;
    } else {
      board[move.to] = piece;
    }

    // Double pawn push sets en passant square
    if (type === 'P' && Math.abs(move.to - move.from) === 16) {
      epSquare = (move.from + move.to) / 2;
    }

    // Update castling rights
    if (type === 'K') {
      if (color === 'w') {
        castling.wK = false;
        castling.wQ = false;
      } else {
        castling.bK = false;
        castling.bQ = false;
      }
    }
    if (move.from === 63 || move.to === 63) castling.wK = false;
    if (move.from === 56 || move.to === 56) castling.wQ = false;
    if (move.from === 7 || move.to === 7) castling.bK = false;
    if (move.from === 0 || move.to === 0) castling.bQ = false;

    const halfMove = (type === 'P' || captured) ? 0 : state.halfMove + 1;
    const fullMove = color === 'b' ? state.fullMove + 1 : state.fullMove;

    return {
      board,
      turn: otherColor(color),
      castling,
      epSquare,
      halfMove,
      fullMove,
      captured,
    };
  }

  function generatePseudoMoves(state, color) {
    const board = state.board;
    const enemy = otherColor(color);
    const moves = [];

    for (let sq = 0; sq < 64; sq++) {
      const piece = board[sq];
      if (!piece || pieceColor(piece) !== color) continue;

      const type = pieceType(piece);
      const r = Math.floor(sq / 8);
      const c = sq % 8;

      if (type === 'P') {
        const dir = color === 'w' ? -1 : 1;
        const startRow = color === 'w' ? 6 : 1;
        const promoRow = color === 'w' ? 0 : 7;
        const oneRow = r + dir;

        if (inBounds(oneRow, c)) {
          const oneSq = oneRow * 8 + c;
          if (!board[oneSq]) {
            if (oneRow === promoRow) {
              for (const promo of PROMOTION_TYPES) {
                moves.push({ from: sq, to: oneSq, piece, promotion: promo, flags: 'promo' });
              }
            } else {
              moves.push({ from: sq, to: oneSq, piece, flags: '' });
              if (r === startRow) {
                const twoRow = r + dir * 2;
                const twoSq = twoRow * 8 + c;
                if (!board[twoSq]) {
                  moves.push({ from: sq, to: twoSq, piece, flags: 'double' });
                }
              }
            }
          }

          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (!inBounds(oneRow, nc)) continue;
            const capSq = oneRow * 8 + nc;
            const target = board[capSq];
            if (target && pieceColor(target) === enemy) {
              if (oneRow === promoRow) {
                for (const promo of PROMOTION_TYPES) {
                  moves.push({ from: sq, to: capSq, piece, captured: target, promotion: promo, flags: 'promo' });
                }
              } else {
                moves.push({ from: sq, to: capSq, piece, captured: target, flags: 'capture' });
              }
            } else if (capSq === state.epSquare) {
              const epCapSq = color === 'w' ? capSq + 8 : capSq - 8;
              moves.push({ from: sq, to: capSq, piece, captured: board[epCapSq], flags: 'ep' });
            }
          }
        }
      } else if (type === 'N') {
        for (const [dr, dc] of KNIGHT_OFFSETS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const to = nr * 8 + nc;
          const target = board[to];
          if (!target) {
            moves.push({ from: sq, to, piece, flags: '' });
          } else if (pieceColor(target) === enemy) {
            moves.push({ from: sq, to, piece, captured: target, flags: 'capture' });
          }
        }
      } else if (type === 'B' || type === 'R' || type === 'Q') {
        const dirs = type === 'B' ? BISHOP_DIRS : type === 'R' ? ROOK_DIRS : QUEEN_DIRS;
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBounds(nr, nc)) {
            const to = nr * 8 + nc;
            const target = board[to];
            if (!target) {
              moves.push({ from: sq, to, piece, flags: '' });
            } else {
              if (pieceColor(target) === enemy) {
                moves.push({ from: sq, to, piece, captured: target, flags: 'capture' });
              }
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (type === 'K') {
        for (const [dr, dc] of KING_OFFSETS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const to = nr * 8 + nc;
          const target = board[to];
          if (!target) {
            moves.push({ from: sq, to, piece, flags: '' });
          } else if (pieceColor(target) === enemy) {
            moves.push({ from: sq, to, piece, captured: target, flags: 'capture' });
          }
        }

        // Castling
        if (!isSquareAttacked(board, sq, enemy)) {
          if (color === 'w' && sq === 60) {
            if (state.castling.wK && board[63] === 'wR' && !board[61] && !board[62] &&
                !isSquareAttacked(board, 61, enemy) && !isSquareAttacked(board, 62, enemy)) {
              moves.push({ from: 60, to: 62, piece, flags: 'castle-k' });
            }
            if (state.castling.wQ && board[56] === 'wR' && !board[59] && !board[58] && !board[57] &&
                !isSquareAttacked(board, 59, enemy) && !isSquareAttacked(board, 58, enemy)) {
              moves.push({ from: 60, to: 58, piece, flags: 'castle-q' });
            }
          } else if (color === 'b' && sq === 4) {
            if (state.castling.bK && board[7] === 'bR' && !board[5] && !board[6] &&
                !isSquareAttacked(board, 5, enemy) && !isSquareAttacked(board, 6, enemy)) {
              moves.push({ from: 4, to: 6, piece, flags: 'castle-k' });
            }
            if (state.castling.bQ && board[0] === 'bR' && !board[3] && !board[2] && !board[1] &&
                !isSquareAttacked(board, 3, enemy) && !isSquareAttacked(board, 2, enemy)) {
              moves.push({ from: 4, to: 2, piece, flags: 'castle-q' });
            }
          }
        }
      }
    }

    return moves;
  }

  function generateLegalMoves(state, color, options = {}) {
    const side = color || state.turn;
    const enemy = otherColor(side);
    const customRules = Boolean(options.customRules);
    const pseudo = generatePseudoMoves(state, side);
    const legal = [];

    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      const movingType = pieceType(m.piece);
      const capturedType = pieceType(m.captured);

      // Custom rule: enemy queen can only be captured by the king
      if (customRules && capturedType === 'Q' && movingType !== 'K') {
        continue;
      }

      // Custom rule: king capturing enemy queen wins immediately (even if square is defended)
      if (customRules && movingType === 'K' && capturedType === 'Q') {
        legal.push(m);
        continue;
      }

      const next = applyMoveRaw(state, m);
      const kingSq = findKing(next.board, side);
      if (kingSq !== -1 && !isSquareAttacked(next.board, kingSq, enemy)) {
        legal.push(m);
      }
    }

    // Custom rule: if the queen can legally capture a pawn, she must do so
    if (customRules) {
      const forced = legal.filter(
        (m) => pieceType(m.piece) === 'Q' && m.captured && pieceType(m.captured) === 'P'
      );
      if (forced.length > 0) {
        return forced;
      }
    }

    return legal;
  }

  function boardToFenPlacement(board) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      let rowStr = '';
      for (let c = 0; c < 8; c++) {
        const p = board[r * 8 + c];
        if (!p) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += empty;
            empty = 0;
          }
          const letter = pieceType(p);
          rowStr += pieceColor(p) === 'w' ? letter : letter.toLowerCase();
        }
      }
      if (empty > 0) rowStr += empty;
      rows.push(rowStr);
    }
    return rows.join('/');
  }

  function castlingToStr(castling) {
    let s = '';
    if (castling.wK) s += 'K';
    if (castling.wQ) s += 'Q';
    if (castling.bK) s += 'k';
    if (castling.bQ) s += 'q';
    return s || '-';
  }

  function stateToFen(state) {
    return [
      boardToFenPlacement(state.board),
      state.turn,
      castlingToStr(state.castling),
      sqToAlgebraic(state.epSquare),
      String(state.halfMove),
      String(state.fullMove),
    ].join(' ');
  }

  function parseFen(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) {
      throw new Error('Neplatný FEN řetězec.');
    }

    const board = new Array(64).fill(null);
    const ranks = parts[0].split('/');
    if (ranks.length !== 8) {
      throw new Error('Neplatný popis šachovnice ve FEN.');
    }

    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of ranks[r]) {
        if (ch >= '1' && ch <= '8') {
          c += parseInt(ch, 10);
        } else {
          const color = ch === ch.toUpperCase() ? 'w' : 'b';
          const type = ch.toUpperCase();
          if (!'PNBRQK'.includes(type) || c >= 8) {
            throw new Error('Neplatná figura nebo sloupec ve FEN.');
          }
          board[r * 8 + c] = color + type;
          c++;
        }
      }
      if (c !== 8) {
        throw new Error('Řada ve FEN nemá 8 polí.');
      }
    }

    const turn = parts[1] === 'b' ? 'b' : 'w';
    const castleStr = parts[2];
    const castling = {
      wK: castleStr.includes('K'),
      wQ: castleStr.includes('Q'),
      bK: castleStr.includes('k'),
      bQ: castleStr.includes('q'),
    };
    const epSquare = algebraicToSq(parts[3]);
    const halfMove = parts[4] ? parseInt(parts[4], 10) || 0 : 0;
    const fullMove = parts[5] ? parseInt(parts[5], 10) || 1 : 1;

    return { board, turn, castling, epSquare, halfMove, fullMove };
  }

  function hasLegalEnPassant(state, options = {}) {
    if (state.epSquare === -1) return false;
    const legal = generateLegalMoves(state, state.turn, options);
    return legal.some((m) => m.flags === 'ep');
  }

  function positionKey(state, options = {}) {
    const ep = hasLegalEnPassant(state, options) ? sqToAlgebraic(state.epSquare) : '-';
    return [
      boardToFenPlacement(state.board),
      state.turn,
      castlingToStr(state.castling),
      ep,
    ].join(' ');
  }

  function isInsufficientMaterial(board) {
    const pieces = { w: [], b: [] };
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (!p) continue;
      const type = pieceType(p);
      if (type === 'K') continue;
      pieces[pieceColor(p)].push({ type, sq });
    }

    const total = pieces.w.length + pieces.b.length;
    if (total === 0) return true; // K vs K
    if (total === 1) {
      const single = pieces.w[0] || pieces.b[0];
      return single.type === 'B' || single.type === 'N';
    }
    if (total === 2 && pieces.w.length === 1 && pieces.b.length === 1) {
      const w = pieces.w[0];
      const b = pieces.b[0];
      if (w.type === 'B' && b.type === 'B' && squareColor(w.sq) === squareColor(b.sq)) {
        return true;
      }
    }
    return false;
  }

  function computeSan(state, move, allLegal, nextState, options = {}) {
    if (move.flags === 'castle-k') {
      const checkSuffix = getCheckSuffix(nextState, options);
      return 'O-O' + checkSuffix;
    }
    if (move.flags === 'castle-q') {
      const checkSuffix = getCheckSuffix(nextState, options);
      return 'O-O-O' + checkSuffix;
    }

    const type = pieceType(move.piece);
    const isCapture = Boolean(move.captured || move.flags === 'ep');
    let san = '';

    if (type === 'P') {
      if (isCapture) {
        san += FILES[move.from % 8] + 'x';
      }
      san += sqToAlgebraic(move.to);
      if (move.promotion) {
        san += '=' + move.promotion;
      }
    } else {
      san += type;
      const others = allLegal.filter(
        (m) => m !== move && m.piece === move.piece && m.to === move.to
      );
      if (others.length > 0) {
        const fromFile = move.from % 8;
        const fromRank = Math.floor(move.from / 8);
        const sameFile = others.some((m) => (m.from % 8) === fromFile);
        const sameRank = others.some((m) => Math.floor(m.from / 8) === fromRank);
        if (!sameFile) {
          san += FILES[fromFile];
        } else if (!sameRank) {
          san += RANKS[fromRank];
        } else {
          san += sqToAlgebraic(move.from);
        }
      }
      if (isCapture) {
        san += 'x';
      }
      san += sqToAlgebraic(move.to);
    }

    if (options.customRules && move.captured && pieceType(move.captured) === 'Q' && type === 'K') {
      san += '#';
    } else {
      san += getCheckSuffix(nextState, options);
    }
    return san;
  }

  function getCheckSuffix(nextState, options = {}) {
    const enemy = nextState.turn;
    const kingSq = findKing(nextState.board, enemy);
    if (kingSq === -1) return '';
    if (!isSquareAttacked(nextState.board, kingSq, otherColor(enemy))) return '';
    const responses = generateLegalMoves(nextState, enemy, options);
    return responses.length === 0 ? '#' : '+';
  }

  class Chess {
    constructor(fen, options = {}) {
      this.options = { customRules: Boolean(options.customRules) };
      this.reset(fen || INITIAL_FEN, this.options);
    }

    setOptions(options = {}) {
      this.options = { ...this.options, ...options };
    }

    reset(fen = INITIAL_FEN, options = null) {
      if (options) {
        this.options = { customRules: Boolean(options.customRules) };
      }
      this.state = parseFen(fen);
      this.history = [];
      this.snapshots = [];
      this.positionCounts = new Map();
      const key = positionKey(this.state, this.options);
      this.positionCounts.set(key, 1);
      this.startFen = fen;
    }

    loadFen(fen, options = null) {
      this.reset(fen, options);
    }

    fen() {
      return stateToFen(this.state);
    }

    turn() {
      return this.state.turn;
    }

    board() {
      return this.state.board.slice();
    }

    get(square) {
      const sq = typeof square === 'string' ? algebraicToSq(square) : square;
      if (sq < 0 || sq > 63) return null;
      return this.state.board[sq];
    }

    inCheck(color) {
      const side = color || this.state.turn;
      const kingSq = findKing(this.state.board, side);
      if (kingSq === -1) return false;
      return isSquareAttacked(this.state.board, kingSq, otherColor(side));
    }

    kingSquare(color) {
      return findKing(this.state.board, color || this.state.turn);
    }

    forcedQueenCaptures() {
      if (!this.options.customRules) return [];
      const all = generateLegalMoves(this.state, this.state.turn, this.options);
      const forced = all.filter(
        (m) => pieceType(m.piece) === 'Q' && m.captured && pieceType(m.captured) === 'P'
      );
      return forced.map((m) => ({
        from: sqToAlgebraic(m.from),
        to: sqToAlgebraic(m.to),
        fromSq: m.from,
        toSq: m.to,
      }));
    }

    legalMoves(fromSquare) {
      const all = generateLegalMoves(this.state, this.state.turn, this.options);
      const filtered = fromSquare !== undefined && fromSquare !== null
        ? all.filter((m) => m.from === (typeof fromSquare === 'string' ? algebraicToSq(fromSquare) : fromSquare))
        : all;

      return filtered.map((m) => ({
        from: sqToAlgebraic(m.from),
        to: sqToAlgebraic(m.to),
        fromSq: m.from,
        toSq: m.to,
        piece: m.piece,
        captured: m.captured || null,
        promotion: m.promotion || null,
        flags: m.flags,
      }));
    }

    move(input) {
      const fromSq = typeof input.from === 'string' ? algebraicToSq(input.from) : input.from;
      const toSq = typeof input.to === 'string' ? algebraicToSq(input.to) : input.to;
      const promo = input.promotion ? String(input.promotion).toUpperCase() : null;

      if (fromSq < 0 || fromSq > 63 || toSq < 0 || toSq > 63) return null;

      const allLegal = generateLegalMoves(this.state, this.state.turn, this.options);
      let chosen = null;

      for (const m of allLegal) {
        if (m.from === fromSq && m.to === toSq) {
          if (m.promotion) {
            if ((promo || 'Q') === m.promotion) {
              chosen = m;
              break;
            }
          } else {
            chosen = m;
            break;
          }
        }
      }

      if (!chosen) return null;

      const nextState = applyMoveRaw(this.state, chosen);
      const san = computeSan(this.state, chosen, allLegal, nextState, this.options);

      this.snapshots.push(cloneState(this.state));
      this.state = {
        board: nextState.board,
        turn: nextState.turn,
        castling: nextState.castling,
        epSquare: nextState.epSquare,
        halfMove: nextState.halfMove,
        fullMove: nextState.fullMove,
      };

      const key = positionKey(this.state, this.options);
      this.positionCounts.set(key, (this.positionCounts.get(key) || 0) + 1);

      const record = {
        from: sqToAlgebraic(chosen.from),
        to: sqToAlgebraic(chosen.to),
        fromSq: chosen.from,
        toSq: chosen.to,
        piece: chosen.piece,
        color: pieceColor(chosen.piece),
        captured: nextState.captured || null,
        promotion: chosen.promotion || null,
        flags: chosen.flags,
        san,
        fen: this.fen(),
      };
      this.history.push(record);
      return record;
    }

    undo() {
      if (this.snapshots.length === 0) return null;
      const key = positionKey(this.state, this.options);
      const count = this.positionCounts.get(key) || 1;
      if (count <= 1) {
        this.positionCounts.delete(key);
      } else {
        this.positionCounts.set(key, count - 1);
      }
      this.state = this.snapshots.pop();
      return this.history.pop();
    }

    isQueenCaptured() {
      if (!this.options.customRules || this.history.length === 0) return false;
      const last = this.history[this.history.length - 1];
      return Boolean(last.captured && pieceType(last.captured) === 'Q');
    }

    isCheckmate() {
      return this.inCheck(this.state.turn) && generateLegalMoves(this.state, this.state.turn, this.options).length === 0;
    }

    isStalemate() {
      return !this.inCheck(this.state.turn) && generateLegalMoves(this.state, this.state.turn, this.options).length === 0;
    }

    isThreefoldRepetition() {
      const key = positionKey(this.state, this.options);
      return (this.positionCounts.get(key) || 0) >= 3;
    }

    isFiftyMoveRule() {
      return this.state.halfMove >= 100;
    }

    isInsufficientMaterial() {
      return isInsufficientMaterial(this.state.board);
    }

    status() {
      if (this.isQueenCaptured()) {
        const last = this.history[this.history.length - 1];
        return {
          over: true,
          reason: 'queen-captured',
          winner: last.color,
        };
      }
      if (this.isCheckmate()) {
        return {
          over: true,
          reason: 'checkmate',
          winner: otherColor(this.state.turn),
        };
      }
      if (this.isStalemate()) {
        return { over: true, reason: 'stalemate', winner: null };
      }
      if (this.isInsufficientMaterial()) {
        return { over: true, reason: 'insufficient', winner: null };
      }
      if (this.isThreefoldRepetition()) {
        return { over: true, reason: 'repetition', winner: null };
      }
      if (this.isFiftyMoveRule()) {
        return { over: true, reason: 'fifty-move', winner: null };
      }
      return { over: false, reason: null, winner: null };
    }

    capturedPieces() {
      const startCounts = {
        w: { Q: 1, R: 2, B: 2, N: 2, P: 8 },
        b: { Q: 1, R: 2, B: 2, N: 2, P: 8 },
      };
      const remaining = {
        w: { Q: 0, R: 0, B: 0, N: 0, P: 0 },
        b: { Q: 0, R: 0, B: 0, N: 0, P: 0 },
      };
      let wMaterial = 0;
      let bMaterial = 0;

      for (let i = 0; i < 64; i++) {
        const p = this.state.board[i];
        if (!p) continue;
        const c = pieceColor(p);
        const t = pieceType(p);
        if (t !== 'K') {
          remaining[c][t]++;
          if (c === 'w') wMaterial += PIECE_VALUES[t];
          else bMaterial += PIECE_VALUES[t];
        }
      }

      const order = ['Q', 'R', 'B', 'N', 'P'];
      const wCaptured = []; // black pieces captured by white
      const bCaptured = []; // white pieces captured by black

      for (const t of order) {
        const missingBlack = Math.max(0, startCounts.b[t] - remaining.b[t]);
        for (let i = 0; i < missingBlack; i++) wCaptured.push('b' + t);
        const missingWhite = Math.max(0, startCounts.w[t] - remaining.w[t]);
        for (let i = 0; i < missingWhite; i++) bCaptured.push('w' + t);
      }

      return {
        byWhite: wCaptured,
        byBlack: bCaptured,
        advantage: wMaterial - bMaterial,
      };
    }

    pgn(headers = {}) {
      const lines = [];
      const defaults = {
        Event: 'Šachy Online',
        Site: 'Online',
        Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
        White: 'Bílý',
        Black: 'Černý',
        Result: '*',
        ...headers,
      };
      if (this.startFen && this.startFen !== INITIAL_FEN) {
        defaults.SetUp = '1';
        defaults.FEN = this.startFen;
      }
      for (const [k, v] of Object.entries(defaults)) {
        lines.push(`[${k} "${String(v).replace(/"/g, '\\"')}"]`);
      }
      lines.push('');

      let moveText = '';
      for (let i = 0; i < this.history.length; i++) {
        if (i % 2 === 0) {
          moveText += `${Math.floor(i / 2) + 1}. `;
        }
        moveText += this.history[i].san + ' ';
      }
      moveText += defaults.Result;
      lines.push(moveText.trim());
      return lines.join('\n');
    }
  }

  return {
    Chess,
    INITIAL_FEN,
    PIECE_VALUES,
    sqToAlgebraic,
    algebraicToSq,
    pieceColor,
    pieceType,
    otherColor,
  };
});
