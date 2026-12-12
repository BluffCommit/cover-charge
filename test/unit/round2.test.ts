// Night one after the second round of playtests: the talk indicator over every overheard talker,
// its clean end, the napkin's blank answer, and no dead air in the back half of the night.
// Headless, from the committed bundle.
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import { BundleSchema, type Night } from '../../src/content-runtime/schema';
import { nightWords } from '../../src/content-runtime/compile';
import { Shift, type Utterance } from '../../src/sim/shift';
import { BotRunner, PLANS, type BotPlan } from '../../src/sim/bots';
import { TICK } from '../../src/sim/time';
import type { SimEvent } from '../../src/sim/types';
import type { StationId } from '../../src/content-runtime/ids';
import { timeline } from './timeline';

const bundle = BundleSchema.parse(bundleJson);
const n1 = bundle.nights['n1'] as Night;

function run(plan: Partial<BotPlan> = {}, until = 420) {
  const sim = new Shift(bundle);
  const bot = new BotRunner(sim, plan);
  bot.runUntil(until);
  return { sim, log: bot.log };
}
const of = <K extends SimEvent['type']>(log: SimEvent[], type: K) => log.filter((e): e is Extract<SimEvent, { type: K }> => e.type === type);

/** Steps a fresh run to `t` and asks whether the station shows the indicator. */
function talkingAt(t: number, seat: StationId, plan: Partial<BotPlan> = {}): boolean {
  const sim = new Shift(bundle);
  new BotRunner(sim, plan).runUntil(t);
  return sim.talkingAt(seat);
}

/** First word start and last word end of a cue's overheard lines. */
function span(sim: Shift, cue: string): { seat: StationId; from: number; to: number; lines: Utterance[] } {
  const lines = sim.utterances.filter((u) => u.cue === cue);
  const first = lines[0];
  const last = lines[lines.length - 1];
  return {
    seat: first?.channel as StationId,
    from: first?.words[0]?.start as number,
    to: last?.words[last.words.length - 1]?.end as number,
    lines,
  };
}

describe('the talk indicator (T-1, T-2)', () => {
  const ref = run();
  const convos = ['valet_hook', 'valet_exchange', 'valet_repeat', 'valets_leave', 'bar_talk_1', 'bar_talk_2', 'bar_talk_3', 'bar_talk_4'];

  it('shows over the valets and over every customer with bar talk, the same way', () => {
    for (const cue of convos) {
      const s = span(ref.sim, cue);
      expect(s.lines.length, cue).toBeGreaterThan(0);
      expect(talkingAt(s.from + 0.05, s.seat), `${cue} at its first word`).toBe(true);
      expect(talkingAt((s.from + s.to) / 2, s.seat), `${cue} mid-way`).toBe(true);
    }
    // Bar talk is one customer's, and the indicator stands over that customer's stool.
    for (const cue of ['bar_talk_1', 'bar_talk_2', 'bar_talk_3', 'bar_talk_4']) {
      const s = span(ref.sim, cue);
      const who = ref.sim.customer(s.lines[0]?.speaker as string);
      expect(who?.seat).toBe(s.seat);
    }
  });

  it('goes out the moment a conversation\'s last word ends, not on a timer', () => {
    for (const cue of convos) {
      const s = span(ref.sim, cue);
      expect(talkingAt(s.to - 0.02, s.seat), `${cue} just before its last word ends`).toBe(true);
      expect(talkingAt(s.to + TICK, s.seat), `${cue} one frame after`).toBe(false);
    }
  });

  it('stays up between the lines of one conversation', () => {
    const s = span(ref.sim, 'valet_exchange');
    expect(s.lines.length).toBeGreaterThan(1);
    for (let i = 1; i < s.lines.length; i++) {
      const prev = s.lines[i - 1] as Utterance;
      const gapMid = ((prev.words[prev.words.length - 1]?.end as number) + (s.lines[i]?.words[0]?.start as number)) / 2;
      expect(talkingAt(gapMid, s.seat)).toBe(true);
    }
  });

  it('never shows for an order or anything said to the bartender', () => {
    // C4's order bark, just before the exchange; C6's question at S2.
    const c4 = ref.sim.utterances.find((u) => u.bark && u.cid === 'c4') as Utterance;
    expect(talkingAt((c4.start + c4.end) / 2, c4.channel as StationId)).toBe(false);
    const q = span(ref.sim, 'c6_question');
    expect(q.lines[0]?.free).toBe(true);
    expect(talkingAt((q.from + q.to) / 2, q.seat)).toBe(false);
    // The last-call "One more." is an order too.
    const more = ref.sim.utterances.filter((u) => u.knot.endsWith('.more'));
    expect(more.length).toBe(3);
    for (const u of more) expect(talkingAt((u.start + u.end) / 2, u.channel as StationId)).toBe(false);
  });

  it('Listen decodes bar talk as it decodes the valets', () => {
    const ears = run(PLANS['ears'] ?? {});
    for (const cue of ['bar_talk_1', 'bar_talk_2', 'bar_talk_3', 'bar_talk_4']) {
      const u = span(ears.sim, cue).lines[0] as Utterance;
      expect(u.captured.slice(1).every((c) => c === true), cue).toBe(true);
    }
  });
});

describe('the napkin\'s blank answer (T-4)', () => {
  it('reads "Didn\'t catch it." and is offered after the names', () => {
    expect(n1.napkin.blank).toBe("Didn't catch it.");
    const { sim } = run(PLANS['listen'] ?? {}, 299);
    const names = sim.candidates();
    expect(names[names.length - 1]).toEqual({ anchor: null, name: "Didn't catch it.", source: null });
    expect(names.length).toBeGreaterThan(1);
  });

  it('costs nothing at the close: the slip, the jar and the notepad are the same as for a name', () => {
    const named = run({ ...PLANS['listen'], candidate: 0 });
    const n = named.sim.candidates().length;
    const blank = run({ ...PLANS['listen'], candidate: n - 1 });
    expect(named.sim.close?.pick).not.toBe('blank');
    expect(blank.sim.close?.pick).toBe('blank');
    expect(blank.sim.close?.done).toBe(true);
    expect(blank.sim.close?.slipText).toBe(named.sim.close?.slipText);
    expect(blank.sim.close?.slipText).toBe(n1.close.slip.good);
    expect(blank.sim.jarTotal()).toBe(named.sim.jarTotal());
    expect(blank.sim.notepad()).toBe(named.sim.notepad());
    expect(blank.sim.score).toBe(named.sim.score);
    expect(blank.sim.result().report['money_car']?.who).toBe('none');
    // The blank is an answer the night keeps, not a missing one.
    expect(Object.keys(blank.sim.result().flags).filter((f) => !(f in named.sim.result().flags))).toEqual([]);
  });

  it('is not counted against the word budget, like the names', () => {
    expect(nightWords(n1)).toBe(bundle.words['n1']);
    expect(bundle.words['n1']).toBe(119);
  });
});

describe('no dead air from 3:00 to the close (T-6)', () => {
  for (const name of ['reference', 'listen', 'ears']) {
    it(`never more than 10 s without an order or a line to overhear (${name} player)`, () => {
      const t = timeline(bundle, PLANS[name] ?? {});
      const worst = Math.max(0, ...t.gaps.map((g) => g.len));
      expect(worst, t.rows.join('\n')).toBeLessThanOrEqual(10);
    });
  }

  it('the late rows: C13 at 4:18, bar talk at 4:20 on C10, "One more." from C8, C10 and C12', () => {
    const c13 = n1.arrivals.find((a) => a.id === 'c13');
    expect([c13?.at, c13?.station, c13?.type, c13?.order]).toEqual([258, 's2', 'tourist', ['daiquiri']]);
    const bt4 = n1.cues.find((c) => c.id === 'bar_talk_4');
    expect([bt4?.at, bt4?.until, bt4?.channel]).toEqual([260, 270, 'c10']);
    const more = n1.arrivals.filter((a) => a.oneMore).map((a) => [a.id, a.oneMore?.at, a.oneMore?.bark]);
    expect(more).toEqual([['c8', 205, 'One more.'], ['c10', 270, 'One more.'], ['c12', 286, 'One more.']]);
  });

  it('"One more." is a free bark: an order of the same drink, said to the bartender', () => {
    const { sim, log } = run();
    for (const [cid, at] of [['c8', 205], ['c10', 270], ['c12', 286]] as const) {
      const u = sim.utterances.find((x) => x.cid === cid && x.knot.endsWith('.more')) as Utterance;
      expect(u.start).toBeCloseTo(at, 6);
      expect(u.free && u.bark).toBe(true);
      expect(u.text).toBe('One more.');
      const orders = of(log, 'order').filter((e) => e.cid === cid);
      expect(orders).toHaveLength(2);
      expect(orders[1]?.t).toBeCloseTo(u.end, 6);
      expect(orders[1]?.recipe).toBe(orders[0]?.recipe);
    }
    // Everyone served; nobody walks out; C10 and C12 still stay to the close.
    expect(of(log, 'walkout')).toHaveLength(0);
    for (const cid of ['c10', 'c12']) expect(of(log, 'leave').find((e) => e.cid === cid)?.reason).toBe('close');
  });

  it('a customer not served by then, or already gone, does not order again', () => {
    const idle = run(PLANS['idle'] ?? {});
    expect(idle.sim.utterances.filter((u) => u.knot.endsWith('.more'))).toHaveLength(0);
    // Without the stay, C10 is gone long before last call.
    const b = structuredClone(bundle);
    for (const a of (b.nights['n1'] as Night).arrivals) if (a.id === 'c10') delete a.stayToClose;
    const sim = new Shift(BundleSchema.parse(b));
    const bot = new BotRunner(sim);
    bot.runUntil(420);
    expect(sim.utterances.filter((u) => u.cid === 'c10' && u.knot.endsWith('.more'))).toHaveLength(0);
  });
});
