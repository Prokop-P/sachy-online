'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess, INITIAL_FEN } = require('../lib/chess.js');

test('starting position has 20 legal moves and round-trips FEN', () => {
  const chess = new Chess();
  assert.equal(chess.fen(), INITIAL_FEN);
  assert.equal(chess.legalMoves().length, 20);
  assert.equal(chess.turn(), 'w');
  assert.equal(chess.inCheck(), false);
  assert.equal(chess.status().over, false);
});

test('Fool’s mate ends in checkmate with correct SAN', () => {
  const chess = new Chess();
  assert.equal(chess.move({ from: 'f2', to: 'f3' }).san, 'f3');
  assert.equal(chess.move({ from: 'e7', to: 'e5' }).san, 'e5');
  assert.equal(chess.move({ from: 'g2', to: 'g4' }).san, 'g4');
  const mate = chess.move({ from: 'd8', to: 'h4' });
  assert.equal(mate.san, 'Qh4#');
  assert.equal(chess.isCheckmate(), true);
  assert.deepEqual(chess.status(), { over: true, reason: 'checkmate', winner: 'b' });
});

test('Scholar’s mate produces checkmate for white', () => {
  const chess = new Chess();
  const seq = [
    ['e2', 'e4'], ['e7', 'e5'],
    ['f1', 'c4'], ['b8', 'c6'],
    ['d1', 'h5'], ['g8', 'f6'],
    ['h5', 'f7'],
  ];
  let last;
  for (const [from, to] of seq) {
    last = chess.move({ from, to });
    assert.ok(last, `Move ${from}-${to} should be legal`);
  }
  assert.equal(last.san, 'Qxf7#');
  assert.deepEqual(chess.status(), { over: true, reason: 'checkmate', winner: 'w' });
});

test('castling kingside and queenside rules are enforced', () => {
  // Both castling options available
  const chess = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const kingMoves = chess.legalMoves('e1').map((m) => m.to);
  assert.ok(kingMoves.includes('g1'));
  assert.ok(kingMoves.includes('c1'));

  const castleK = chess.move({ from: 'e1', to: 'g1' });
  assert.equal(castleK.san, 'O-O');
  assert.equal(chess.get('f1'), 'wR');
  assert.equal(chess.get('g1'), 'wK');

  const castleQ = chess.move({ from: 'e8', to: 'c8' });
  assert.equal(castleQ.san, 'O-O-O');
  assert.equal(chess.get('d8'), 'bR');
  assert.equal(chess.get('c8'), 'bK');

  // Cannot castle through attacked square (f1 attacked by bishop on c4)
  const blocked = new Chess('r3k2r/8/8/8/2b5/8/8/R3K2R w KQkq - 0 1');
  const blockedMoves = blocked.legalMoves('e1').map((m) => m.to);
  assert.equal(blockedMoves.includes('g1'), false);
  assert.equal(blockedMoves.includes('c1'), true);

  // Cannot castle out of check
  const inCheck = new Chess('4k2r/8/8/8/4r3/8/8/R3K2R w KQ - 0 1');
  const checkMoves = inCheck.legalMoves('e1').map((m) => m.to);
  assert.equal(checkMoves.includes('g1'), false);
  assert.equal(checkMoves.includes('c1'), false);
});

test('en passant works and respects horizontal pin', () => {
  const chess = new Chess();
  chess.move({ from: 'e2', to: 'e4' });
  chess.move({ from: 'a7', to: 'a6' });
  chess.move({ from: 'e4', to: 'e5' });
  chess.move({ from: 'd7', to: 'd5' });
  const ep = chess.move({ from: 'e5', to: 'd6' });
  assert.ok(ep);
  assert.equal(ep.flags, 'ep');
  assert.equal(ep.san, 'exd6');
  assert.equal(chess.get('d5'), null);
  assert.equal(chess.get('d6'), 'wP');

  // Horizontal pin: white king on a5, white pawn on e5, black pawn just moved d7-d5, black rook on h5
  const pinned = new Chess('4k3/8/8/K2pP2r/8/8/8/8 w - d6 0 1');
  const epMoves = pinned.legalMoves('e5').filter((m) => m.to === 'd6');
  assert.equal(epMoves.length, 0);
});

test('pawn promotion generates Q/R/B/N and handles check suffix', () => {
  const chess = new Chess('6k1/4P3/8/8/8/8/8/4K3 w - - 0 1');
  const promos = chess.legalMoves('e7').filter((m) => m.to === 'e8').map((m) => m.promotion).sort();
  assert.deepEqual(promos, ['B', 'N', 'Q', 'R']);

  const qPromo = chess.move({ from: 'e7', to: 'e8', promotion: 'Q' });
  assert.equal(qPromo.san, 'e8=Q+');
  assert.equal(chess.get('e8'), 'wQ');
  assert.equal(chess.inCheck('b'), true);
});

test('stalemate is detected as a draw', () => {
  const chess = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(chess.isStalemate(), true);
  assert.deepEqual(chess.status(), { over: true, reason: 'stalemate', winner: null });
});

test('insufficient material detection covers standard cases', () => {
  assert.equal(new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1').isInsufficientMaterial(), true);
  assert.equal(new Chess('4k3/8/8/8/8/8/5N2/4K3 w - - 0 1').isInsufficientMaterial(), true);
  assert.equal(new Chess('4k3/8/8/8/8/8/5B2/4K3 w - - 0 1').isInsufficientMaterial(), true);
  // Same-color bishops (c6 is light: r=2,c=2; f3 is light: r=5,c=5)
  assert.equal(new Chess('4k3/8/2b5/8/8/5B2/8/4K3 w - - 0 1').isInsufficientMaterial(), true);
  // Opposite-color bishops (c6 light, f2 dark) -> sufficient
  assert.equal(new Chess('4k3/8/2b5/8/8/8/5B2/4K3 w - - 0 1').isInsufficientMaterial(), false);
  // Pawn left -> sufficient
  assert.equal(new Chess('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1').isInsufficientMaterial(), false);
});

test('threefold repetition triggers draw', () => {
  const chess = new Chess();
  const cycle = [
    ['g1', 'f3'], ['g8', 'f6'],
    ['f3', 'g1'], ['f6', 'g8'],
  ];
  for (let i = 0; i < 2; i++) {
    for (const [from, to] of cycle) {
      assert.ok(chess.move({ from, to }));
    }
  }
  assert.equal(chess.isThreefoldRepetition(), true);
  assert.deepEqual(chess.status(), { over: true, reason: 'repetition', winner: null });
});

test('fifty-move rule triggers draw', () => {
  const chess = new Chess('4k3/8/8/8/8/8/R7/4K3 w - - 99 50');
  assert.equal(chess.isFiftyMoveRule(), false);
  chess.move({ from: 'a2', to: 'b2' });
  assert.equal(chess.isFiftyMoveRule(), true);
  assert.deepEqual(chess.status(), { over: true, reason: 'fifty-move', winner: null });
});

test('SAN disambiguation for rooks on same rank and file', () => {
  const chess = new Chess('4k3/8/8/8/8/8/4K3/R6R w - - 0 1');
  const m = chess.move({ from: 'a1', to: 'd1' });
  assert.equal(m.san, 'Rad1');

  const fileChess = new Chess('4k3/8/8/8/R7/8/8/R3K3 w - - 0 1');
  const m2 = fileChess.move({ from: 'a4', to: 'a2' });
  assert.equal(m2.san, 'R4a2');
});

test('undo restores previous position and repetition count', () => {
  const chess = new Chess();
  const startFen = chess.fen();
  chess.move({ from: 'e2', to: 'e4' });
  chess.move({ from: 'e7', to: 'e5' });
  chess.undo();
  chess.undo();
  assert.equal(chess.fen(), startFen);
  assert.equal(chess.history.length, 0);
});

test('PGN export includes moves and headers', () => {
  const chess = new Chess();
  chess.move({ from: 'e2', to: 'e4' });
  chess.move({ from: 'c7', to: 'c5' });
  chess.move({ from: 'g1', to: 'f3' });
  const pgn = chess.pgn({ White: 'Jakub', Black: 'Petr', Result: '*' });
  assert.ok(pgn.includes('[White "Jakub"]'));
  assert.ok(pgn.includes('[Black "Petr"]'));
  assert.ok(pgn.includes('1. e4 c5 2. Nf3 *'));
});

test('capturing an unmoved rook clears its castling right', () => {
  const chess = new Chess('r3k2r/6B1/8/8/8/8/8/4K3 w kq - 0 1');
  chess.move({ from: 'g7', to: 'h8' });
  const castlingField = chess.fen().split(' ')[2];
  assert.equal(castlingField, 'q');
});

test('custom rule: queen must capture a pawn if legally able', () => {
  const chess = new Chess('4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1', { customRules: true });
  const legal = chess.legalMoves();
  assert.equal(legal.length, 1);
  assert.equal(legal[0].from, 'd1');
  assert.equal(legal[0].to, 'd5');
  assert.equal(chess.forcedQueenCaptures().length, 1);

  // Moving the king or another queen square is rejected
  assert.equal(chess.move({ from: 'e1', to: 'e2' }), null);
  assert.equal(chess.move({ from: 'd1', to: 'd4' }), null);
  // Forced capture succeeds
  const m = chess.move({ from: 'd1', to: 'd5' });
  assert.ok(m);
  assert.equal(m.san, 'Qxd5');
});

test('custom rule: queen can only be captured by the king', () => {
  // White queen on d4 is attacked by black pawn e5, black rook d8, black knight b3, and black king e3
  const chess = new Chess('3rk3/8/8/4p3/3Q4/1n2k3/8/4K3 b - - 0 1', { customRules: true });
  const legal = chess.legalMoves();
  const capturesOfQueen = legal.filter((m) => m.to === 'd4');
  assert.equal(capturesOfQueen.length, 1);
  assert.equal(capturesOfQueen[0].piece, 'bK');

  assert.equal(chess.move({ from: 'e5', to: 'd4' }), null);
  assert.equal(chess.move({ from: 'd8', to: 'd4' }), null);
  assert.equal(chess.move({ from: 'b3', to: 'd4' }), null);
});

test('custom rule: capturing the queen with the king wins immediately (even if defended)', () => {
  // White queen on d2 is defended by white rook on d1, black king is on e2
  const chess = new Chess('4k3/8/8/8/8/8/3Qk3/3R3K b - - 0 1', { customRules: true });
  const winMove = chess.move({ from: 'e2', to: 'd2' });
  assert.ok(winMove);
  assert.deepEqual(chess.status(), { over: true, reason: 'queen-captured', winner: 'b' });
});

test('custom rule: pinned queen is not forced into an illegal move exposing king', () => {
  // White king on d1, white queen on d2, black rook on d8 (pinning queen), black pawn on e3
  const chess = new Chess('3rk3/8/8/8/8/4p3/3Q4/3K4 w - - 0 1', { customRules: true });
  // Queen cannot take e3 because it exposes d1 king to d8 rook
  assert.equal(chess.forcedQueenCaptures().length, 0);
  const legal = chess.legalMoves();
  assert.ok(legal.some((m) => m.from === 'd2' && m.to === 'd3'));
});
