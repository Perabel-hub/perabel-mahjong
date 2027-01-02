import assert from 'node:assert/strict';
import test from 'node:test';
import { mahjong } from '../dist/mahjong/mahjong.js';
import { showTime, showWait } from '../dist/mahjong/show.js';
import { table } from './table.mjs';

const win = (count, score = {}) => ({ score: { yaku: Array.from({ length: count }, (_, i) => ({ name: `y${i}`, han: 1 })), han: count, fu: 30, yakuman: 0, base: 1000, ...score } });
const time = (...wins) => showTime({ wins, tenpai: [] });
test('the wait follows what there is to see', () => {
  // The same numbers are checked in the frontend, so that both keep telling the same time.
  assert.equal(time(win(2)), 13500);
  assert.equal(time(win(5, { base: 2000 })), 18050);
  assert.equal(time(win(1, { han: 13, yakuman: 1, base: 8000 })), 22300);
  assert.equal(time(win(3, { han: 39, yakuman: 3, base: 24000 })), 31000);
  assert.equal(showTime({ wins: [], tenpai: [{}, {}] }), 9700);
  assert.ok(showWait({ wins: Array(3).fill(win(4, { han: 52, yakuman: 4 })), tenpai: [] }) <= 100);
});
test('the next hand waits for everybody, but not for ever', () => {
  const t = table(mahjong, { seed: 3 }).start();
  while (t.state.stage !== 'roundEnd' && t.state.phase === 'playing') {
    const seat = t.state.players.indexOf(t.state.turnIds[0]);
    if (seat < 0) { t.settle(); continue; }
    t.send(seat, mahjong.auto({ hands: t.hands, stage: t.state.stage, view: t.view }, seat));
  }
  const { wait } = t.view.result, ends = t.state.endsAt;
  assert.equal(wait, showWait(t.view.result));
  for (const seat of [0, 1, 2]) t.send(seat, { type: 'ready' });
  assert.equal(t.state.stage, 'roundEnd');
  // Whoever is early does not move the end for the others.
  assert.equal(t.state.endsAt, ends);
  t.send(3, { type: 'ready' });
  assert.notEqual(t.state.stage, 'roundEnd');
  assert.equal(t.view.result, null);
});
