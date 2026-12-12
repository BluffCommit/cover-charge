// The listening rules added after the first playtests: the rag in the hands, stations that show
// when they have gone quiet, and bar talk in the back half of the night.
// Headless, from the committed bundle, which carries the night's bar-talk rows. Where a test
// needs the night without them, it strips them here.
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import { BundleSchema, type Bundle, type Night } from '../../src/content-runtime/schema';
import { checkNight, nightWords } from '../../src/content-runtime/compile';
import { Shift } from '../../src/sim/shift';
import { BotRunner, PLANS, type BotPlan } from '../../src/sim/bots';
import { DEFAULT_RAG, ragPose, type Rag } from '../../src/sim/listen';
import { TICK } from '../../src/sim/time';
import type { Intent, SimEvent } from '../../src/sim/types';

const bundle = BundleSchema.parse(bundleJson);
const L = bundle.tuning.listen as NonNullable<Bundle['tuning']['listen']>;

/** The night's four bar-talk cues, in order. */
const TALK = ['bar_talk_1', 'bar_talk_2', 'bar_talk_3', 'bar_talk_4'] as const;
/** The two customers who stay to the close. */
const STAYS = ['c10', 'c12'] as const;

/** The shipped night, changed for one test. */
function withTalk(change: (n: Night) => void = () => undefined): Bundle {
  const b = structuredClone(bundle);
  change(b.nights['n1'] as Night);
  return BundleSchema.parse(b);
}

/** The shipped night without its bar talk. */
function withoutTalk(change: (n: Night) => void = () => undefined): Bundle {
  return withTalk((n) => {
    n.cues = n.cues.filter((c) => !(TALK as readonly string[]).includes(c.id));
    for (const [id, k] of Object.entries(n.knots)) if (k.ambience) delete n.knots[id];
    change(n);
  });
}

/** The shipped night without its bar talk, its stays and its last-call orders: the first build's night, with the listening rules. */
function rowless(): Bundle {
  return withoutTalk((n) => {
    n.arrivals = n.arrivals.filter((a) => a.id !== 'c13');
    for (const a of n.arrivals) {
      delete a.stayToClose;
      delete a.oneMore;
    }
  });
}

function run(b: Bundle = bundle, plan: Partial<BotPlan> = {}, until = 420, dt = TICK) {
  const sim = new Shift(b);
  const bot = new BotRunner(sim, plan, dt);
  bot.runUntil(until);
  return { sim, bot, log: bot.log };
}

const of = <K extends SimEvent['type']>(log: SimEvent[], type: K) => log.filter((e): e is Extract<SimEvent, { type: K }> => e.type === type);
const cueAt = (log: SimEvent[], cue: string, state: 'start' | 'end' | 'skip') => of(log, 'cue').find((e) => e.cue === cue && e.state === state)?.t;
const lastWordEnd = (sim: Shift, knot: string) => {
  const lines = sim.utterances.filter((u) => u.knot === knot);
  const last = lines[lines.length - 1];
  return last?.words[last.words.length - 1]?.end as number;
};
/** Step a sim by hand (no scripted player) for `sec`, with intents at exact times. */
function stepFor(sim: Shift, sec: number, intents: Intent[] = []): SimEvent[] {
  const out: SimEvent[] = [];
  const end = sim.now + sec;
  let left = [...intents];
  while (sim.now < end - 1e-9) {
    const due = left.filter((i) => i.t <= sim.now + TICK);
    left = left.filter((i) => i.t > sim.now + TICK);
    out.push(...sim.step(TICK, due));
  }
  return out;
}

describe('the rag: a pose, never a wait', () => {
  const rag = (over: Partial<Rag> = {}): Rag => ({ from: 10, to: null, wipeFrom: 10 + DEFAULT_RAG.take, phase: 0, pressAt: null, ...over });

  it('is taken up in the duck\'s attack, wipes a pass in about 1.2 s, and goes down as fast', () => {
    expect(ragPose(null, 10)).toBeNull();
    expect(ragPose(rag(), 9.99)).toBeNull();
    expect(ragPose(rag(), 10.06)?.k).toBeCloseTo(0.5, 6);
    expect(ragPose(rag(), 10.12)?.k).toBeCloseTo(1, 6);
    // One pass takes the hand from one end of its stretch to the other.
    expect(ragPose(rag(), 10.12)?.x).toBeCloseTo(-1, 6);
    expect(ragPose(rag(), 10.12 + DEFAULT_RAG.pass)?.x).toBeCloseTo(1, 6);
    expect(ragPose(rag(), 10.12 + 2 * DEFAULT_RAG.pass)?.x).toBeCloseTo(-1, 6);
    const down = rag({ to: 12, wipeFrom: Infinity, phase: 0.3 });
    expect(ragPose(down, 12.06)?.k).toBeCloseTo(0.5, 6);
    expect(ragPose(down, 12.06)?.x).toBeCloseTo(ragPose(down, 12)?.x as number, 9);
    expect(ragPose(down, 12.13)).toBeNull();
  });

  it('starts at Listen on any channel, the front and nobody included', () => {
    for (const channel of ['s1', 's2', 's3', 'staff', null] as const) {
      const { sim } = run(bundle, {}, 16);
      const t = sim.now;
      stepFor(sim, 0.5, [{ type: 'listen_start', channel, t }]);
      expect(sim.rag?.from).toBeCloseTo(t, 6);
      expect(sim.rag?.to).toBeNull();
      expect(ragPose(sim.rag, sim.now, sim.ragParams)?.k).toBe(1);
      const t1 = sim.now;
      stepFor(sim, 0.5, [{ type: 'listen_end', t: t1 }]);
      expect(sim.rag?.to).toBeCloseTo(t1, 6);
      expect(ragPose(sim.rag, sim.now, sim.ragParams)).toBeNull();
    }
  });

  it('a pour pressed on the frame Listen is released is taken: nothing waits for the clip', () => {
    // An idle player: the first glass is on the bar and nothing is poured.
    const { sim } = run(bundle, { pours: false }, 14);
    const slot = (sim.outline() as { kind: 'bottle'; slot: number }).slot;
    const t = sim.now;
    const events = stepFor(sim, 1.5, [
      { type: 'listen_start', channel: 's1', t },
      { type: 'listen_end', t: t + 1 },
      { type: 'pour_start', slot, t: t + 1 },
    ]);
    expect(of(events, 'refused')).toHaveLength(0);
    expect(of(events, 'pour_start')[0]?.t).toBeCloseTo(t + 1, 6);
    expect(sim.pour).not.toBeNull();
  });

  it('a refused pour stops the wiping hand and presses it flat, with the clunk as before', () => {
    const { sim } = run(bundle, { pours: false }, 14);
    const slot = (sim.outline() as { kind: 'bottle'; slot: number }).slot;
    const t = sim.now;
    const events = stepFor(sim, 1.0, [
      { type: 'listen_start', channel: 's1', t },
      { type: 'pour_start', slot, t: t + 0.8 },
    ]);
    expect(of(events, 'refused').map((e) => e.reason)).toEqual(['listen']);
    expect(sim.pour).toBeNull();
    expect(sim.listen).not.toBeNull();
    expect(sim.rag?.pressAt).toBeCloseTo(t + 0.8, 6);
    const p = sim.ragParams;
    const at = (dt: number) => ragPose(sim.rag, t + 0.8 + dt, p);
    expect(at(0.01)?.pressed).toBe(true);
    expect(at(p.press - 0.01)?.pressed).toBe(true);
    expect(at(p.press + 0.01)?.pressed).toBe(false);
    // The hand stays where it stopped, then wipes on from there.
    expect(at(p.press - 0.01)?.x).toBeCloseTo(at(0)?.x as number, 9);
    expect(at(p.press + 0.2)?.x).not.toBeCloseTo(at(0)?.x as number, 3);
  });
});

describe('a station that has gone quiet shows it', () => {
  const ref = run();

  it('the valets settle 1.5 s after a cue\'s last word and turn back at their next word', () => {
    const s3 = of(ref.log, 'settled').filter((e) => e.channel === 's3');
    const hookEnd = lastWordEnd(ref.sim, 'valet_hook');
    const exchange = cueAt(ref.log, 'valet_exchange', 'start') as number;
    const his = lastWordEnd(ref.sim, 'valet_exchange');
    expect(s3.slice(0, 3).map((e) => e.on)).toEqual([true, false, true]);
    expect(s3[0]?.t).toBeCloseTo(hookEnd + L.settleAfter, 6);
    expect(s3[1]?.t).toBeCloseTo(exchange, 6);
    expect(s3[2]?.t).toBeCloseTo(his + L.settleAfter, 6);
    // The reference run's times: about 1:08.4, 1:10.1 and 1:22.5.
    expect(Math.abs((s3[0]?.t as number) - 68.4)).toBeLessThan(0.5);
    expect(Math.abs((s3[1]?.t as number) - 70.1)).toBeLessThan(0.5);
    expect(Math.abs((s3[2]?.t as number) - 82.5)).toBeLessThan(0.5);
  });

  it('nobody settles between the lines of one cue, and a station that leaves is not left settled', () => {
    const s3 = of(ref.log, 'settled').filter((e) => e.channel === 's3');
    const exchange = cueAt(ref.log, 'valet_exchange', 'start') as number;
    const end = cueAt(ref.log, 'valet_exchange', 'end') as number;
    expect(s3.filter((e) => e.t > exchange + 1e-6 && e.t < end)).toHaveLength(0);
    // Once the valets go, S3 stays unsettled until the next customer there speaks.
    const left = of(ref.log, 'leave').find((e) => e.cid === 'valets')?.t as number;
    const next = ref.sim.utterances.find((u) => u.channel === 's3' && u.start > left)?.start ?? Infinity;
    expect(s3.filter((e) => e.on && e.t >= left - 1e-6 && e.t < next)).toHaveLength(0);
    expect(ref.sim.settled).toEqual({ s1: null, s2: null, s3: null });
  });

  it('lines said to the bartender settle nobody', () => {
    // The daiquirí customer asks his question from S2: free speech, not overheard. S2 first
    // settles after the bar talk said there.
    const asked = lastWordEnd(ref.sim, 'c6_question');
    expect(asked).toBeGreaterThan(0);
    const firstTalk = ref.sim.utterances.find((u) => u.talk && u.channel === 's2')?.start as number;
    expect(firstTalk).toBeGreaterThan(asked);
    expect(of(ref.log, 'settled').filter((e) => e.channel === 's2' && e.t < firstTalk)).toHaveLength(0);
    expect(of(run(rowless()).log, 'settled').filter((e) => e.channel === 's2')).toHaveLength(0);
  });

  it('the neighbour mark hides while its station is settled and returns with the next unheard word', () => {
    const chalk = of(ref.log, 'chalk').filter((e) => e.id === 'neighbour');
    const settledOn = of(ref.log, 'settled').filter((e) => e.on).map((e) => e.t);
    const left = of(ref.log, 'leave').find((e) => e.cid === 'valets')?.t as number;
    expect(chalk.length).toBeGreaterThanOrEqual(6);
    chalk.forEach((e, i) => expect(e.on).toBe(i % 2 === 0));
    for (const off of chalk.filter((e) => !e.on)) {
      expect([...settledOn, left].some((t) => Math.abs(t - off.t) < 1e-6)).toBe(true);
    }
    // Back on with the first word of each later cue the player did not hear.
    for (const cue of ['valet_exchange', 'valet_repeat', 'valets_leave']) {
      const t = cueAt(ref.log, cue, 'start') as number;
      expect(chalk.some((e) => e.on && Math.abs(e.t - t) < 1e-6)).toBe(true);
    }
  });

  it('without the listening rules in the tuning, the night plays as the first build did', () => {
    const old = structuredClone(bundle);
    delete old.tuning.listen;
    const { log } = run(old, PLANS['listen'] ?? {}, 120);
    expect(of(log, 'settled')).toHaveLength(0);
    expect(of(log, 'quiet')).toHaveLength(0);
    const cleared = of(log, 'chalk').find((e) => e.id === 'neighbour' && !e.on)?.t as number;
    const cap = of(log, 'word').find((e) => e.viaListen)?.t as number;
    expect(cleared).toBeCloseTo(cap, 6);
  });
});

describe('a hold on a quiet station', () => {
  /** A waiting order, the valets settled, the order's own words 1.6 s gone: then 3 s by hand. */
  function quietMoment(b: Bundle, channel: 's1' | 's3' | null) {
    const { sim, log } = run(b, {}, 96);
    // Run on to the first order after the valets have settled, and a moment past it.
    let order: SimEvent | undefined;
    while (!order) order = sim.step(TICK).find((e) => e.type === 'order');
    stepFor(sim, L.settleAfter + 0.1);
    const t = sim.now;
    const waiting = sim.customers.filter((c) => sim.isWaiting(c));
    const events = stepFor(sim, 3, channel === null ? [] : [{ type: 'listen_start', channel, t }, { type: 'pour_start', slot: 1, t: t + 1 }]);
    return { sim, log, t, waiting, events };
  }

  const held = quietMoment(bundle, 's3');
  const free = quietMoment(bundle, null);

  it('stops the hands like any Listen: the rag is out and a pour is refused', () => {
    expect(held.waiting.length).toBeGreaterThan(0);
    expect(held.sim.settled.s3).not.toBeNull();
    expect(held.sim.listen?.channel).toBe('s3');
    expect(ragPose(held.sim.rag, held.sim.now, held.sim.ragParams)).not.toBeNull();
    expect(of(held.events, 'refused').map((e) => e.reason)).toEqual(['listen']);
  });

  it('is answered at once: the nearer face lifts his glass', () => {
    const q = of(held.events, 'quiet');
    expect(q).toHaveLength(1);
    expect(q[0]?.channel).toBe('s3');
    expect(q[0]?.cid).toBe('valets');
    expect(q[0]?.t).toBeCloseTo(held.t, 6);
    expect(held.sim.quiet?.at).toBeCloseTo(held.t, 6);
    expect(L.quietAnswer).toBeLessThanOrEqual(0.2);
    const again = quietMoment(bundle, 's3');
    stepFor(again.sim, 0.1, [{ type: 'listen_end', t: again.sim.now }]);
    expect(again.sim.quiet).toBeNull();
  });

  it('costs the time and nothing more: patience drains as if nobody were listening', () => {
    const a = held.sim.customer(held.waiting[0]?.id as string);
    const b = free.sim.customer(free.waiting[0]?.id as string);
    expect(a?.id).toBe(b?.id);
    expect(a?.patience).toBeCloseTo(b?.patience as number, 9);
    // The old rule charged every waiting customer for it.
    const old = structuredClone(bundle);
    (old.tuning.listen as typeof L).drainOnSpeech = false;
    const charged = quietMoment(old, 's3');
    expect(charged.sim.customer(a?.id as string)?.patience as number).toBeLessThan((a?.patience as number) - 0.5);
  });

  it('a station with nothing being said is quiet too, but nobody there has settled, so nobody answers', () => {
    const s1 = quietMoment(bundle, 's1');
    expect(of(s1.events, 'quiet')).toHaveLength(0);
    expect(s1.sim.customer(s1.waiting[0]?.id as string)?.patience).toBeCloseTo(free.sim.customer(free.waiting[0]?.id as string)?.patience as number, 9);
  });

  it('while the held station speaks, the drain is the old one', () => {
    // The listening player holds through the exchange: every waiting customer pays for it.
    const a = run(bundle, PLANS['listen'] ?? {}, 75);
    const b = run(bundle, {}, 75);
    const pa = a.sim.customers.filter((c) => a.sim.isWaiting(c));
    expect(pa.length).toBeGreaterThan(0);
    for (const c of pa) {
      const other = b.sim.customer(c.id);
      if (other && b.sim.isWaiting(other)) expect(c.patience).toBeLessThan(other.patience);
    }
  });
});

describe('bar talk in the back half', () => {
  const talk = withTalk();
  const ref = run(talk);
  const lines = (sim: Shift) => sim.utterances.filter((u) => u.talk);

  it('the night ships four lines of bar talk in their windows, and two customers who stay', () => {
    const n = talk.nights['n1'] as Night;
    const cues = TALK.map((id) => n.cues.find((c) => c.id === id));
    expect(cues.map((c) => [c?.at, c?.until, c?.channel, c?.knot, c?.prefer ?? null])).toEqual([
      [224, 238, 'c9', 'ambience_tourist_dining_room_roped', 'shift.busy'],
      [238, 250, 'c10', 'ambience_regular_wash_rained', 'shift.busy'],
      [250, 264, 'c11', 'ambience_tourist_mother_calls', 'shift.busy'],
      [260, 270, 'c10', 'ambience_regular_building_north', null],
    ]);
    for (const c of cues) {
      const k = n.knots[c?.knot as string];
      expect(k?.ambience).toBe(true);
      expect(k?.lines?.every((l) => l.who === 'self' && !l.anchors?.length)).toBe(true);
    }
    // Every ambience knot in the night is one of these four.
    expect(Object.entries(n.knots).filter(([, k]) => k.ambience).map(([id]) => id).sort()).toEqual(cues.map((c) => c?.knot).sort());
    expect(n.arrivals.filter((a) => a.stayToClose).map((a) => a.id)).toEqual([...STAYS]);
  });

  it('the rows pass the night\'s checks and stay out of the word count', () => {
    const issues: string[] = [];
    const n = talk.nights['n1'] as Night;
    checkNight(n, talk.rail, Object.keys(talk.tuning.tiers), Object.keys(talk.tuning.methods), talk.season, (code, m) => issues.push(`${code} ${m}`));
    expect(issues).toEqual([]);
    expect(nightWords(n)).toBe(nightWords(bundle.nights['n1'] as Night));
    expect(nightWords(n)).toBe(bundle.words['n1']);
  });

  it('each line starts when an order lands in its window; the last-call line needs none', () => {
    const order = (cid: string) => of(ref.log, 'order').find((e) => e.cid === cid)?.t as number;
    expect(cueAt(ref.log, 'bar_talk_1', 'start')).toBeCloseTo(order('c10'), 6);
    expect(cueAt(ref.log, 'bar_talk_2', 'start')).toBeCloseTo(order('c11'), 6);
    expect(cueAt(ref.log, 'bar_talk_3', 'start')).toBeCloseTo(order('c12'), 6);
    expect(cueAt(ref.log, 'bar_talk_4', 'start')).toBeCloseTo(260, 6);
    // The reference run: about 3:47, 4:00, 4:12 and 4:20.
    [227, 240, 252, 260].forEach((t, i) => expect(Math.abs((cueAt(ref.log, TALK[i] as string, 'start') as number) - t)).toBeLessThan(1));
    const n = talk.nights['n1'] as Night;
    for (const id of TALK) {
      const cue = n.cues.find((c) => c.id === id) as Night['cues'][number];
      const t = cueAt(ref.log, id, 'start') as number;
      expect(t).toBeGreaterThanOrEqual(cue.at - 1e-6);
      expect(t).toBeLessThanOrEqual((cue.until as number) + 1e-6);
    }
  });

  it('is one customer talking at his own stool, 2.5 to 4 s, and overheard like any line', () => {
    const said = lines(ref.sim);
    expect(said.map((u) => u.cue)).toEqual([...TALK]);
    expect(said.map((u) => u.speaker)).toEqual(['c9', 'c10', 'c11', 'c10']);
    for (const u of said) {
      expect(u.channel).toBe(ref.sim.customer(u.speaker)?.seat);
      expect(u.end - u.start).toBeGreaterThanOrEqual(2.5);
      expect(u.end - u.start).toBeLessThanOrEqual(4);
      expect(u.free).toBe(false);
      expect(u.anchors).toEqual([]);
      // Nobody listened: every word went by.
      expect(u.captured.every((c) => c === false)).toBe(true);
      expect(u.clear.every((c) => c === false)).toBe(true);
    }
  });

  it('never plays over another overheard line, nor within 3 s of a valet cue', () => {
    const overheard = ref.sim.utterances.filter((u) => u.cue !== null && !u.free && u.channel !== 'staff');
    for (const t of lines(ref.sim)) {
      for (const o of overheard) {
        if (o === t) continue;
        expect(o.end <= t.start + 1e-6 || o.start >= t.end - 1e-6).toBe(true);
        if (!o.talk && o.end <= t.start) expect(t.start - o.end).toBeGreaterThanOrEqual(L.talkGap - 1e-6);
      }
    }
    // With the valets' last cue moved into its window, the first line waits it out and the gap after it.
    const late = withTalk((n) => {
      for (const c of n.cues) {
        if (c.id === 'valets_leave') c.at = 226;
        if (c.id === 'bar_talk_1') delete c.prefer;
      }
    });
    const r = run(late);
    const leaveEnd = r.sim.utterances.find((u) => u.knot === 'valets_leave')?.end as number;
    expect(leaveEnd).toBeGreaterThan(227);
    // Not before the gap; and no later than the speaker's turn to stop being the front.
    const start = cueAt(r.log, 'bar_talk_1', 'start') as number;
    expect(start).toBeGreaterThanOrEqual(leaveEnd + L.talkGap - 1e-6);
    expect(start).toBeLessThan(leaveEnd + L.talkGap + 0.5);
    // Its speaker was served and its window open well before: the valets held it.
    const served = of(r.log, 'serve').find((e) => e.cid === 'c9')?.t as number;
    expect(served).toBeLessThan(224);
    expect(leaveEnd + L.talkGap - Math.max(served, 224)).toBeGreaterThan(3);
  });

  it('waits for its speaker to be served and not the front', () => {
    for (const u of lines(ref.sim)) {
      const c = ref.sim.customer(u.speaker);
      const served = of(ref.log, 'serve').find((e) => e.cid === u.speaker)?.t as number;
      expect(served).toBeLessThan(u.start);
      expect(c?.seat).toBe(u.channel);
    }
    // Alone at the bar, with nobody waiting and nobody else served since, the speaker is the front:
    // his line would be free, so it is not said.
    const alone = withTalk((n) => {
      n.arrivals = n.arrivals.filter((a) => a.id !== 'c13');
      for (const a of n.arrivals) {
        if (a.id === 'c12') delete a.stayToClose;
        delete a.oneMore;
      }
      for (const c of n.cues) if (c.id === 'bar_talk_4') Object.assign(c, { at: 290, until: 296 });
    });
    const r = run(alone);
    expect(cueAt(r.log, 'bar_talk_4', 'start')).toBeUndefined();
    expect(cueAt(r.log, 'bar_talk_4', 'skip')).toBeCloseTo(296, 6);
  });

  it('a line with no better moment starts at its window\'s end, and one whose speaker is unserved is skipped there', () => {
    const never = withTalk((n) => {
      for (const c of n.cues) if (c.id === 'bar_talk_2') c.prefer = 'flag.fx_never_set';
    });
    const a = run(never);
    expect(cueAt(a.log, 'bar_talk_2', 'start')).toBeCloseTo(250, 6);
    // A player who never pours serves nobody: every line is skipped at the end of its window.
    const idle = run(talk, { pours: false });
    for (const id of TALK) {
      const cue = (talk.nights['n1'] as Night).cues.find((c) => c.id === id) as Night['cues'][number];
      expect(cueAt(idle.log, id, 'start')).toBeUndefined();
      expect(cueAt(idle.log, id, 'skip')).toBeCloseTo(cue.until as number, 6);
    }
  });

  it('Listen clears it like any line, and the words go nowhere', () => {
    const ears = run(talk, PLANS['ears'] ?? {});
    const said = lines(ears.sim);
    expect(said).toHaveLength(4);
    for (const u of said) {
      // The first word goes by before the hold; the rest are heard.
      expect(u.captured.slice(1).every((c) => c === true)).toBe(true);
      expect(of(ears.log, 'word').filter((e) => e.utt === u.id && e.viaListen).length).toBe(u.words.length - 1);
    }
    // Not the napkin, no pin, no flag: the same as a player who heard only the exchange.
    const base = run(talk, PLANS['listen'] ?? {});
    expect(ears.sim.candidates()).toEqual(base.sim.candidates());
    expect(ears.sim.napkinLines().map((l) => l.ref)).toEqual(base.sim.napkinLines().map((l) => l.ref));
    expect([...ears.sim.heardAnchors.keys()].sort()).toEqual([...base.sim.heardAnchors.keys()].sort());
    expect(Object.keys(ears.sim.flags).sort()).toEqual(Object.keys(base.sim.flags).sort());
    expect(ears.sim.notes).toEqual(base.sim.notes);
    expect(ears.sim.crumbs).toEqual(base.sim.crumbs);
  });

  it('its speaker settles afterwards, and an unlearned neighbour mark follows each speaker', () => {
    for (const u of lines(ref.sim)) {
      const ch = u.channel as 's1' | 's2' | 's3';
      const last = u.words[u.words.length - 1]?.end as number;
      expect(of(ref.log, 'settled').some((e) => e.on && e.channel === ch && Math.abs(e.t - (last + L.settleAfter)) < 1e-6)).toBe(true);
      expect(of(ref.log, 'chalk').some((e) => e.id === 'neighbour' && e.on && Math.abs(e.t - u.start) < 1e-6)).toBe(true);
    }
    // Under each speaker in turn.
    const sim = new Shift(talk);
    const bot = new BotRunner(sim);
    for (const u of lines(ref.sim)) {
      bot.runUntil(u.start + 1);
      expect(sim.chalk.neighbour.on).toBe(true);
      expect(sim.neighbourAt).toBe(u.channel);
    }
    // A player who learned the mark from the valets is not shown it again.
    const ears = run(talk, PLANS['ears'] ?? {});
    expect(of(ears.log, 'chalk').filter((e) => e.id === 'neighbour' && e.on && e.t > 200)).toHaveLength(0);
  });

  it('the two who stay are on their stools until the lights come up', () => {
    for (const cid of STAYS) {
      const left = of(ref.log, 'leave').filter((e) => e.cid === cid);
      expect(left.map((e) => e.reason)).toEqual(['close']);
      expect(left[0]?.t).toBeCloseTo(ref.sim.endAt, 6);
    }
    // Without the stay they are gone 20 s after their drinks, before the close.
    const base = run(rowless());
    for (const cid of STAYS) {
      const left = of(base.log, 'leave').find((e) => e.cid === cid);
      expect(left?.reason).toBe('dwell');
      expect(left?.t).toBeLessThan(base.sim.endAt);
    }
  });

  it('does not depend on the step size', () => {
    const coarse = run(talk, {}, 420, TICK);
    const fine = run(talk, {}, 420, TICK / 3);
    for (const id of TALK) expect(cueAt(fine.log, id, 'start')).toBeCloseTo(cueAt(coarse.log, id, 'start') as number, 6);
    const a = of(coarse.log, 'settled').map((e) => `${e.channel} ${e.on} ${e.t.toFixed(4)}`);
    const b = of(fine.log, 'settled').map((e) => `${e.channel} ${e.on} ${e.t.toFixed(4)}`);
    expect(b).toEqual(a);
  });

  it('bar talk changes nothing a player pours', () => {
    const base = run(withoutTalk());
    expect(base.sim.utterances.filter((u) => u.talk)).toHaveLength(0);
    expect(of(base.log, 'serve').length).toBe(of(ref.log, 'serve').length);
    expect(base.sim.score).toBe(ref.sim.score);
  });
});
