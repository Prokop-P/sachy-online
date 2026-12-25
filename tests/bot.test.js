'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('../lib/chess.js');
const { chooseMove } = require('../public/bot.js');

test('bot always chooses a legal move in standard opening', () => {
  const chess = new Chess();
  const move = chooseMove(chess.fen(), { level: 'medium', customRules: false });
  assert.ok(move);
  const res = chess.move(move);
  assert.ok(res);
});

test('bot immediately captures enemy queen with king to win in custom rules', () => {
  const chess = new Chess('4k3/8/8/8/8/8/3Qk3/3R3K b - - 0 1', { customRules: true });
  const move = chooseMove(chess.fen(), { level: 'easy', customRules: true });
  assert.deepEqual({ from: move.from, to: move.to }, { from: 'e2', to: 'd2' });
  chess.move(move);
  assert.deepEqual(chess.status(), { over: true, reason: 'queen-captured', winner: 'b' });
});

test('bot obeys forced queen-captures-pawn rule', () => {
  const chess = new Chess('4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1', { customRules: true });
  const move = chooseMove(chess.fen(), { level: 'hard', customRules: true });
  assert.equal(move.from, 'd1');
  assert.equal(move.to, 'd5');
  assert.ok(chess.move(move));
});

test('bot returns null on checkmate position', () => {
  const chess = new Chess('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(chooseMove(chess.fen(), { level: 'medium', customRules: false }), null);
});
