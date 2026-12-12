// Night one acceptance checks, headless.
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import { BundleSchema } from '../../src/content-runtime/schema';
import { Shift } from '../../src/sim/shift';
import { BotRunner, PLANS, type BotPlan } from '../../src/sim/bots';
import { HELD_BACK, type Intent, type SimEvent } from '../../src/sim/types';

const bundle = BundleSchema.parse(bundleJson);

function run(plan: Partial<BotPlan> = {}, until = 420, taught: string[] = []) {
  const sim = new Shift(bundle, { taught });
  const bot = new BotRunner(sim, plan);
  bot.runUntil(until);
  return { sim, bot, log: bot.log };
}

const first = (log: SimEvent[], pred: (e: SimEvent) => boolean) => log.find(pred);
const firstT = (log: SimEvent[], pred: (e: SimEvent) => boolean) => {
  const e = log.find(pred);
  if (!e) throw new Error('event not found');
  return e.t;
};
const is = <T extends SimEvent['type']>(type: T, extra: Partial<Extract<SimEvent, { type: T }>> = {}) =>
  (e: SimEvent) => e.type === type && Object.entries(extra).every(([k, v]) => (e as Record<string, unknown>)[k] === v);

describe('N1 reference run (check 1)', () => {
  const { sim, log } = run();
  const lineStart = (speaker: string, text: string) =>
    firstT(log, (e) => e.type === 'line_start' && sim.utterances.some((u) => u.id === e.utt && u.speaker === speaker && u.text.startsWith(text)));

  // Every timed beat with its trigger, ±0.5 s.
  const approx: Array<[string, () => number, number]> = [
    ['C1 glass 0:13.2', () => firstT(log, is('vessel_set', { cid: 'c1' })), 13.2],
    ['bottle chalk 0:13.3', () => firstT(log, is('chalk', { id: 'bottle', on: true })), 13.3],
    ['C1 rum 0:14.0', () => firstT(log, is('pour_start', { slot: 1 })), 14.0],
    ['C1 rum ends 0:15.5', () => firstT(log, is('pour_end', { slot: 1 })), 15.5],
    ['C1 cola 0:15.8', () => firstT(log, is('pour_start', { slot: 6 })), 15.8],
    ['C1 garnish 0:19.1', () => firstT(log, is('garnish', { cid: 'c1' })), 19.1],
    ['C1 last pour released 0:19.4', () => firstT(log, is('slide', { cid: 'c1' })), 19.4],
    ['C2 build 0:31', () => firstT(log, is('vessel_set', { cid: 'c2' })), 31],
    ['C2 serve 0:37', () => firstT(log, is('serve', { cid: 'c2' })), 37],
    ['C1 leaves 0:39', () => firstT(log, is('leave', { cid: 'c1' })), 39],
    ['valets first build 0:42', () => firstT(log, is('vessel_set', { cid: 'valets' })), 42.5],
    ['valets served 0:51', () => log.filter(is('slide', { cid: 'valets' }))[1]?.t ?? NaN, 51.5],
    ['C2 left 0:57', () => firstT(log, is('leave', { cid: 'c2' })), 57],
    ['valet_hook 1:00.1', () => firstT(log, is('cue', { cue: 'valet_hook', state: 'start' })), 60.1],
    ['valet_hook ends 1:06.9', () => firstT(log, is('cue', { cue: 'valet_hook', state: 'end' })), 66.9],
    ['C3 served 1:07', () => firstT(log, is('serve', { cid: 'c3' })), 67],
    ['exchange ends 1:21.0', () => firstT(log, is('cue', { cue: 'valet_exchange', state: 'end' })), 81.0],
    ['C4 served (pour through) 1:17', () => firstT(log, is('serve', { cid: 'c4' })), 77],
    ['C4 Same again (serve + 2.0)', () => lineStart('c4', 'Same again.'), 78.9],
    ['Lalo daiquiri 2:20.6', () => firstT(log, is('cue', { cue: 'lalo_daiquiri', state: 'start' })), 140.6],
    ['tin set 2:20.7', () => firstT(log, is('vessel_set', { cid: 'c6' })), 140.7],
    ['daiquiri rum 2:21.5', () => firstT(log, (e) => e.type === 'pour_start' && e.t > 140), 141.5],
    ['third pour lands 2:25.4', () => firstT(log, is('method_ready')), 145.4],
    ['shake 2:26.0', () => firstT(log, is('shake_start')), 146.0],
    ['shake release 2:27.2', () => firstT(log, is('shake_end')), 147.2],
    ['strain ends 2:27.6', () => firstT(log, is('slide', { cid: 'c6' })), 147.6],
    ['verdict 2:28.1', () => firstT(log, is('cue', { cue: 'lalo_verdict', state: 'start' })), 148.1],
    ['C6 question 2:32.0', () => firstT(log, is('cue', { cue: 'c6_question', state: 'start' })), 152.0],
    ['options 2:33.9', () => firstT(log, is('options', { on: true })), 153.9],
    ['C6 leaves max(2:55, reply + 6)', () => firstT(log, is('leave', { cid: 'c6' })), 175],
    ['valets leave 3:40', () => firstT(log, is('cue', { cue: 'valets_leave', state: 'start' })), 220],
    ['last call 4:30', () => firstT(log, is('cue', { cue: 'lalo_last_call', state: 'start' })), 270],
    ['close 5:00', () => firstT(log, is('phase', { phase: 'close' })), 300],
    ['Vidal enters c+2.0', () => firstT(log, is('close', { step: 'vidal' })), 302],
    ['register live c+7.7', () => firstT(log, is('close', { step: 'register' })), 307.7],
  ];
  for (const [name, get, want] of approx) {
    it(name, () => expect(Math.abs(get() - want)).toBeLessThanOrEqual(0.5));
  }

  it('fixed clock times are exact', () => {
    expect(firstT(log, is('arrive', { cid: 'c1' }))).toBeCloseTo(10, 6);
    expect(lineStart('c1', 'Cuba')).toBeCloseTo(11, 6);
    expect(firstT(log, is('order', { cid: 'c1' }))).toBeCloseTo(12.64, 6);
    expect(lineStart('lalo', 'Nuevo.')).toBeCloseTo(1, 6);
    expect(lineStart('lalo', 'Use the other knife.')).toBeCloseTo(7, 6);
    expect(firstT(log, is('order', { cid: 'c6' }))).toBeCloseTo(140.11, 6);
  });

  it('every customer is served, nobody walks out, the slip says Good.', () => {
    expect(log.filter(is('walkout'))).toHaveLength(0);
    // 15 drinks on arrival, and three "One more." orders (c8, c10, c12).
    expect(sim.drinksOrdered).toBe(19);
    expect(log.filter((e) => e.type === 'serve' && !e.byLalo)).toHaveLength(19);
    expect(sim.close?.slipText).toBe('Good.');
    expect(sim.close?.done).toBe(true);
  });

  it('the repeat plays in its window (3:12)', () => {
    expect(firstT(log, is('cue', { cue: 'valet_repeat', state: 'start' }))).toBeCloseTo(192, 1);
  });
});

describe('the exchange (check 2)', () => {
  const { sim, log } = run(PLANS['listen']);
  const T = firstT(log, is('cue', { cue: 'valet_exchange', state: 'start' }));

  it("starts at C4's bark end, 1:10.1 ± 0.2", () => {
    expect(T).toBeCloseTo(firstT(log, is('order', { cid: 'c4' })), 6);
    expect(Math.abs(T - 70.1)).toBeLessThanOrEqual(0.2);
  });

  it('word timings match the spec within 20 ms', () => {
    const utt = (id: string) => sim.utterances.find((u) => u.knot === 'valet_exchange' && u.lineId === id)!;
    const word = (id: string, w: string) => utt(id).words.find((x) => x.text.replace(/[^\w']/g, '') === w)!;
    const rows: Array<[number, number]> = [
      [utt('L1').start - T, 0.0],
      [utt('L1').end - T, 2.63],
      [utt('L2').start - T, 3.03],
      [utt('L2').end - T, 5.63],
      [word('L2', 'Lincoln').mid - T, 3.98],
      [word('L2', 'Thursday').mid - T, 5.09],
      [utt('L3').start - T, 6.03],
      [utt('L3').end - T, 7.52],
      [utt('L4').start - T, 7.92],
      [utt('L4').end - T, 10.9],
      [word('L4', 'Wilmer').mid - T, 8.11],
      [word('L4', 'not').mid - T, 9.98],
    ];
    for (const [got, want] of rows) expect(Math.abs(got - want)).toBeLessThanOrEqual(0.02);
  });

  it('listening through captures every anchor and sets heard_valets', () => {
    expect(sim.flags['heard_valets']).toBe(true);
    for (const a of ['gray_lincoln', 'thu', 'wilmer']) expect(sim.heardAnchors.has(a)).toBe(true);
    expect(sim.candidates().map((c) => c.anchor)).toEqual(['wilmer', null]);
  });
});

describe('the stake (check 3)', () => {
  const stakeOf = (plan: Partial<BotPlan>) => {
    const { sim, log } = run(plan, 120);
    return { stake: sim.stake!, sim, log };
  };

  it('pour-through gets the reorder', () => {
    const { stake, sim } = stakeOf(PLANS['reference']!);
    expect(stake.cid).toBe('c4');
    expect(stake.reordered).toBe(true);
    expect(sim.flags['heard_valets']).not.toBe(true);
    expect(sim.customer('c4')!.orders).toHaveLength(2);
  });

  it('listen-through loses the second drink', () => {
    const { stake, sim, log } = stakeOf(PLANS['listen']!);
    expect(stake.reordered).toBe(false);
    expect(sim.customer('c4')!.orders).toHaveLength(1);
    // Earliest serve ≥ T + 16.8.
    expect(firstT(log, is('serve', { cid: 'c4' })) - stake.T).toBeGreaterThanOrEqual(16.7);
    // Listening costs patience: about 54% left at the serve (Neutral before the quality shift).
    const c4 = sim.customer('c4')!;
    expect(c4.patience / c4.patienceMax).toBeGreaterThan(0.45);
    expect(c4.patience / c4.patienceMax).toBeLessThan(0.6);
  });

  it('listening to L2 only can be free (What and When, no Who)', () => {
    const { stake, sim, log } = stakeOf(PLANS['listen_l2']!);
    expect(stake.reordered).toBe(true);
    expect(Math.abs(firstT(log, is('serve', { cid: 'c4' })) - stake.T - 9.4)).toBeLessThanOrEqual(0.5);
    expect(sim.heardAnchors.has('gray_lincoln')).toBe(true);
    expect(sim.heardAnchors.has('thu')).toBe(true);
    expect(sim.heardAnchors.has('wilmer')).toBe(false);
  });

  it('pouring first then listening to L4 gets both the drink and the Who', () => {
    const { stake, sim } = stakeOf(PLANS['listen_l4']!);
    expect(stake.reordered).toBe(true);
    expect(sim.flags['heard_valets']).toBe(true);
    expect(sim.heardAnchors.has('gray_lincoln')).toBe(false);
  });
});

describe('held-back intents (check 5)', () => {
  it('do nothing', () => {
    const plain = run({}, 200);
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim);
    for (let t = 0; t < 200; t += 3.7) {
      for (const type of HELD_BACK) bot.intent({ type, t } as Intent);
    }
    bot.runUntil(200);
    const strip = (log: SimEvent[]) => JSON.stringify(log);
    expect(strip(bot.log)).toBe(strip(plain.log));
  });
});

describe('chalk and HANDS BUSY (check 6)', () => {
  it('HANDS BUSY shows once, and never again on a later run with the taught state', () => {
    const a = run(PLANS['listen'], 200);
    const on = a.log.filter(is('chalk', { id: 'hands_busy', on: true }));
    expect(on).toHaveLength(1);
    const off = a.log.filter(is('chalk', { id: 'hands_busy', on: false }));
    expect(off[0]!.t - on[0]!.t).toBeCloseTo(2.0, 6);
    const taught = [...a.sim.taught];
    expect(taught).toContain('hands_busy');
    const b = run(PLANS['listen'], 200, taught);
    expect(b.log.filter(is('chalk', { id: 'hands_busy', on: true }))).toHaveLength(0);
  });

  it('the neighbour mark appears with the first garble word, hides when the pair settle, and is learned on the first capture', () => {
    const { log } = run(PLANS['listen'], 120);
    const hook = firstT(log, is('cue', { cue: 'valet_hook', state: 'start' }));
    expect(firstT(log, is('chalk', { id: 'neighbour', on: true }))).toBeCloseTo(hook, 6);
    // The mark never invites a hold on two silent men: it goes when they settle.
    const settled = firstT(log, is('settled', { channel: 's3', on: true }));
    expect(firstT(log, is('chalk', { id: 'neighbour', on: false }))).toBeCloseTo(settled, 6);
    const cap = firstT(log, (e) => e.type === 'word' && e.viaListen);
    // It is back with the exchange's first unheard word, and learned at the first capture.
    expect(firstT(log, is('taught', { id: 'neighbour' }))).toBeCloseTo(cap, 6);
    const offs = log.filter(is('chalk', { id: 'neighbour', on: false }));
    expect(offs[offs.length - 1]?.t).toBeCloseTo(cap, 6);
  });

  it('a pour while Listen is held is refused with a clunk; Listen mid-pour judges the pour', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { pours: false });
    bot.runUntil(13.3);
    bot.intent({ type: 'pour_start', slot: 1, t: 13.4 });
    bot.intent({ type: 'listen_start', channel: null, t: 14.0 });
    bot.intent({ type: 'pour_end', slot: 1, t: 14.5 });
    bot.intent({ type: 'pour_start', slot: 6, t: 14.6 });
    bot.intent({ type: 'listen_end', t: 15 });
    bot.runUntil(16);
    const end = first(bot.log, is('pour_end', { slot: 1 }))!;
    expect(end.t).toBeCloseTo(14.0, 6);
    expect(first(bot.log, is('refused', { reason: 'listen', slot: 6 }))).toBeTruthy();
  });

  it('a pour with no glass is a soft tick, not a clunk', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { pours: false });
    bot.intent({ type: 'pour_start', slot: 1, t: 5 });
    bot.runUntil(6);
    expect(first(bot.log, is('refused', { reason: 'no_glass' }))).toBeTruthy();
    expect(first(bot.log, is('chalk', { id: 'hands_busy' }))).toBeFalsy();
  });

  it('Listen during a shake abandons it', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim);
    bot.runUntil(145.9);
    expect(sim.shake).not.toBeNull();
    bot.intent({ type: 'listen_start', channel: null, t: 146.0 });
    bot.intent({ type: 'listen_end', t: 146.2 });
    bot.runUntil(146.3);
    expect(first(bot.log, is('shake_abandon'))).toBeTruthy();
    expect(sim.build?.methodReady).toBe(true);
  });
});

describe('edge cases', () => {
  it('wrong bottle: Lalo dumps 0.6 s after the release, Wili re-sets 0.6 s later', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { pours: false });
    bot.runUntil(13.5);
    bot.intent({ type: 'pour_start', slot: 2, t: 13.5 });
    bot.intent({ type: 'pour_end', slot: 2, t: 15.0 });
    bot.runUntil(17);
    expect(firstT(bot.log, is('dump'))).toBeCloseTo(15.6, 6);
    expect(bot.log.filter(is('vessel_set', { cid: 'c1' }))[1]!.t).toBeCloseTo(16.2, 6);
  });

  it('fill before spirit is Wrong and dumped', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { pours: false });
    bot.runUntil(13.5);
    bot.intent({ type: 'pour_start', slot: 6, t: 13.5 });
    bot.intent({ type: 'pour_end', slot: 6, t: 17.1 });
    bot.runUntil(18);
    expect(first(bot.log, is('pour_end', { slot: 6, wrong: true }))).toBeTruthy();
    expect(first(bot.log, is('dump'))).toBeTruthy();
  });

  it('a hold auto-releases as a Miss at the Good window + 0.30 s', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { pours: false });
    bot.runUntil(13.5);
    bot.intent({ type: 'pour_start', slot: 1, t: 13.5 });
    bot.runUntil(20);
    const e = first(bot.log, is('pour_end', { slot: 1 }))!;
    expect(e.t - 13.5).toBeCloseTo(2.02 + 0.3, 6);
    expect(e).toMatchObject({ grade: 'miss', auto: true });
  });

  it('the player who never pours: walkouts, Lalo serves the valets, the hook still plays, slip Fine.', () => {
    const { sim, log } = run(PLANS['idle']);
    expect(log.filter(is('walkout')).length).toBeGreaterThan(0);
    const lalo = log.filter((e) => e.type === 'line_start' && sim.utterances.find((u) => u.id === e.utt)?.knot === 'lalo_walkout');
    expect(lalo).toHaveLength(1);
    expect(first(log, is('lalo_serves', { cid: 'valets' }))).toBeTruthy();
    expect(first(log, is('cue', { cue: 'valet_hook', state: 'start' }))).toBeTruthy();
    expect(first(log, is('cue', { cue: 'valet_exchange', state: 'start' }))).toBeTruthy();
    // A tourist in a wave walks after ≈ 41.6 s.
    const c3order = firstT(log, is('order', { cid: 'c3' }));
    expect(firstT(log, is('walkout', { cid: 'c3' })) - c3order).toBeCloseTo(52 / 1.25, 1);
    expect(sim.close?.slipText).toBe('Fine.');
    expect(sim.candidates()).toHaveLength(1);
    expect(sim.flags['heard_valets']).not.toBe(true);
  });
});

describe('close (check 7)', () => {
  it('needs exactly three taps plus one pick; out-of-order taps do nothing; the tape is optional', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, { closes: false });
    bot.runUntil(300.5);
    let t = 300.6;
    const tap = (target: 'register' | 'tip_jar' | 'tape' | 'napkin_slot') => bot.intent({ type: 'close_tap', target, t: (t += 0.05) });
    // Too early and out of order.
    tap('tip_jar');
    tap('napkin_slot');
    tap('register');
    bot.runUntil(t + 0.1);
    expect(sim.close?.step).toBe('house');
    bot.runUntil(308);
    expect(sim.close?.step).toBe('register');
    t = 308;
    tap('tip_jar');
    tap('register');
    bot.runUntil(312);
    expect(sim.close?.step).toBe('jar');
    t = 312;
    tap('tip_jar');
    bot.runUntil(315);
    expect(sim.close?.step).toBe('napkin');
    t = 315;
    tap('napkin_slot');
    bot.runUntil(315.5);
    expect(sim.close?.step).toBe('list');
    bot.intent({ type: 'candidate', index: 0, t: 315.6 });
    bot.runUntil(330);
    expect(sim.close?.done).toBe(true);
    // This player never listened, so the list holds only the blank row.
    expect(sim.flags['n1.napkin_who']).toBe('blank');
    expect(sim.flags['noticed_register']).toBeUndefined();
  });

  it('the tape tap sets noticed_register and writes the door count note', () => {
    const { sim } = run({ tearTape: true });
    expect(sim.flags['noticed_register']).toBe(true);
    expect(sim.notes.map((n) => n.id)).toEqual(['door_count']);
  });

  it('the slip never says "See me."', () => {
    for (const plan of Object.values(PLANS)) {
      const { sim } = run(plan);
      expect(['Good.', 'Fine.']).toContain(sim.close?.slipText);
    }
    expect(JSON.stringify(bundle.nights['n1'])).not.toContain('See me');
  });

  it('the notepad line', () => {
    const { sim } = run();
    expect(sim.notepad()).toBe('Tue 4 Sep. Poured for 15. Door sheet 212. Register 6,200.');
  });
});

describe('determinism', () => {
  it('the same player gives the same night at 120, 60 and 30 Hz steps', () => {
    const key = (log: SimEvent[]) => JSON.stringify(log.filter((e) => e.type !== 'phase').map((e) => [e.type, e.t.toFixed(6)]));
    const ref = key(run({}, 200).log);
    for (const dt of [1 / 60, 1 / 30]) {
      const sim = new Shift(bundle);
      const bot = new BotRunner(sim, {}, dt);
      bot.runUntil(200);
      expect(key(bot.log)).toBe(ref);
    }
  });
});
