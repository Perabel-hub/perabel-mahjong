import { createTableExecutor, type OptionValues, type Table, type TableAction, type TableGame } from '@perabel-hub/game-core';
import { countKinds, doraOf, isEdge, isHonor, kindOf, scoreWin, waits, type Group, type WinScore } from './hand.js';
import { showWait } from './show.js';

export const options = {
  length: { values: ['east', 'south'], default: 'east' },
  start: { values: [25000, 30000, 35000], default: 25000 },
  reds: { values: [true, false], default: true },
  openTanyao: { values: [true, false], default: true },
  bust: { values: [true, false], default: true },
} as const;

export interface Meld { type: 'chi' | 'pon' | 'kan' | 'ankan' | 'kakan'; tiles: number[]; from: number; called?: number }
export interface Discard { tile: number; drawn: boolean; riichi?: boolean; called?: boolean }
export interface SeatView { discards: Discard[]; melds: Meld[]; riichi: boolean; count: number }
export interface Win {
  seat: number; from: number; tile: number; tiles: number[]; melds: Meld[]; score: WinScore; points: number;
}
export interface RoundResult {
  type: 'win' | 'draw' | 'nine'; wins: Win[]; gains: number[]; ura: number[];
  /** Hands shown after an exhausted wall. */
  tenpai: { seat: number; tiles: number[]; waits: number[] }[];
  /** Seconds from the end of this hand until the next one is dealt by itself. Missing once the game is over. */
  wait?: number;
}
export interface MahjongView {
  /** 0 is the east round. */
  wind: number;
  dealer: number;
  honba: number;
  sticks: number;
  left: number;
  indicators: number[];
  seats: SeatView[];
  turn: number;
  last: { seat: number; tile: number } | null;
  result: RoundResult | null;
}
export interface MahjongHand {
  tiles: number[];
  drawn: number | null;
  waits: number[];
  furiten: boolean;
  can: {
    tsumo?: boolean; ron?: boolean; nine?: boolean;
    discard?: number[]; riichi?: number[];
    /** One tile of each concealed set of four, or the tile to add to a pon. */
    kan?: number[]; pon?: number[][]; openKan?: boolean; chi?: number[][];
  };
}
interface Secret {
  wall: number[]; dead: number[]; kans: number;
  /** Per seat: 0 none, 1 riichi, 2 riichi on the first discard. */
  riichi: number[]; ippatsu: boolean[]; missed: boolean[]; turns: number[];
  rinshan: boolean; interrupted: boolean; robbing: boolean;
  declaring: number | null;
  answers: { call: string; tiles?: number[] }[];
}
type T = Table<MahjongView, MahjongHand, Secret, OptionValues<typeof options>>;
const sorted = (tiles: number[]) => [...tiles].sort((a, b) => a - b);
const windOf = (t: T, seat: number) => (seat - t.view.dealer + 4) % 4;
const closed = (t: T, seat: number) => t.view.seats[seat].melds.every(m => m.type === 'ankan');
const groups = (melds: Meld[]): Group[] => melds.map(m => ({
  type: m.type === 'chi' ? 'run' : m.type === 'pon' ? 'triple' : 'quad',
  kind: Math.min(...m.tiles.map(kindOf)), open: m.type !== 'ankan',
}));

function deal(t: T) {
  const v = t.view, pack = t.shuffle(Array.from({ length: 136 }, (_, i) => i));
  t.state.secret = {
    dead: pack.slice(0, 14), wall: pack.slice(14 + 52), kans: 0, riichi: [0, 0, 0, 0], ippatsu: [false, false, false, false],
    missed: [false, false, false, false], turns: [0, 0, 0, 0], rinshan: false, interrupted: false, robbing: false, declaring: null, answers: [],
  };
  t.state.hands = t.seats.map(i => ({ tiles: sorted(pack.slice(14 + i * 13, 27 + i * 13)), drawn: null, waits: [], furiten: false, can: {} }));
  Object.assign(v, {
    left: t.secret.wall.length, indicators: [t.secret.dead[4]], last: null, result: null,
    seats: t.seats.map((): SeatView => ({ discards: [], melds: [], riichi: false, count: 13 })),
  });
  // A hand can be ready from the start.
  t.seats.forEach(seat => refresh(t, seat));
  t.event('deal', { wind: v.wind, dealer: v.dealer, honba: v.honba });
  draw(t, v.dealer);
}

const melded = (t: T, seat: number) => t.view.seats[seat].melds.flatMap(m => m.tiles);

function refresh(t: T, seat: number) {
  const hand = t.hands[seat];
  hand.waits = waits(hand.tiles, melded(t, seat));
  hand.furiten = t.secret.missed[seat] || t.view.seats[seat].discards.some(d => hand.waits.includes(kindOf(d.tile)));
}

function evaluate(t: T, seat: number, tile: number, tsumo: boolean) {
  const { secret, view: v } = t, { melds } = v.seats[seat];
  return scoreWin({
    tiles: [...t.hands[seat].tiles, tile], melds: groups(melds), meldTiles: melds.flatMap(m => m.tiles), win: tile, tsumo,
    seatWind: windOf(t, seat), roundWind: v.wind, riichi: secret.riichi[seat] as 0 | 1 | 2, ippatsu: secret.ippatsu[seat],
    rinshan: tsumo && secret.rinshan, chankan: secret.robbing, lastTile: v.left === 0,
    blessed: tsumo && !secret.interrupted && secret.turns[seat] === 0,
    dora: v.indicators.map(doraOf), ura: v.indicators.map((_, i) => doraOf(secret.dead[5 + i * 2])),
    reds: !!t.options.reds, openTanyao: !!t.options.openTanyao,
  });
}

function draw(t: T, seat: number, replacement = false) {
  const { secret, view: v } = t, hand = t.hands[seat];
  if (!replacement && !secret.wall.length) return exhausted(t);
  hand.drawn = replacement ? secret.dead[secret.kans - 1] : secret.wall.shift()!;
  // The last live tile refills the dead wall after a kan.
  if (replacement) secret.wall.pop();
  secret.rinshan = replacement;
  if (!secret.riichi[seat]) secret.missed[seat] = false;
  v.left = secret.wall.length;
  v.last = null;
  v.seats[seat].count++;
  choose(t, seat);
}

/** Offers everything the seat may do with its own hand. */
function choose(t: T, seat: number, banned: number[] = []) {
  const { secret, view: v } = t, hand = t.hands[seat], { drawn } = hand;
  const all = drawn === null ? hand.tiles : [...hand.tiles, drawn], locked = secret.riichi[seat] > 0;
  v.turn = seat;
  t.hands.forEach(h => { h.can = {}; });
  const can: MahjongHand['can'] = hand.can = { discard: locked ? [drawn!] : all.filter(tile => !banned.includes(kindOf(tile))) };
  if (drawn !== null) {
    if (hand.waits.includes(kindOf(drawn)) && evaluate(t, seat, drawn, true)) can.tsumo = true;
    if (secret.turns[seat] === 0 && !secret.interrupted && new Set(all.map(kindOf).filter(isEdge)).size >= 9) can.nine = true;
    if (!locked && closed(t, seat) && t.scores[seat] >= 1000 && v.left >= 4) {
      const ready = all.filter((tile, i) => all.findIndex(o => kindOf(o) === kindOf(tile)) === i)
        .filter(tile => waits(all.filter(o => o !== tile), melded(t, seat)).length).map(kindOf);
      if (ready.length) can.riichi = all.filter(tile => ready.includes(kindOf(tile)));
    }
    if (v.left > 0 && secret.kans < 4) {
      const counts = countKinds(all);
      const kan = counts.flatMap((n, kind) => {
        if (n < 4) return [];
        if (!locked) return [kind * 4];
        // After riichi a kan may not change what the hand waits for.
        if (kindOf(drawn) !== kind) return [];
        const after = waits(hand.tiles.filter(tile => kindOf(tile) !== kind), [...melded(t, seat), ...all.filter(tile => kindOf(tile) === kind)]);
        return after.join() === hand.waits.join() ? [kind * 4] : [];
      });
      if (!locked) for (const m of v.seats[seat].melds) if (m.type === 'pon')
        kan.push(...all.filter(tile => kindOf(tile) === kindOf(m.tiles[0])));
      if (kan.length) can.kan = kan;
    }
  }
  // Nothing is left to decide after riichi unless the hand can win or form a kan.
  if (locked && !can.tsumo && !can.kan) t.pause('riichi', 700);
  else t.ask('turn', seat);
}

function interrupt(t: T) {
  t.secret.interrupted = true;
  t.secret.ippatsu = [false, false, false, false];
}

function discard(t: T, seat: number, tile: number, riichi = false) {
  const { secret, view: v } = t, hand = t.hands[seat], own = v.seats[seat];
  const drawn = hand.drawn === tile;
  if (!drawn) {
    hand.tiles = sorted([...hand.tiles.filter(o => o !== tile), ...(hand.drawn === null ? [] : [hand.drawn])]);
  }
  hand.drawn = null;
  hand.can = {};
  secret.rinshan = false;
  secret.ippatsu[seat] = false;
  if (riichi) {
    secret.riichi[seat] = secret.turns[seat] === 0 && !secret.interrupted ? 2 : 1;
    secret.declaring = seat;
    t.event('riichi', { seat });
  }
  secret.turns[seat]++;
  own.count = hand.tiles.length;
  own.discards.push({ tile, drawn, ...(riichi ? { riichi } : {}) });
  v.last = { seat, tile };
  refresh(t, seat);
  t.event('discard', { seat, tile });
  offer(t, seat, tile);
}

function offer(t: T, from: number, tile: number) {
  const { secret, view: v } = t, kind = kindOf(tile), asked: number[] = [];
  for (const seat of t.seats) {
    if (seat === from) continue;
    const hand = t.hands[seat], can: MahjongHand['can'] = {};
    if (hand.waits.includes(kind)) {
      if (!hand.furiten && evaluate(t, seat, tile, false)) can.ron = true;
      // Letting a winning tile go blocks wins on discards for a while.
      else { secret.missed[seat] = true; refresh(t, seat); }
    }
    if (!secret.robbing && !secret.riichi[seat] && v.left > 0) {
      const same = hand.tiles.filter(o => kindOf(o) === kind);
      const free = (used: number[], banned: number[]) => hand.tiles.some(o => !used.includes(o) && !banned.includes(kindOf(o)));
      if (same.length >= 2) {
        // Red and plain fives are different choices.
        const plain = same.slice(-2), pairs = same.length === 3 && !plain.includes(same[0]) ? [plain, [same[0], same[1]]] : [plain];
        const pon = pairs.filter(pair => free(pair, [kind]));
        if (pon.length) can.pon = pon;
      }
      if (same.length === 3 && secret.kans < 4) can.openKan = true;
      if (seat === (from + 1) % 4 && !isHonor(kind)) {
        const chi: number[][] = [];
        for (const start of [kind - 2, kind - 1, kind]) {
          if (start < 0 || start % 9 > 6 || Math.floor(start / 9) !== Math.floor(kind / 9) || start + 2 < kind) continue;
          const [a, b] = [start, start + 1, start + 2].filter(k => k !== kind).map(k => hand.tiles.filter(o => kindOf(o) === k));
          for (const x of [a[0], a.at(-1)]) for (const y of [b[0], b.at(-1)])
            if (x !== undefined && y !== undefined && !chi.some(c => c[0] === x && c[1] === y) && free([x, y], swaps(kind, start))) chi.push([x, y]);
        }
        if (chi.length) can.chi = chi;
      }
    }
    hand.can = can;
    if (Object.keys(can).length) asked.push(seat);
  }
  secret.answers = t.seats.map(() => ({ call: 'none' }));
  if (!asked.length) return settle(t);
  t.ask('call', asked, t.state.turnSeconds && Math.min(20, t.state.turnSeconds), true);
}
/** Kinds that may not be thrown right after a chi: the same tile or the other end of the run. */
function swaps(kind: number, start: number) {
  const other = kind === start ? start + 3 : kind === start + 2 ? start - 1 : -1;
  return other >= 0 && Math.floor(other / 9) === Math.floor(kind / 9) ? [kind, other] : [kind];
}

/** Nobody won on the discard, so a declared riichi stands and is paid for. */
function payRiichi(t: T) {
  const seat = t.secret.declaring;
  if (seat === null) return;
  t.secret.declaring = null;
  t.secret.ippatsu[seat] = true;
  t.view.seats[seat].riichi = true;
  t.scores[seat] -= 1000;
  t.view.sticks++;
}

function settle(t: T) {
  const { secret, view: v } = t, { seat: from, tile } = v.last!;
  const order = [1, 2, 3].map(i => (from + i) % 4);
  t.hands.forEach((hand, seat) => {
    if (hand.can.ron && secret.answers[seat].call !== 'ron') {
      secret.missed[seat] = true;
      refresh(t, seat);
    }
    hand.can = {};
  });
  const ron = order.filter(seat => secret.answers[seat].call === 'ron');
  if (ron.length) return won(t, ron, from, tile);
  payRiichi(t);
  if (secret.robbing) {
    secret.robbing = false;
    interrupt(t);
    return replace(t, from);
  }
  const caller = order.find(seat => ['pon', 'kan'].includes(secret.answers[seat].call)) ?? order.find(seat => secret.answers[seat].call === 'chi');
  if (caller === undefined) return draw(t, (from + 1) % 4);
  const { call, tiles } = secret.answers[caller], hand = t.hands[caller], own = v.seats[caller], kind = kindOf(tile);
  const used = call === 'kan' ? hand.tiles.filter(o => kindOf(o) === kind) : tiles!;
  hand.tiles = hand.tiles.filter(o => !used.includes(o));
  own.count = hand.tiles.length;
  own.melds.push({ type: call as Meld['type'], tiles: sorted([...used, tile]), from, called: tile });
  v.seats[from].discards.at(-1)!.called = true;
  v.last = null;
  interrupt(t);
  t.event(call, { seat: caller, from });
  if (call === 'kan') return replace(t, caller);
  refresh(t, caller);
  choose(t, caller, call === 'chi' ? swaps(kind, Math.min(kind, ...used.map(kindOf))) : [kind]);
}

function replace(t: T, seat: number) {
  t.secret.kans++;
  t.view.indicators.push(t.secret.dead[4 + t.secret.kans * 2]);
  refresh(t, seat);
  draw(t, seat, true);
}

function kan(t: T, seat: number, tile: number) {
  const hand = t.hands[seat], own = t.view.seats[seat], kind = kindOf(tile);
  const all = [...hand.tiles, hand.drawn!], four = all.filter(o => kindOf(o) === kind);
  const pon = own.melds.find(m => m.type === 'pon' && kindOf(m.tiles[0]) === kind);
  const used = four.length === 4 ? four : [tile];
  hand.tiles = sorted(all.filter(o => !used.includes(o)));
  hand.drawn = null;
  hand.can = {};
  own.count = hand.tiles.length;
  if (four.length === 4) {
    own.melds.push({ type: 'ankan', tiles: four, from: seat });
    t.event('kan', { seat, from: seat });
    interrupt(t);
    return replace(t, seat);
  }
  Object.assign(pon!, { type: 'kakan', tiles: sorted([...pon!.tiles, tile]) });
  t.event('kan', { seat, from: seat });
  // The added tile can still be robbed.
  t.view.last = { seat, tile };
  t.secret.robbing = true;
  offer(t, seat, tile);
}

const hundred = (n: number) => Math.ceil(n / 100) * 100;
function won(t: T, winners: number[], from: number, tile: number) {
  const { secret, view: v } = t, gains = [0, 0, 0, 0];
  const wins = winners.map((seat, i): Win => {
    const tsumo = seat === from, score = evaluate(t, seat, tile, tsumo)!, dealer = seat === v.dealer;
    // Only the first winner after the discarder collects the counters and sticks.
    const honba = i === 0 ? v.honba : 0;
    let points = 0;
    for (const payer of tsumo ? t.seats.filter(p => p !== seat) : [from]) {
      const share = tsumo ? dealer || payer === v.dealer ? 2 : 1 : dealer ? 6 : 4;
      const paid = hundred(score.base * share) + honba * (tsumo ? 100 : 300);
      gains[payer] -= paid;
      points += paid;
    }
    gains[seat] += points + (i === 0 ? v.sticks * 1000 : 0);
    return { seat, from, tile, tiles: t.hands[seat].tiles, melds: v.seats[seat].melds, score, points };
  });
  v.sticks = 0;
  const ura = winners.some(seat => secret.riichi[seat]) ? v.indicators.map((_, i) => secret.dead[5 + i * 2]) : [];
  t.event('win', { seat: winners[0], from, winners });
  finishRound(t, { type: 'win', wins, gains, ura, tenpai: [] }, winners.includes(v.dealer), !winners.includes(v.dealer));
}

function exhausted(t: T) {
  const v = t.view, gains = [0, 0, 0, 0];
  const ready = t.seats.filter(seat => t.hands[seat].waits.length);
  // Only terminals and honours thrown and never called pays like a mangan.
  const river = t.seats.filter(seat => v.seats[seat].discards.every(d => isEdge(kindOf(d.tile)) && !d.called));
  if (river.length) for (const seat of river) for (const payer of t.seats) {
    if (payer === seat) continue;
    const paid = seat === v.dealer || payer === v.dealer ? 4000 : 2000;
    gains[payer] -= paid;
    gains[seat] += paid;
  } else if (ready.length && ready.length < 4)
    t.seats.forEach(seat => { gains[seat] = ready.includes(seat) ? 3000 / ready.length : -3000 / (4 - ready.length); });
  t.event('exhausted', { ready });
  finishRound(t, {
    type: 'draw', wins: [], gains, ura: [], tenpai: ready.map(seat => ({ seat, tiles: t.hands[seat].tiles, waits: t.hands[seat].waits })),
  }, ready.includes(v.dealer), false);
}

function finishRound(t: T, result: RoundResult, stays: boolean, resets: boolean) {
  const v = t.view;
  t.hands.forEach(hand => { hand.can = {}; });
  result.gains.forEach((gain, i) => { t.scores[i] += gain; });
  v.result = result;
  const last = v.wind === (t.options.length === 'east' ? 0 : 1) && v.dealer === 3;
  const leading = t.seats.every(i => i === v.dealer || t.scores[i] < t.scores[v.dealer]);
  // The last dealer stops while ahead; otherwise winning or being ready keeps the deal.
  if ((t.options.bust && t.scores.some(score => score < 0)) || (last && (!stays || (result.type !== 'nine' && leading)))) {
    const best = Math.max(...t.scores), top = t.scores.indexOf(best);
    t.scores[top] += v.sticks * 1000;
    v.sticks = 0;
    t.finish([top], '모든 국을 마쳤어요.');
    return;
  }
  v.honba = resets ? 0 : v.honba + 1;
  t.secret.declaring = null;
  // A great hand is shown for longer than a small one. The next hand comes as soon as every player has asked for it.
  result.wait = showWait(result);
  t.ask('roundEnd', t.seats, result.wait);
  // Applied when the next round is dealt, so that the finished table keeps its dealer.
  t.secret.turns = [stays ? 0 : 1, 0, 0, 0];
}

function act(t: T, seat: number, action: TableAction) {
  const hand = t.hands[seat], { can } = hand, { secret, view: v } = t;
  if (t.stage === 'roundEnd' && action.type === 'ready') {
    if (!t.answered(seat)) return;
    if (secret.turns[0]) {
      v.dealer = (v.dealer + 1) % 4;
      if (v.dealer === 0) v.wind++;
    }
    return deal(t);
  }
  if (t.stage === 'call' && action.type === 'call') {
    const { call, tiles } = action as { call?: string; tiles?: number[] };
    const options = call === 'pon' ? can.pon : call === 'chi' ? can.chi : undefined;
    const picked = options?.find(option => Array.isArray(tiles) && option.join() === tiles.join());
    if (!(call === 'none' || (call === 'ron' && can.ron) || (call === 'kan' && can.openKan) || picked))
      throw new Error('지금은 부를 수 없어요.');
    secret.answers[seat] = { call: call!, ...(picked ? { tiles: picked } : {}) };
    if (t.answered(seat)) settle(t);
    return;
  }
  if (t.stage !== 'turn') throw new Error('지금은 할 수 없는 동작이에요.');
  const tile = action.tile as number;
  if (action.type === 'discard' && can.discard?.includes(tile)) return discard(t, seat, tile);
  if (action.type === 'riichi' && can.riichi?.includes(tile)) return discard(t, seat, tile, true);
  if (action.type === 'tsumo' && can.tsumo) return won(t, [seat], seat, hand.drawn!);
  if (action.type === 'kan' && can.kan?.includes(tile)) return kan(t, seat, tile);
  if (action.type === 'nine' && can.nine) {
    t.event('nine', { seat });
    return finishRound(t, {
      type: 'nine', wins: [], gains: [0, 0, 0, 0], ura: [], tenpai: [{ seat, tiles: sorted([...hand.tiles, hand.drawn!]), waits: [] }],
    }, true, false);
  }
  throw new Error('지금은 할 수 없는 동작이에요.');
}

export const mahjong: TableGame<MahjongView, MahjongHand, Secret, typeof options> = {
  gameType: 'mahjong',
  counts: [4],
  options,
  setup(t) {
    t.state.scores = t.seats.map(() => Number(t.options.start));
    t.state.view = { wind: 0, dealer: 0, honba: 0, sticks: 0, left: 0, indicators: [], seats: [], turn: 0, last: null, result: null };
    deal(t);
  },
  act,
  resume(t) {
    const { turn } = t.view;
    discard(t, turn, t.hands[turn].drawn!);
  },
  auto(t, seat) {
    const { can, drawn } = t.hands[seat];
    if (t.stage === 'roundEnd') return { type: 'ready' };
    if (t.stage === 'call') return { type: 'call', call: can.ron ? 'ron' : 'none' };
    if (can.tsumo) return { type: 'tsumo' };
    return { type: 'discard', tile: drawn !== null && can.discard!.includes(drawn) ? drawn : can.discard!.at(-1)! };
  },
};
export const execute = createTableExecutor(mahjong);
