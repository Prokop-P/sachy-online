'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server.js');

function waitForMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    function onMsg(ev) {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (predicate(data)) {
        clearTimeout(timer);
        ws.removeEventListener('message', onMsg);
        resolve(data);
      }
    }

    ws.addEventListener('message', onMsg);
  });
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
}

test('full online multiplayer flow: join, move, reject illegal, chat, draw, rematch, reconnect', async () => {
  const { server } = createApp();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  let ws1, ws2, wsSpec, ws1Reconnect;
  try {
    // 1. Create room as White
    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Jakub', color: 'w', timeControl: '5+3' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.color, 'w');
    assert.ok(created.roomCode);
    assert.ok(created.token);

    // 2. Connect player 1 (White)
    ws1 = await openWs(wsUrl);
    const seat1P = waitForMessage(ws1, (m) => m.type === 'seat');
    ws1.send(JSON.stringify({
      type: 'join',
      roomCode: created.roomCode,
      token: created.token,
      name: 'Jakub',
    }));
    const seat1 = await seat1P;
    assert.equal(seat1.role, 'player');
    assert.equal(seat1.color, 'w');

    // 3. Connect player 2 (Black) without token
    ws2 = await openWs(wsUrl);
    const playing1P = waitForMessage(ws1, (m) => m.type === 'state' && m.status === 'playing');
    const seat2P = waitForMessage(ws2, (m) => m.type === 'seat');
    ws2.send(JSON.stringify({
      type: 'join',
      roomCode: created.roomCode,
      name: 'Petr',
    }));
    const [seat2, playingState] = await Promise.all([seat2P, playing1P]);
    assert.equal(seat2.role, 'player');
    assert.equal(seat2.color, 'b');
    assert.equal(playingState.players.w.name, 'Jakub');
    assert.equal(playingState.players.b.name, 'Petr');

    // 4. Connect a 3rd client as spectator
    wsSpec = await openWs(wsUrl);
    const specSeatP = waitForMessage(wsSpec, (m) => m.type === 'seat');
    wsSpec.send(JSON.stringify({ type: 'join', roomCode: created.roomCode }));
    const specSeat = await specSeatP;
    assert.equal(specSeat.role, 'spectator');

    // 5. Spectator cannot move
    const specErrP = waitForMessage(wsSpec, (m) => m.type === 'error');
    wsSpec.send(JSON.stringify({ type: 'move', from: 'e2', to: 'e4' }));
    await specErrP;

    // 6. Black cannot move on White's turn
    const turnErrP = waitForMessage(ws2, (m) => m.type === 'error');
    ws2.send(JSON.stringify({ type: 'move', from: 'e7', to: 'e5' }));
    await turnErrP;

    // 7. White plays e2-e4
    const afterE4P = waitForMessage(ws2, (m) => m.type === 'state' && m.lastMoveSan === 'e4');
    ws1.send(JSON.stringify({ type: 'move', from: 'e2', to: 'e4' }));
    const afterE4 = await afterE4P;
    assert.equal(afterE4.turn, 'b');

    // 8. Black replies e7-e5
    const afterE5P = waitForMessage(ws1, (m) => m.type === 'state' && m.lastMoveSan === 'e5');
    ws2.send(JSON.stringify({ type: 'move', from: 'e7', to: 'e5' }));
    const afterE5 = await afterE5P;
    assert.equal(afterE5.turn, 'w');
    assert.equal(afterE5.history.length, 2);

    // 9. Chat works
    const chatP = waitForMessage(ws2, (m) => m.type === 'chat' && m.message.text === 'Ahoj Petře!');
    ws1.send(JSON.stringify({ type: 'chat', text: 'Ahoj Petře!' }));
    const chatMsg = await chatP;
    assert.equal(chatMsg.message.name, 'Jakub');

    // 10. Player 1 disconnects and reconnects using token
    ws1.close();
    ws1Reconnect = await openWs(wsUrl);
    const reconSeatP = waitForMessage(ws1Reconnect, (m) => m.type === 'seat');
    const reconStateP = waitForMessage(ws1Reconnect, (m) => m.type === 'state');
    ws1Reconnect.send(JSON.stringify({
      type: 'join',
      roomCode: created.roomCode,
      token: created.token,
    }));
    const [reconSeat, reconState] = await Promise.all([reconSeatP, reconStateP]);
    assert.equal(reconSeat.role, 'player');
    assert.equal(reconSeat.color, 'w');
    assert.equal(reconState.history.length, 2);

    // 11. Draw offer + accept
    const offerP = waitForMessage(ws2, (m) => m.type === 'state' && m.drawOffer === 'w');
    ws1Reconnect.send(JSON.stringify({ type: 'draw_offer' }));
    await offerP;

    const endedP = waitForMessage(ws1Reconnect, (m) => m.type === 'state' && m.status === 'ended');
    ws2.send(JSON.stringify({ type: 'draw_respond', accept: true }));
    const ended = await endedP;
    assert.deepEqual(ended.result, { winner: null, reason: 'agreement' });

    // 12. Rematch swaps colors!
    const rematchOfferP = waitForMessage(ws1Reconnect, (m) => m.type === 'state' && m.rematchOffer === 'b');
    ws2.send(JSON.stringify({ type: 'rematch_offer' }));
    await rematchOfferP;

    const newSeat1P = waitForMessage(ws1Reconnect, (m) => m.type === 'seat' && m.color === 'b');
    const newSeat2P = waitForMessage(ws2, (m) => m.type === 'seat' && m.color === 'w');
    const rematchStateP = waitForMessage(ws1Reconnect, (m) => m.type === 'state' && m.event === 'rematch_start');
    ws1Reconnect.send(JSON.stringify({ type: 'rematch_respond', accept: true }));
    const [newSeat1, newSeat2, rematchState] = await Promise.all([newSeat1P, newSeat2P, rematchStateP]);
    assert.equal(newSeat1.color, 'b');
    assert.equal(newSeat2.color, 'w');
    assert.equal(rematchState.gameNumber, 2);
    assert.equal(rematchState.history.length, 0);
  } finally {
    for (const s of [ws1, ws2, wsSpec, ws1Reconnect]) {
      if (s && s.readyState <= 1) s.close();
    }
    await new Promise((resolve) => server.close(resolve));
  }
});
