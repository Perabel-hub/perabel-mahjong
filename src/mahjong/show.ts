import type { RoundResult } from './mahjong.js';

/**
 * How long the end of a hand is shown, in milliseconds. The screen tells the same story with the same times
 * (`frontend/features/perabel/games/mahjong/timeline.ts`), and fits itself into whatever this answers.
 */
const CALL = 2200, DRAWN = 2000, TENPAI = 1600, HAND = 2000, YAKU = 1250, GREAT_ROW = 600, GAINS = 4500;
/** The picture of one great hand, and of two, three or more that were made at once. */
const GREAT = [10_000, 15_000, 17_500, 20_000];
/** Time to read the points, and the longest that anybody is waited for. */
const READING = 12_000, LONGEST = 100_000;

function points({ han, base, yakuman }: { han: number; base: number; yakuman: number }) {
  if (yakuman || han >= 13) return 3000;
  if (han >= 11) return 5700;
  if (han >= 8) return 4600;
  if (han >= 6) return 3800;
  return base >= 2000 ? 3100 : 2300;
}
/** How long it takes to see everything about the end of this hand. */
export function showTime(result: Pick<RoundResult, 'wins' | 'tenpai'>) {
  const wins = result.wins.reduce((sum, { score }) => {
    const great = score.yakuman ? score.yaku.length : score.han >= 13 ? 1 : 0;
    return sum + CALL + (great ? GREAT[Math.min(great, GREAT.length) - 1] : 0) + HAND + score.yaku.length * (great ? GREAT_ROW : YAKU) + points(score);
  }, 0);
  return (result.wins.length ? wins : DRAWN + result.tenpai.length * TENPAI) + GAINS;
}
/** Whole seconds until the next hand is dealt without the players who have not asked for it. */
export const showWait = (result: Pick<RoundResult, 'wins' | 'tenpai'>) => Math.ceil(Math.min(LONGEST, showTime(result) + READING) / 1000);
