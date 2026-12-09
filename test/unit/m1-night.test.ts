// Night one with a bartender behind it: what the prologue hands the shift, and what the
// shift hands back. Headless, from the committed bundle; the scripted players of bots.ts.
// With no background given the shift is the baseline night (n1.test.ts holds its timings).
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import chunkJson from '../../content-dist/ink/prologue.json';
import { BundleSchema, InkChunkSchema } from '../../src/content-runtime/schema';
import { Shift, type ShiftOptions } from '../../src/sim/shift';
import { Scene } from '../../src/sim/scene';
import { BotRunner, PLANS, playScene, type BotPlan } from '../../src/sim/bots';
import type { SimEvent } from '../../src/sim/types';
import { parseSave, saveFromScene, saveWithNight } from '../../src/app/save';

const bundle = BundleSchema.parse(bundleJson);
const chunk = InkChunkSchema.parse(chunkJson);
const night = bundle.nights['n1'] as NonNullable<(typeof bundle.nights)[string]>;
const T = bundle.tuning;
const MARK = night.marks?.firstGood as string;
const echo = bundle.season.echoes.find((e) => e.flag === MARK) as (typeof bundle.season.echoes)[number];

function run(opts: ShiftOptions = {}, plan: Partial<BotPlan> = {}, until = 420) {
  const sim = new Shift(bundle, opts);
  const bot = new BotRunner(sim, plan);
  bot.runUntil(until);
  return { sim, log: bot.log };
}
const of = <K extends SimEvent['type']>(log: SimEvent[], type: K) => log.filter((e): e is Extract<SimEvent, { type: K }> => e.type === type);
const shape = (log: SimEvent[]) => log.map((e) => `${e.t.toFixed(6)} ${e.type}`);

describe('the baseline night is untouched', () => {
  const base = run();

  it('no background: the onboarding band, no echo, the same night twice', () => {
    expect(base.sim.background).toBeNull();
    expect(base.sim.bandMult).toBe(T.onboarding.bandMult);
    expect(of(base.log, 'echo')).toHaveLength(0);
    expect(shape(run().log)).toEqual(shape(base.log));
  });

  it('a background whose band is 1 plays the same night, event for event', () => {
    const plain = Object.entries(T.backgrounds).find(([, b]) => b.bandMult === 1)?.[0] as string;
    const other = run({ background: plain, gender: 'm', name: 'Sam' });
    expect(other.sim.bandMult).toBe(T.onboarding.bandMult);
    // The mark is set either way; only a matching echo row speaks.
    expect(shape(other.log)).toEqual(shape(base.log));
  });
});

describe("the Pro's hands", () => {
  const pro = run({ background: 'pro' });
  const base = run();

  it('widens every band by the background row', () => {
    expect(T.backgrounds['pro']?.bandMult).toBeCloseTo(1.1, 9);
    expect(pro.sim.bandMult).toBeCloseTo(T.onboarding.bandMult * 1.1, 9);
    const a = new Shift(bundle, { background: 'pro' });
    const b = new Shift(bundle);
    // Both players are mid-pour on the same first drink.
    const ba = new BotRunner(a);
    const bb = new BotRunner(b);
    while (!a.pour && a.now < 60) ba.tick();
    bb.runUntil(a.now);
    expect(b.pour).not.toBeNull();
    const ma = a.meter();
    const mb = b.meter();
    expect(ma && mb).toBeTruthy();
    expect((ma as { perfect: number }).perfect).toBeCloseTo((mb as { perfect: number }).perfect * 1.1, 9);
    expect((ma as { target: number }).target).toBe((mb as { target: number }).target);
  });

  it('marks the first drink served on a pour judged Good or better, at that serve', () => {
    const flag = of(pro.log, 'flag').filter((e) => e.name === MARK);
    expect(flag).toHaveLength(1);
    const serve = of(pro.log, 'serve').find((e) => !e.byLalo);
    expect((flag[0] as { t: number }).t).toBe((serve as { t: number }).t);
    expect(pro.sim.flags[MARK]).toBe(true);
    // The same mark is set on the baseline night: it is the night's, not the background's.
    expect(of(base.log, 'flag').filter((e) => e.name === MARK)).toHaveLength(1);
  });

  it('Lalo says his one line half a second after that serve, once', () => {
    const t0 = (of(pro.log, 'flag').find((e) => e.name === MARK) as { t: number }).t;
    const said = pro.sim.utterances.filter((u) => u.knot === echo.bark);
    expect(said).toHaveLength(1);
    const u = said[0] as (typeof said)[number];
    expect(u.speaker).toBe(echo.speaker);
    expect(u.channel).toBe('staff');
    expect(u.bark).toBe(true);
    expect(u.words.length).toBeGreaterThan(0);
    expect(u.start).toBeGreaterThanOrEqual(t0 + T.echo.barkDelay - 1e-9);
    // Nothing else is on the staff channel then, so it is exactly the delay.
    expect(u.start).toBeCloseTo(t0 + T.echo.barkDelay, 9);
    expect(of(pro.log, 'echo')).toEqual([expect.objectContaining({ id: echo.id, t: u.start })]);
    // A bark: it is heard without listening, and it is outside the night's word count.
    expect(u.captured.every((c) => c === true)).toBe(true);
  });

  it('no other background hears it', () => {
    for (const bg of Object.keys(T.backgrounds).filter((b) => b !== 'pro')) {
      const other = run({ background: bg }, {}, 60);
      expect(other.sim.utterances.some((u) => u.knot === echo.bark), bg).toBe(false);
      expect(of(other.log, 'echo')).toHaveLength(0);
    }
  });

  it('a drink dumped and a drink Lalo pours do not set the mark', () => {
    const idle = run({ background: 'pro' }, PLANS['idle'], 120);
    expect(of(idle.log, 'serve').some((e) => e.byLalo)).toBe(true);
    expect(idle.sim.flags[MARK]).toBeUndefined();
    expect(idle.sim.utterances.some((u) => u.knot === echo.bark)).toBe(false);
  });

  it('the rest of the night still closes Good', () => {
    expect(of(pro.log, 'walkout')).toHaveLength(0);
    expect(pro.sim.close?.done).toBe(true);
    expect(pro.sim.close?.slipText).toBe(base.sim.close?.slipText);
    expect(of(pro.log, 'serve').filter((e) => !e.byLalo)).toHaveLength(of(base.log, 'serve').filter((e) => !e.byLalo).length);
  });
});

describe('what the content reads from the night', () => {
  it('served.<customer> is the grade of the last drink the player served them', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim);
    expect(sim.test("served.c1 == 'none'")).toBe(true);
    bot.runUntil(40);
    const serve = of(bot.log, 'serve').find((e) => e.cid === 'c1' && !e.byLalo) as Extract<SimEvent, { type: 'serve' }>;
    expect(sim.test(`served.c1 == '${serve.quality}'`)).toBe(true);
    expect(sim.test("served.c1 == 'none'")).toBe(false);
  });

  it("Lalo's pour is not a serve", () => {
    const { sim, log } = run({}, PLANS['idle'], 120);
    const byLalo = of(log, 'serve').find((e) => e.byLalo) as Extract<SimEvent, { type: 'serve' }>;
    expect(byLalo).toBeDefined();
    expect(sim.test(`served.${byLalo.cid} == 'none'`)).toBe(true);
  });

  it('background, player.f, the date and the phase', () => {
    const sim = new Shift(bundle, { background: 'watcher', gender: 'f' });
    expect(sim.test("background == 'watcher' and player.f")).toBe(true);
    expect(new Shift(bundle).test("background == 'none' and not player.f")).toBe(true);
    expect(sim.test(`date == ${night.date as string}`)).toBe(true);
    expect(sim.test('date < 1984-09-10')).toBe(true);
    new BotRunner(sim).runUntil(5);
    expect(sim.test("phase == 'open'")).toBe(true);
  });

  it('flags carried in from the prologue are there from the first line', () => {
    const sim = new Shift(bundle, { flags: { asked_paper: true } });
    expect(sim.test('flag.asked_paper')).toBe(true);
    expect(new Shift(bundle).test('flag.asked_paper')).toBe(false);
  });
});

describe('what the night files', () => {
  const nap = night.napkin;

  it("Vidal's line files its crumb when it has played", () => {
    const { sim, log } = run();
    const crumbs = of(log, 'crumb');
    expect(crumbs).toHaveLength(1);
    const id = (crumbs[0] as { id: string }).id;
    expect(bundle.season.crumbs[id]).toBeDefined();
    expect(sim.crumbs).toEqual([id]);
    const line = sim.utterances.find((u) => Math.abs(u.end - (crumbs[0] as { t: number }).t) < 1e-9 && u.knot === night.close.vidal);
    expect(line).toBeDefined();
    // Not before the close.
    expect((crumbs[0] as { t: number }).t).toBeGreaterThan(sim.endAt);
  });

  it('the napkin fills the Who: the pick is the report, and the season flag for it', () => {
    const { sim } = run({}, PLANS['listen']);
    const pick = sim.close?.pick as string;
    expect(nap.thread).toBeDefined();
    expect(Object.keys(nap.sets ?? {})).toContain(pick);
    expect(sim.result().report).toEqual({ [nap.thread as string]: { who: pick } });
    expect(sim.flags[(nap.sets as Record<string, string>)[pick] as string]).toBe(true);
    expect(sim.test(`report.${nap.thread as string}.who == '${pick}'`)).toBe(true);
    // The other candidate's flag stays unset.
    for (const [anchor, flag] of Object.entries(nap.sets ?? {})) if (anchor !== pick) expect(sim.flags[flag]).toBeUndefined();
  });

  it('a slot left blank files nobody', () => {
    const sim = new Shift(bundle);
    const bot = new BotRunner(sim, PLANS['listen']);
    while (sim.close?.step !== 'list' && sim.now < 420) bot.runUntil(sim.now + 0.05);
    const rows = sim.candidates();
    const blankRow = rows.findIndex((r) => r.anchor === null || r.anchor === undefined);
    expect(blankRow).toBeGreaterThanOrEqual(0);
    sim.step(0.05, [{ type: 'candidate', index: blankRow, t: sim.now }]);
    expect(sim.result().report[nap.thread as string]).toEqual({ who: 'none' });
    for (const flag of Object.values(nap.sets ?? {})) expect(sim.flags[flag]).toBeUndefined();
    expect(sim.test(`report.${nap.thread as string}.who == 'none'`)).toBe(true);
  });
});

describe('prologue to close, from the bundle', () => {
  const knot = (bundle.prologue as { knot: string }).knot;

  for (const [name, scenePlan, nightPlan] of [
    ['the reference players', {}, {}],
    ['a silent prologue and a listening night', { act: false, answer: null, option: null, f: true, name: 'Ana' }, PLANS['listen']],
    ['the warm answer', { answer: 1 }, {}],
  ] as const) {
    it(`${name}: the scene's result starts the night, and the night ends on its card`, () => {
      const scene = new Scene(bundle, chunk, knot);
      playScene(scene, scenePlan);
      expect(scene.done).toBe(true);
      const r = scene.result();
      let save = saveFromScene(r, bundle.hash);
      const { sim, log } = run({ background: r.background, gender: r.f ? 'f' : 'm', name: r.name, flags: save.flags }, nightPlan ?? {});
      expect(sim.close?.done).toBe(true);
      expect(of(log, 'walkout')).toHaveLength(0);
      expect(sim.drinksOrdered).toBeGreaterThan(10);
      expect(of(log, 'serve').filter((e) => !e.byLalo)).toHaveLength(sim.drinksOrdered);
      expect(sim.background).toBe(r.background);
      expect(sim.gender).toBe(r.f ? 'f' : 'm');
      // Only the Pro hears the tell.
      expect(sim.utterances.some((u) => u.knot === echo.bark)).toBe(r.background === 'pro');
      // The save holds the bartender and what the night filed, and reads back as itself.
      save = saveWithNight(save, sim.result());
      expect(save.nights['n1']?.crumbs).toEqual(sim.crumbs);
      expect(save.nights['n1']?.report).toEqual(sim.result().report);
      expect(save.flags).toEqual(r.flags);
      expect(parseSave(JSON.stringify(save))).toEqual(save);
    });
  }
});
