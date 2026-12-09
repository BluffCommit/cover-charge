// The prologue, headless, from the committed bundle: the scene sim on the ink runner.
// The checks read ids, stances and timings from the content; no line is quoted here.
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import chunkJson from '../../content-dist/ink/prologue.json';
import { BundleSchema, InkChunkSchema, type Bundle, type InkChunk } from '../../src/content-runtime/schema';
import { countWords } from '../../src/content-runtime/text';
import { CELL_KEYS, Scene, type SceneEvent, type SceneIntent } from '../../src/sim/scene';
import { SceneBot, playScene, type ScenePlan } from '../../src/sim/bots';
import { cellAt } from '../../src/input/scene-input';
import { sceneLayout } from '../../src/layout/scene-boxes';
import { chunkFile } from '../../src/content-runtime/verify';
import { build } from './fixtures';

const bundle = BundleSchema.parse(bundleJson);
const chunk = InkChunkSchema.parse(chunkJson);
const P = bundle.tuning.prologue;
const knot = (bundle.prologue as { knot: string }).knot;
const scene = () => new Scene(bundle, chunk, knot);
const play = (plan: Partial<ScenePlan> = {}, dt?: number) => {
  const s = scene();
  const log = playScene(s, plan, dt);
  return { s, log };
};
const of = <T extends SceneEvent['type']>(log: SceneEvent[], type: T) => log.filter((e): e is Extract<SceneEvent, { type: T }> => e.type === type);
/** Step until a predicate holds (or 120 s pass). */
const until = (s: Scene, pred: () => boolean, intents: SceneIntent[] = []) => {
  const log: SceneEvent[] = [];
  let queue = [...intents];
  for (let i = 0; i < 120 * 60 && (queue.length > 0 || !pred()); i++) {
    // As the app does: an intent is handed over in the step its time falls in.
    const tEnd = s.now + 1 / 60;
    const due = queue.filter((q) => q.t <= tEnd);
    queue = queue.filter((q) => q.t > tEnd);
    log.push(...s.step(1 / 60, due));
  }
  expect(pred()).toBe(true);
  return log;
};

describe('the prologue plays from the bundle', () => {
  it('opens under its date card and ends on its own', () => {
    const s = scene();
    expect(s.now).toBeCloseTo(-(P.card + P.fade), 9);
    expect(bundle.strings.prologue.dateCard.length).toBeGreaterThan(0);
    const { s: done, log } = play();
    expect(log[0]).toMatchObject({ type: 'card', on: true });
    expect(log.find((e) => e.type === 'card' && !e.on)?.t).toBeCloseTo(0, 9);
    expect(log[log.length - 1]?.type).toBe('end');
    expect(done.done).toBe(true);
    expect(done.signed).toBe(true);
  });

  it('the reference player turns the photo, answers, signs, and leaves a result', () => {
    const { s } = play({ name: 'Ana', f: true });
    const r = s.result();
    expect(r).toMatchObject({ knot, name: 'Ana', f: true });
    expect(r.background).toBe(P.bag.background['deflect']);
    expect(r.events).toEqual(['pro_bag_facedown', 'pro_bag_answered']);
    // Every event the scene raised has a row in the shipped events table.
    for (const e of r.events) expect(bundle.season.events[e]).toBeDefined();
    for (const f of Object.keys(r.flags)) expect(bundle.season.flags).toContain(f);
  });

  it('every speaker has an on-screen tag, and every prop act is played', () => {
    const { s } = play();
    for (const u of s.utterances) expect(bundle.strings.prologue.speakers[u.speaker], u.speaker).toBeDefined();
    const acts = new Set(s.acts.map((a) => a.id));
    for (const verbs of Object.values(P.props)) for (const act of Object.values(verbs)) expect(acts.has(act), act).toBe(true);
  });

  it('stays inside 250 on-screen words on every route through it', () => {
    let longest = 0;
    for (const act of [true, false]) {
      for (const answer of [0, 1, 2, 3, null]) {
        for (const option of [0, null]) {
          const s = scene();
          const bot = new SceneBot(s, { act, answer, option });
          let words = 0;
          const seen = new Set<string>();
          while (!s.done) {
            bot.runUntil(s.now + 0.25);
            const o = s.options;
            if (o && !seen.has(`${o.shownAt}`)) {
              seen.add(`${o.shownAt}`);
              for (const c of o.cells) words += countWords(c.text);
            }
          }
          words += s.utterances.reduce((n, u) => n + u.words.length, 0);
          longest = Math.max(longest, words);
        }
      }
    }
    expect(longest).toBeGreaterThan(20);
    expect(longest).toBeLessThanOrEqual(250);
    expect(longest).toBeLessThanOrEqual(P.wordBudget);
    // The build's stored count is the same longest route.
    expect(chunk.words[knot]).toBe(longest);
  });
});

describe('the bag strip sets the background', () => {
  it('is four cells on J K L ; with no silence cell and no timer drawn', () => {
    const s = scene();
    until(s, () => !!s.options?.bag);
    const o = s.options as NonNullable<Scene['options']>;
    expect(o.cells.map((c) => c.key)).toEqual([...CELL_KEYS]);
    expect(o.cells.some((c) => c.silence)).toBe(false);
    expect(o.timer).toBe(false);
    expect(o.until - o.shownAt).toBeCloseTo(P.bagTimeout, 9);
    expect(o.cells.map((c) => c.stance)).toEqual(['deflect', 'warm', 'flat', 'redirect']);
  });

  it('each answer maps through tuning to its background; saying nothing is the silence row', () => {
    for (const [i, stance] of (['deflect', 'warm', 'flat', 'redirect'] as const).entries()) {
      const { s, log } = play({ answer: i });
      expect(s.background, stance).toBe(P.bag.background[stance]);
      expect(of(log, 'background')).toHaveLength(1);
      expect(bundle.tuning.backgrounds[s.background as string]).toBeDefined();
    }
    const { s, log } = play({ answer: null });
    expect(s.background).toBe(P.bag.background['silence']);
    const strip = of(log, 'option_pick').find((e) => e.silence && log.some((b) => b.type === 'background' && b.t === e.t));
    expect(strip?.cell).toBeNull();
  });

  it('times out into silence at exactly 20 s, and the other strips at 6', () => {
    const { log } = play({ act: false, answer: null, option: null });
    const shown = of(log, 'options').filter((e) => e.on).map((e) => e.t);
    const picked = of(log, 'option_pick').map((e) => e.t);
    expect(shown).toHaveLength(3);
    expect(picked.map((t, i) => t - (shown[i] as number))).toEqual([P.stripTimeout, P.bagTimeout, P.stripTimeout].map((n) => expect.closeTo(n, 9)));
    expect(P.bagTimeout).toBe(20);
    expect(of(log, 'option_pick').every((e) => e.silence && e.stance === 'silence')).toBe(true);
  });
});

describe('things to do are held', () => {
  const atPhoto = () => {
    const s = scene();
    until(s, () => !!s.options);
    expect(s.options?.hold).toBe(true);
    expect(s.options?.cells).toHaveLength(1);
    return s;
  };

  it('holding for the hold time turns the photo; the notebook comes out', () => {
    const s = atPhoto();
    const t0 = s.now;
    const log = until(s, () => !s.options?.hold, [{ type: 'hold_start', target: 'option', t: t0 }]);
    const pick = of(log, 'option_pick')[0];
    expect(pick?.t).toBeCloseTo(t0 + P.holdSec, 9);
    expect(s.did(P.props['photo']?.['down'] as string)).toBeCloseTo(t0 + P.holdSec, 9);
    until(s, () => s.events.includes('pro_bag_facedown'));
  });

  it('letting go early is not doing it, and a tap is not a hold', () => {
    const s = atPhoto();
    const t0 = s.now;
    s.step(0, [{ type: 'option', index: 0, t: t0 }]);
    expect(s.options?.hold).toBe(true);
    s.step(P.holdSec + 0.2, [
      { type: 'hold_start', target: 'option', t: t0 },
      { type: 'hold_end', t: t0 + P.holdSec - 0.05 },
    ]);
    expect(s.options?.hold).toBe(true);
    expect(s.did(P.props['photo']?.['down'] as string)).toBeNull();
    expect(s.holdProgress()).toBe(0);
  });

  it('leaving the photo alone is a choice: the strip times out and nothing is turned', () => {
    const { s } = play({ act: false });
    expect(s.events).toEqual(['pro_bag_answered']);
    expect(s.did(P.props['photo']?.['down'] as string)).toBeNull();
    // What follows from turning it never plays.
    expect(s.did(P.props['photo']?.['look'] as string)).toBeNull();
    expect(play({ act: true }).s.did(P.props['photo']?.['look'] as string)).not.toBeNull();
  });
});

describe('the signature', () => {
  const atLetter = () => {
    const s = scene();
    const bot = new SceneBot(s, {});
    while (!s.wait) bot.runUntil(s.now + 0.1);
    // The scripted player would sign; this test signs by hand.
    const fresh = scene();
    const b2 = new SceneBot(fresh, {});
    b2.runUntil(s.wait.since - 0.001);
    until(fresh, () => !!fresh.wait);
    return fresh;
  };

  it('waits as long as it takes: nothing times out at the letter', () => {
    const s = atLetter();
    const n = s.utterances.length;
    s.step(600);
    expect(s.wait?.target).toBe('letter');
    expect(s.utterances).toHaveLength(n);
    expect(s.done).toBe(false);
  });

  it('refuses a signature with no name on the letter', () => {
    const s = atLetter();
    const log = s.step(1, [{ type: 'hold_start', target: 'letter', t: s.now }]);
    expect(of(log, 'refused')).toHaveLength(1);
    expect(s.hold).toBeNull();
    expect(s.signed).toBe(false);
  });

  it('takes the name and the salutation, then a hold signs it', () => {
    const s = atLetter();
    const t0 = s.now;
    const log = until(s, () => s.signed, [
      { type: 'identity', name: '  Ana   María de la Concepción  ', f: true, t: t0 },
      { type: 'hold_start', target: 'letter', t: t0 + 0.1 },
    ]);
    expect([...s.name].length).toBeLessThanOrEqual(P.nameMax);
    expect(s.name).toBe([...'Ana María de la Concepción'].slice(0, P.nameMax).join(''));
    expect(s.f).toBe(true);
    expect(of(log, 'signed')[0]).toMatchObject({ t: expect.closeTo(t0 + 0.1 + P.holdSec, 9) as number, f: true });
    // Signed is signed: the letter does not change afterwards.
    s.step(0.1, [{ type: 'identity', name: 'Someone Else', f: false, t: s.now }]);
    expect(s.f).toBe(true);
    expect(s.name.startsWith('Ana')).toBe(true);
    until(s, () => s.done);
  });

  it('a hold let go early does not sign', () => {
    const s = atLetter();
    const t0 = s.now;
    s.step(2, [
      { type: 'identity', name: 'Sam', f: false, t: t0 },
      { type: 'hold_start', target: 'letter', t: t0 + 0.1 },
      { type: 'hold_end', t: t0 + 0.1 + P.holdSec / 2 },
    ]);
    expect(s.signed).toBe(false);
    expect(s.wait?.target).toBe('letter');
  });
});

describe('the story reads state through test()', () => {
  it('a flag set at a strip changes what plays after the signature', () => {
    const asked = play({ option: 0 });
    const quiet = play({ option: null });
    expect(asked.s.flags['asked_paper']).toBe(true);
    expect(quiet.s.flags['asked_paper']).toBeUndefined();
    expect(asked.s.tells.length).toBe(quiet.s.tells.length + 1);
    expect(of(asked.log, 'flag')).toEqual([expect.objectContaining({ name: 'asked_paper', value: true })]);
  });

  it('passes tags it has no asset for as events and keeps going', () => {
    const { log } = play();
    expect(of(log, 'sfx').length).toBeGreaterThan(0);
    expect(of(log, 'voice').length).toBeGreaterThan(0);
    expect(of(log, 'expr').length).toBeGreaterThan(0);
  });
});

describe('the scene clock', () => {
  it('fires every timer at its own time whatever the step size', () => {
    const shape = (log: SceneEvent[]) => log.map((e) => `${e.t.toFixed(6)} ${e.type}`);
    const a = shape(play({}, 1 / 60).log);
    expect(shape(play({}, 1 / 30).log)).toEqual(a);
    expect(shape(play({}, 0.1).log)).toEqual(a);
  });

  it('speaks on the bar\'s speech clock: an inline beat is the short pause, a bare one the long', () => {
    const { s } = play();
    const bare = s.utterances.filter((u) => u.words.length === 0);
    expect(bare.length).toBeGreaterThan(3);
    for (const u of bare) expect(u.end - u.start).toBeCloseTo(P.bareBeat, 9);
    const mine = s.utterances.find((u) => u.speaker === 'you' && u.words.length > 0) as NonNullable<(typeof s.utterances)[number]>;
    // The player's answer opens on a beat.
    expect((mine.words[0] as { start: number }).start - mine.start).toBeCloseTo(P.beat, 9);
    for (const u of s.utterances) for (const w of u.words) expect(w.end - w.start).toBeGreaterThan(0);
  });
});

describe('the prologue on each layout: every cell can be reached where it is drawn', () => {
  const layouts = [
    { name: 'desktop', L: sceneLayout(640, 360, false) },
    { name: 'phone 640', L: sceneLayout(360, 640, true) },
    { name: 'phone 780', L: sceneLayout(360, 780, true) },
  ];
  for (const { name, L } of layouts) {
    it(`${name}: the boxes sit on the canvas, and a pointer plays the whole scene`, () => {
      const inside = (b: { x: number; y: number; w: number; h: number }) => b.x >= 0 && b.y >= 0 && b.x + b.w <= L.W && b.y + b.h <= L.H;
      for (const b of [L.photo, L.letter, L.notebook, L.cup, L.paper, L.dear, L.sign, ...L.cells]) expect(inside(b), JSON.stringify(b)).toBe(true);
      // Touch targets on the phone are at least 44 px high.
      if (L.phone) for (const b of [...L.cells, L.sign]) expect(b.h).toBeGreaterThanOrEqual(44);
      // The cells never cover each other or the things on the table.
      const hit = (a: typeof L.photo, b: typeof L.photo) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      L.cells.forEach((a, i) => L.cells.forEach((b, j) => i < j && expect(hit(a, b)).toBe(false)));
      for (const c of L.cells) for (const prop of [L.photo, L.letter, L.notebook]) expect(hit(c, prop)).toBe(false);

      const s = scene();
      const centre = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
      let strips = 0;
      for (let guard = 0; guard < 200 && !s.done; guard++) {
        s.step(0.25);
        const o = s.options;
        if (o && !s.hold) {
          strips++;
          // Aim at where the wanted cell is drawn; the hit test must give that cell back.
          const want = o.hold ? 0 : o.bag ? 2 : o.cells.length - 1;
          const cell = o.cells[want] as (typeof o.cells)[number];
          const p = centre(L.cells[cell.silence ? L.cells.length - 1 : want] as typeof L.photo);
          expect(cellAt(s, L, p.x, p.y)).toBe(want);
          s.step(0, [o.hold ? { type: 'hold_start', target: 'option', t: s.now } : { type: 'option', index: cellAt(s, L, p.x, p.y), t: s.now }]);
        }
        if (s.wait && !s.hold && !s.signed) {
          s.step(0, [
            { type: 'identity', name: 'Sam', f: false, t: s.now },
            { type: 'hold_start', target: s.wait.target, t: s.now },
          ]);
        }
      }
      expect(s.done).toBe(true);
      expect(strips).toBe(3);
      expect(s.background).toBe(P.bag.background['flat']);
    });
  }
});

describe('a scene from the synthetic fixture', () => {
  const out = build();
  const fx = out.bundle as Bundle;
  const fxChunk = JSON.parse(out.files[chunkFile('prologue')] as string) as InkChunk;

  it('resolves gendered words from the salutation and keeps bracketed text as written', () => {
    const last = (f: boolean) => {
      const s = new Scene(fx, fxChunk, 'fx_scene');
      playScene(s, { f });
      return (s.utterances[s.utterances.length - 1] as { text: string }).text;
    };
    expect(last(false)).toBe('[A last line, sir.]');
    expect(last(true)).toBe('[A last line, madam.]');
  });

  it('plays the fixture\'s own shape: a hold, the four-cell strip, a strip, a signature', () => {
    const s = new Scene(fx, fxChunk, 'fx_scene');
    const log = playScene(s, { answer: 3 });
    expect(s.done).toBe(true);
    expect(s.background).toBe('bg_d');
    expect(s.events).toEqual(['ev_a']);
    expect(s.flags).toEqual({ flag_out_a: true });
    expect(of(log, 'option_pick').map((e) => e.stance)).toEqual([null, 'redirect', 'flat']);
  });
});
