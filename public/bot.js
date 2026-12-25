(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../lib/chess.js'));
  } else {
    root.ChessBot = factory(root.ChessEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessEngine) {
  'use strict';

  const { Chess, pieceColor, pieceType } = ChessEngine;

  const MAT_VALUE = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

  // Piece-square tables from White's perspective (index 0 = a8, 63 = h1)
  const PST_P = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0,
  ];

  const PST_N = [
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,  0,  0,  0,  0,-20,-40,
    -30,  0, 10, 15, 15, 10,  0,-30,
    -30,  5, 15, 20, 20, 15,  5,-30,
    -30,  0, 15, 20, 20, 15,  0,-30,
    -30,  5, 10, 15, 15, 10,  5,-30,
    -40,-20,  0,  5,  5,  0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50,
  ];

  const PST_B = [
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5, 10, 10,  5,  0,-10,
    -10,  5,  5, 10, 10,  5,  5,-10,
    -10,  0, 10, 10, 10, 10,  0,-10,
    -10, 10, 10, 10, 10, 10, 10,-10,
    -10,  5,  0,  0,  0,  0,  5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20,
  ];

  const PST_R = [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0,
  ];

  const PST_Q = [
    -20,-10,-10, -5, -5,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5,  5,  5,  5,  0,-10,
     -5,  0,  5,  5,  5,  5,  0, -5,
      0,  0,  5,  5,  5,  5,  0, -5,
    -10,  5,  5,  5,  5,  5,  0,-10,
    -10,  0,  5,  0,  0,  0,  0,-10,
    -20,-10,-10, -5, -5,-10,-10,-20,
  ];

  const PST_K = [
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
     20, 20,  0,  0,  0,  0, 20, 20,
     20, 30, 10,  0,  0, 10, 30, 20,
  ];

  const PST = { P: PST_P, N: PST_N, B: PST_B, R: PST_R, Q: PST_Q, K: PST_K };

  function evaluate(chess) {
    const st = chess.status();
    if (st.over) {
      if (st.reason === 'queen-captured') {
        return st.winner === 'w' ? 50000 : -50000;
      }
      if (st.reason === 'checkmate') {
        return st.winner === 'w' ? 40000 : -40000;
      }
      return 0;
    }

    const board = chess.state.board;
    const custom = Boolean(chess.options.customRules);
    let score = 0;

    let wKingSq = -1;
    let bKingSq = -1;
    const wQueens = [];
    const bQueens = [];

    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (!p) continue;
      const c = pieceColor(p);
      const t = pieceType(p);
      const pstIdx = c === 'w' ? sq : (7 - Math.floor(sq / 8)) * 8 + (sq % 8);
      const val = (MAT_VALUE[t] || 0) + (PST[t] ? PST[t][pstIdx] : 0);
      score += c === 'w' ? val : -val;

      if (t === 'K') {
        if (c === 'w') wKingSq = sq;
        else bKingSq = sq;
      } else if (t === 'Q') {
        if (c === 'w') wQueens.push(sq);
        else bQueens.push(sq);
      }
    }

    // In custom rules, putting a queen adjacent to the enemy king is super dangerous
    // because the king can capture the queen immediately to win!
    if (custom) {
      if (bKingSq !== -1) {
        const kr = Math.floor(bKingSq / 8);
        const kc = bKingSq % 8;
        for (const qsq of wQueens) {
          const qr = Math.floor(qsq / 8);
          const qc = qsq % 8;
          const dist = Math.max(Math.abs(kr - qr), Math.abs(kc - qc));
          if (dist === 1) score -= chess.turn() === 'b' ? 4000 : 120;
        }
      }
      if (wKingSq !== -1) {
        const kr = Math.floor(wKingSq / 8);
        const kc = wKingSq % 8;
        for (const qsq of bQueens) {
          const qr = Math.floor(qsq / 8);
          const qc = qsq % 8;
          const dist = Math.max(Math.abs(kr - qr), Math.abs(kc - qc));
          if (dist === 1) score += chess.turn() === 'w' ? 4000 : 120;
        }
      }
    }

    return score;
  }

  function orderMoves(moves, customRules) {
    return moves.slice().sort((a, b) => {
      const score = (m) => {
        let s = 0;
        if (customRules && pieceType(m.piece) === 'K' && m.captured && pieceType(m.captured) === 'Q') {
          return 100000;
        }
        if (m.captured) {
          s += 10 * (MAT_VALUE[pieceType(m.captured)] || 0) - (MAT_VALUE[pieceType(m.piece)] || 0);
        }
        if (m.promotion) {
          s += customRules && m.promotion === 'R' ? 600 : (MAT_VALUE[m.promotion] || 0);
        }
        return s;
      };
      return score(b) - score(a);
    });
  }

  function minimax(chess, depth, alpha, beta, maximizing) {
    const st = chess.status();
    if (st.over || depth === 0) {
      const base = evaluate(chess);
      // Prefer faster wins and slower losses
      if (st.over && base > 0) return base + depth * 10;
      if (st.over && base < 0) return base - depth * 10;
      return base;
    }

    const moves = orderMoves(chess.legalMoves(), chess.options.customRules);
    if (moves.length === 0) return evaluate(chess);

    if (maximizing) {
      let best = -Infinity;
      for (const m of moves) {
        chess.move(m);
        const val = minimax(chess, depth - 1, alpha, beta, false);
        chess.undo();
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const m of moves) {
        chess.move(m);
        const val = minimax(chess, depth - 1, alpha, beta, true);
        chess.undo();
        if (val < best) best = val;
        if (val < beta) beta = val;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function chooseMove(fen, options = {}) {
    const level = options.level || 'medium'; // 'easy' | 'medium' | 'hard'
    const customRules = Boolean(options.customRules);
    const chess = new Chess(fen, { customRules });
    const moves = orderMoves(chess.legalMoves(), customRules);

    if (moves.length === 0) return null;
    if (moves.length === 1) {
      return { from: moves[0].from, to: moves[0].to, promotion: moves[0].promotion || null };
    }

    const depth = level === 'easy' ? 1 : level === 'hard' ? 3 : 2;
    const noise = level === 'easy' ? 220 : level === 'medium' ? 25 : 5;
    const maximizing = chess.turn() === 'w';

    let bestMove = moves[0];
    let bestScore = maximizing ? -Infinity : Infinity;

    for (const m of moves) {
      chess.move(m);
      const raw = minimax(chess, depth - 1, -Infinity, Infinity, !maximizing);
      chess.undo();

      // Avoid adding random noise to instant wins/losses
      const val = Math.abs(raw) > 20000 ? raw : raw + (Math.random() * 2 - 1) * noise;
      if (maximizing ? val > bestScore : val < bestScore) {
        bestScore = val;
        bestMove = m;
      }
    }

    return {
      from: bestMove.from,
      to: bestMove.to,
      promotion: bestMove.promotion || null,
    };
  }

  return { chooseMove };
});
