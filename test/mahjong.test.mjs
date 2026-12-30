import assert from 'node:assert/strict';
import test from 'node:test';
import { createTableExecutor } from '@perabel-hub/game-core';
import { mahjong } from '../dist/mahjong/mahjong.js';
import { basePoints, doraOf, scoreWin, waits } from '../dist/mahjong/hand.js';
import { contract, playOut, room, table } from './table.mjs';

const pick = (t, list) => list[t.random(list.length)];
const choose = (t, seat) => {
  const { can } = t.hands[seat];
  if (t.state.stage === 'call') {
    if (can.ron) return { type: 'call', call: 'ron' };
    if (can.pon && t.random(3) === 0) return { type: 'call', call: 'pon', tiles: pick(t, can.pon) };
    if (can.chi && t.random(6) === 0) return { type: 'call', call: 'chi', tiles: pick(t, can.chi) };
    if (can.openKan && t.random(2)) return { type: 'call', call: 'kan' };
  }
  if (t.state.stage !== 'turn' || can.tsumo) return undefined;
  if (can.kan) return { type: 'kan', tile: pick(t, can.kan) };
  if (can.riichi) return { type: 'riichi', tile: pick(t, can.riichi) };
  if (can.nine) return { type: 'nine' };
  // Throw lonely tiles first so that hands get somewhere.
  const all = [...t.hands[seat].tiles, t.hands[seat].drawn].filter(tile => tile !== null).map(tile => tile >> 2);
  const use = tile => { const k = tile >> 2; return all.filter(o => o === k).length * 3 + (k < 27 ? all.filter(o => o < 27 && Math.floor(o / 9) === Math.floor(k / 9) && [1, 2].includes(Math.abs(o - k))).length : 0); };
  return { type: 'discard', tile: can.discard.reduce((a, b) => use(b) < use(a) ? b : a) };
};
contract(test, mahjong, choose);

/** Reads hands such as "123m456p99s11z"; z is winds 1-4 and dragons 5-7. */
function tiles(text) {
  const used = new Map(), out = [];
  for (const [, digits, suit] of text.matchAll(/(\d+)([mpsz])/g)) for (const d of digits) {
    const kind = 'mpsz'.indexOf(suit) * 9 + Number(d) - 1, n = used.get(kind) ?? 0;
    used.set(kind, n + 1);
    // Start from the second copy, so that fives are not red by accident.
    out.push(kind * 4 + (n + 1) % 4);
  }
  return out;
}
function win(text, last, extra = {}) {
  const hand = tiles(text), kind = tiles(last)[0] >> 2;
  return scoreWin({ tiles: hand, melds: [], meldTiles: [], win: hand.find(t => t >> 2 === kind), tsumo: false, seatWind: 1, roundWind: 0,
    riichi: 0, ippatsu: false, rinshan: false, chankan: false, lastTile: false, blessed: false, dora: [], ura: [], reds: true, openTanyao: true, ...extra });
}
const names = result => result?.yaku.map(y => y.name).sort();
const meld = (type, kindText, open = true) => ({ type, kind: tiles(kindText)[0] >> 2, open });

test('finds waits', () => {
  const wait = text => waits(tiles(text));
  assert.deepEqual(wait('123m456p789s1122z'), [27, 28]);
  assert.deepEqual(wait('23m456p789s11122z'), [0, 3]);
  assert.deepEqual(wait('1112345678999m'), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(wait('19m19p19s1234567z').length, 13);
  assert.deepEqual(wait('1122m3344p5566s7z'), [33]);
  assert.deepEqual(wait('1123m456p789s112z'), []);
});
test('scores common hands with the right yaku and fu', () => {
  let r = win('234m567m234p678s55p', '4p');
  assert.deepEqual([names(r), r.han, r.fu], [['pinfu', 'tanyao'], 2, 30]);
  r = win('234m567m234p678s55p', '4p', { tsumo: true });
  assert.deepEqual([names(r), r.fu], [['pinfu', 'tanyao', 'tsumo'], 20]);
  r = win('223344m567p678s55s', '2m', { riichi: 1 });
  assert.ok(names(r).includes('iipeikou'));
  assert.deepEqual(names(win('223344m556677p88s', '8s')), ['ryanpeikou', 'tanyao']);
  r = win('1122m3344p5566s77z', '7z');
  assert.deepEqual([names(r), r.fu], [['chiitoitsu'], 25]);
  assert.deepEqual(names(win('123456789m234p55s', '4p')), ['ittsu', 'pinfu']);
  assert.deepEqual(names(win('234m234p234s678s55m', '8s')), ['pinfu', 'sanshoku', 'tanyao']);
  assert.deepEqual(names(win('123m789m123p99s777z', '3p')), ['chanta', 'chun']);
  assert.deepEqual(names(win('123m789m123p789p99s', '1m')), ['junchan', 'pinfu']);
  assert.deepEqual(names(win('123456m22m777m111z', '2m')), ['honitsu', 'roundWind']);
  assert.deepEqual(names(win('12233445678999m', '3m')).includes('chinitsu'), true);
  assert.equal(win('123m456p789s22z345p', '5p'), null);
});
test('counts a triple finished by a discard as open', () => {
  assert.deepEqual(names(win('222m444p666s888s55m', '8s')), ['sanankou', 'tanyao', 'toitoi']);
  assert.deepEqual(names(win('222m444p666s888s55m', '8s', { tsumo: true })), ['suuankou']);
  assert.deepEqual(names(win('222m444p666s888s55m', '5m')), ['suuankou']);
});
test('open hands lose value and need a yaku', () => {
  const open = { melds: [meld('run', '2m')], meldTiles: tiles('234m') };
  let r = win('567p234s678s55p', '4s', open);
  assert.deepEqual([names(r), r.han, r.fu], [['tanyao'], 1, 30]);
  assert.equal(win('567p234s678s55p', '4s', { ...open, openTanyao: false }), null);
  r = win('123456m22m77m1m', '7m', {});
  assert.equal(r, null);
});
test('recognises limit hands', () => {
  assert.deepEqual(names(win('19m19p19s12345677z', '7z')), ['kokushi']);
  assert.deepEqual(names(win('555666777z123m99p', '3m')), ['daisangen']);
  assert.deepEqual(names(win('111222333z44z123m', '3m')), ['shousuushii']);
  assert.deepEqual(names(win('222333444666s66z666z'.replace('66z666z', '66z'), '6z')), ['ryuuiisou', 'suuankou']);
  assert.deepEqual(names(win('11123456789995m', '5m')), ['chuuren']);
  assert.deepEqual(names(win('111999m111999p11s', '1s', { tsumo: true })), ['chinroutou', 'suuankou']);
  assert.deepEqual(names(win('234m567m234p678s55p', '4p', { tsumo: true, blessed: true })), ['chiihou']);
});
test('adds dora, red fives and limits', () => {
  const hand = win('234m567m234p678s55p', '4p', { riichi: 1, dora: [1, 13], ura: [2] });
  assert.equal(hand.han, 1 + 2 + 3 + 1);
  assert.equal(basePoints(3, 30, 0), 960);
  assert.equal(basePoints(4, 40, 0), 2000);
  assert.equal(basePoints(5, 30, 0), 2000);
  assert.equal(basePoints(6, 30, 0), 3000);
  assert.equal(basePoints(8, 30, 0), 4000);
  assert.equal(basePoints(11, 30, 0), 6000);
  assert.equal(basePoints(13, 30, 0), 8000);
  assert.deepEqual([doraOf(32), doraOf(120), doraOf(132), doraOf(0)], [0, 27, 31, 1]);
});
test('tiles and points are conserved through whole games', () => {
  const seen = { win: 0, draw: 0, nine: 0 };
  for (let seed = 40; seed < 52; seed++) {
    const t = playOut(table(mahjong, { seed, options: { length: seed % 2 ? 'south' : 'east', bust: seed % 3 > 0 } }), choose, t => {
      const { wall, dead, kans } = t.state.secret;
      const visible = t.view.seats.flatMap(s => [...s.discards.filter(d => !d.called).map(d => d.tile), ...s.melds.flatMap(m => m.tiles)]);
      const held = t.hands.flatMap(h => [...h.tiles, ...(h.drawn === null ? [] : [h.drawn])]);
      // Replacement tiles leave the dead wall while live tiles take their place.
      const all = [...wall, ...dead.slice(kans), ...visible, ...held];
      if (t.view.last === null || !t.state.secret.robbing) assert.ok(new Set(all).size === all.length && all.length === 136 - kans, `${all.length} ${kans}`);
      assert.equal(t.state.scores.reduce((a, b) => a + b) + t.view.sticks * 1000, 100000);
      if (t.state.stage === 'roundEnd' && t.state.turnIds.length === 4) seen[t.view.result.type]++;
    });
    assert.equal(t.state.scores.reduce((a, b) => a + b), 100000);
  }
  assert.ok(seen.win > 10 && seen.draw > 3, JSON.stringify(seen));
});
const setup = (hand, drawn, edit = () => {}) => table(mahjong, { seed: 1 }).start().edit(s => {
  s.hands[0].tiles = tiles(hand); s.hands[0].waits = waits(tiles(hand)); s.hands[0].drawn = tiles(drawn)[0]; edit(s);
});
test('a kind held in an own kan is no wait', () => {
  assert.deepEqual(waits(tiles('23m456p789s22z'), tiles('1111m')), [3]);
  // Only 3m would finish the hand, and all four are in the kan.
  const t = setup('33312m456p789s22z', '7z', s => {
    s.hands[0].drawn = 8 + [0, 1, 2, 3].find(i => !s.hands[0].tiles.includes(8 + i));
    s.hands[0].can = { discard: [], kan: [8] };
    // The tile that replaces the kan helps nobody.
    s.secret.dead[0] = tiles('7z')[0];
  });
  t.send(0, { type: 'kan', tile: 8 }).settle();
  assert.equal(t.view.seats[0].melds[0].type, 'ankan');
  assert.deepEqual(t.hands[0].waits, []);
  assert.equal(t.hands[0].can.riichi, undefined);
});
test('a missed win blocks later wins on discards', () => {
  const t = setup('123m456p789s1234z', '9m', s => {
    s.hands[2] = { tiles: tiles('234567m22p34678s'), waits: waits(tiles('234567m22p34678s')), drawn: null, furiten: false, can: {} };
    s.hands[1].tiles = tiles('159m159p159s1234z'); s.hands[3].tiles = tiles('159m159p159s1234z');
    s.hands[1].waits = s.hands[3].waits = [];
    const five = tiles('5s')[0] + 1; s.hands[0].drawn = five; s.hands[0].can = { discard: [five] };
  });
  t.send(0, { type: 'discard', tile: t.hands[0].drawn });
  assert.ok(t.hands[2].can.ron && t.state.turnHidden);
  t.send(2, { type: 'call', call: 'none' });
  assert.ok(t.state.secret.missed[2] && t.hands[2].furiten);
});

/** Deals exactly these hands, by answering the shuffle with the swaps that lead there. */
function dealt(hands, draws) {
  const known = [...hands.flat(), ...draws], rest = Array.from({ length: 136 }, (_, i) => i).filter(tile => !known.includes(tile));
  const wanted = [...rest.splice(0, 14), ...hands.flatMap(hand => [...hand, ...rest.splice(0, 13 - hand.length)]), ...draws, ...rest];
  const pack = Array.from({ length: 136 }, (_, i) => i);
  const random = max => {
    const j = pack.indexOf(wanted[max - 1]);
    [pack[max - 1], pack[j]] = [pack[j], pack[max - 1]];
    return j;
  };
  return createTableExecutor(mahjong, { random, clock: () => 1000 })({ version: 1, gameType: 'mahjong', operation: 'start', actor: 'p0', room: room(mahjong) }).tableGame;
}
test('a hand that is ready when dealt can win at once', () => {
  const win = tiles('1p')[0];
  const hand = tiles('234m567m678s55p23p'), first = dealt([hand, [], [], []], [win]);
  assert.deepEqual(first.hands[0].waits, waits(hand));
  assert.equal(first.hands[0].drawn, win);
  assert.equal(first.hands[0].can.tsumo, true);
});
