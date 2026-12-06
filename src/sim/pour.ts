// Pour judging. Holding a bottle fills one count per COUNT_SEC; a count is a
// quarter ounce. Release inside the band: within P is Perfect, within 2P Good,
// beyond is a Miss. Bands are defined in counts, so a rush pour (faster meter)
// has a narrower band in real time.

export const COUNT_SEC = 0.3;
export const RUSH_RATE = 1.5;

export type StepGrade = 'perfect' | 'good' | 'miss';

export interface PourSpec {
  /** Counts the recipe asks for (house pour = 5). */
  counts: number;
  /** Perfect half-width in seconds at normal rate (tier base x multipliers). */
  perfectHalf: number;
  /** Fill pours ("to fill") use a band twice as wide. */
  fill?: boolean;
}

export interface PourResult {
  grade: StepGrade;
  /** Counts actually poured. */
  poured: number;
  /** Signed error in seconds against the target at the pour's rate. */
  error: number;
}

export function judgePour(spec: PourSpec, heldSec: number, rush = false, rushKeepsBand = false): PourResult {
  const rate = rush ? RUSH_RATE : 1;
  const countSec = COUNT_SEC / rate;
  const target = spec.counts * countSec;
  let p = spec.perfectHalf * (spec.fill ? 2 : 1);
  if (rush && !rushKeepsBand) p /= rate;
  const error = heldSec - target;
  const abs = Math.abs(error);
  const grade: StepGrade = abs <= p ? 'perfect' : abs <= 2 * p ? 'good' : 'miss';
  return { grade, poured: heldSec / countSec, error };
}

export type DrinkQuality = 'perfect' | 'good' | 'sloppy' | 'wrong';

/** Combine step grades into a drink's quality (04 §2.2). */
export function drinkQuality(steps: readonly StepGrade[], componentsCorrect: boolean): DrinkQuality {
  if (!componentsCorrect) return 'wrong';
  const misses = steps.filter((s) => s === 'miss').length;
  if (misses >= 3) return 'wrong';
  if (misses > 0) return 'sloppy';
  return steps.every((s) => s === 'perfect') ? 'perfect' : 'good';
}
