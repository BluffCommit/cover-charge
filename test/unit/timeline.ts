// The player's side of a night, second by second: when there is an order to pour or a line
// to overhear, and the gaps with neither. Used by the lull test and printed for review.
import type { Bundle } from '../../src/content-runtime/schema';
import { Shift } from '../../src/sim/shift';
import { BotRunner, type BotPlan } from '../../src/sim/bots';
import { TICK } from '../../src/sim/time';
import type { SimEvent } from '../../src/sim/types';

export interface Gap { from: number; to: number; len: number }
export interface Timeline { gaps: Gap[]; rows: string[]; log: SimEvent[]; sim: Shift }

/** Something for the hands or the ears: an order waiting, a build live, or an overheard line playing. */
export function work(sim: Shift): boolean {
  if (sim.build || sim.customers.some((c) => sim.isWaiting(c))) return true;
  return sim.playing().some((u) => u.channel !== 'staff' && !u.free && !u.bark);
}

/** Runs the night with a scripted player and returns the stretches from `from` to the night's end with no work. */
export function timeline(bundle: Bundle, plan: Partial<BotPlan> = {}, from = 180): Timeline {
  const sim = new Shift(bundle);
  const bot = new BotRunner(sim, plan);
  bot.runUntil(from);
  const gaps: Gap[] = [];
  let idleFrom: number | null = work(sim) ? null : sim.now;
  while (sim.now < sim.endAt - 1e-9) {
    bot.runUntil(Math.min(sim.now + TICK, sim.endAt));
    const busy = work(sim);
    if (busy && idleFrom !== null) {
      gaps.push({ from: idleFrom, to: sim.now, len: sim.now - idleFrom });
      idleFrom = null;
    } else if (!busy && idleFrom === null) idleFrom = sim.now;
  }
  if (idleFrom !== null) gaps.push({ from: idleFrom, to: sim.endAt, len: sim.endAt - idleFrom });
  bot.runUntil(sim.endAt + 60);
  const log = bot.log;
  const rows: string[] = [];
  const fmt = (t: number) => {
    const cs = Math.round(t * 100);
    return `${Math.floor(cs / 6000)}:${((cs % 6000) / 100).toFixed(2).padStart(5, "0")}`;
  };
  for (const e of log) {
    if (e.t < from - 1e-9 || e.t > sim.endAt + 1e-9) continue;
    let what: string | null = null;
    if (e.type === 'order') what = `order   ${e.cid} ${e.recipe}`;
    else if (e.type === 'serve') what = `serve   ${e.cid} ${e.quality}`;
    else if (e.type === 'arrive') what = `arrive  ${e.cid} ${e.station}`;
    else if (e.type === 'leave') what = `leave   ${e.cid} (${e.reason})`;
    else if (e.type === 'cue' && e.state !== 'end') what = `cue     ${e.cue} ${e.state}`;
    else if (e.type === 'phase') what = `phase   ${e.phase}`;
    if (what) rows.push(`${fmt(e.t)}  ${what}`);
  }
  for (const g of gaps) rows.push(`${fmt(g.from)}  -- nothing to do for ${g.len.toFixed(2)} s, to ${fmt(g.to)}`);
  rows.sort();
  return { gaps, rows, log, sim };
}
