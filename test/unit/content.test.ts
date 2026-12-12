// Content: the schemas on the synthetic fixture, and the committed bundle
// (CI has no content source, so this is where content-dist/ is validated).
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import { compile, countWords, nightWords } from '../../src/content-runtime/compile';
import { BundleSchema } from '../../src/content-runtime/schema';
import { evalExpr, parseExpr } from '../../src/content-runtime/expr';
import { Shift } from '../../src/sim/shift';
import { BotRunner } from '../../src/sim/bots';

const raw = import.meta.glob('../fixtures/content/**/*.yaml', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const fixtureFiles = (): Record<string, string> =>
  Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.replace('../fixtures/content/', ''), v]));

describe('schema on the fixture', () => {
  const files = fixtureFiles();

  it('compiles', () => {
    const r = compile(files);
    expect(r.errors).toEqual([]);
    expect(r.bundle?.nights['n1']?.arrivals).toHaveLength(3);
    expect(r.bundle?.words['n1']).toBeGreaterThan(0);
  });

  it('runs headless start to close', () => {
    const r = compile(files);
    const sim = new Shift(r.bundle!);
    const bot = new BotRunner(sim, { option: 0, candidate: 0 });
    bot.runUntil(200);
    expect(sim.close?.done).toBe(true);
  });

  const broken: Array<[string, string, string, RegExp]> = [
    ['unknown recipe', 'nights/n1.yaml', 'order: [r_well], dwell: 5, bark: "[order one]"', /unknown recipe/],
    ['bad expression', 'nights/n1.yaml', "when: \"flag.fx_pair_served\"", /unknown name|unexpected/],
    ['fill not last', 'recipes.yaml', '      - { pour: b1, counts: 5 }\n      - { pour: b6, fill: true }', /fill must be the last/],
    ['unknown knot', 'nights/n1.yaml', 'knot: k_open }', /unknown knot/],
    ['anchor not in line', 'nights/n1.yaml', 'word: Name,', /anchor word/],
    ['extra key', 'tuning.yaml', 'pour:\n', /Unrecognized key|unrecognized/i],
    ['missing file', 'strings.yaml', '', /missing|expected object/i],
  ];
  const replacement: Record<string, string> = {
    'unknown recipe': 'order: [nope], dwell: 5, bark: "[order one]"',
    'bad expression': 'when: "fla.x == "',
    'fill not last': '      - { pour: b6, fill: true }\n      - { pour: b1, counts: 5 }',
    'unknown knot': 'knot: k_nope }',
    'anchor not in line': 'word: Nope,',
    'extra key': 'bogus: 1\npour:\n',
    'missing file': '',
  };
  for (const [name, file, find, want] of broken) {
    it(`rejects: ${name}`, () => {
      const f = { ...files };
      if (name === 'missing file') delete f[file];
      else f[file] = (f[file] as string).replace(find, replacement[name] as string);
      const r = compile(f);
      expect(r.bundle).toBeNull();
      expect(r.errors.join('\n')).toMatch(want);
    });
  }

  it('fails a night over its word budget', () => {
    const f = { ...files };
    f['nights/n1.yaml'] = (f['nights/n1.yaml'] as string).replace('wordBudget: 300', 'wordBudget: 3');
    expect(compile(f).errors.join('\n')).toMatch(/word budget/);
  });
});

describe('expressions', () => {
  it('parses and evaluates the night-one subset', () => {
    const r = (p: string) => ({ 'flag.a': true, 'shift.front': 's2', 'shift.unstarted': 1 })[p] ?? false;
    expect(evalExpr(parseExpr('flag.a and shift.front != "s3"'), r)).toBe(true);
    expect(evalExpr(parseExpr('shift.unstarted >= 1 and shift.front != "s2"'), r)).toBe(false);
    expect(evalExpr(parseExpr('not (flag.b or flag.a)'), r)).toBe(false);
    expect(() => parseExpr('window.x')).toThrow();
  });
  it('counts words with gender markup as one word', () => {
    expect(countWords("{m:Nuevo|f:Nueva}. Glass is mine. I'll set you up.")).toBe(8);
    expect(countWords('[Tops up his water.]')).toBe(4);
  });
});

describe('the committed bundle (content-dist/)', () => {
  const bundle = BundleSchema.parse(bundleJson);
  const n1 = bundle.nights['n1']!;

  it('validates and its hash matches its body', () => {
    const { version: _v, hash, ...body } = bundle;
    let h = 0x811c9dc5;
    const s = JSON.stringify(body);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    expect((h >>> 0).toString(16).padStart(8, '0')).toBe(hash);
  });

  it('matches the night-one arrival table', () => {
    const table = [
      ['c1', 10, 's1', 'tourist', 'cuba_libre'],
      ['c2', 28, 's2', 'tourist', 'gin_tonic'],
      ['valets', 40, 's3', 'regular', 'coke,coke'],
      ['c3', 58, 's1', 'tourist', 'vodka_soda'],
      ['c4', 68, 's2', 'regular', 'cuba_libre'],
      ['c5', 95, 's1', 'regular', 'gin_tonic'],
      ['c6', 138, 's2', 'regular', 'daiquiri'],
      ['c7', 182, 's1', 'tourist', 'cuba_libre'],
      ['c8', 188, 's2', 'tourist', 'vodka_soda'],
      ['c9', 213, 's1', 'tourist', 'gin_tonic'],
      ['c10', 225, 's3', 'regular', 'cuba_libre'],
      ['c11', 238, 's2', 'tourist', 'vodka_soda'],
      ['c12', 250, 's1', 'tourist', 'coke'],
      ['c13', 258, 's2', 'tourist', 'daiquiri'],
    ];
    expect(n1.arrivals.map((a) => [a.id, a.at, a.station, a.type, a.order.join(',')])).toEqual(table);
    expect(n1.arrivals.find((a) => a.id === 'c4')?.reorder).toBe('stake');
    expect(n1.arrivals.find((a) => a.id === 'valets')?.atZero).toBe('lalo_serves');
    expect(n1.phases).toEqual({ open: 30, wave1: 105, lull1: 45, wave2: 90, last_call: 30 });
  });

  it('cues are the night-one set', () => {
    expect(n1.cues.map((c) => [c.id, c.at])).toEqual([
      ['lalo_setup', 1], ['lalo_knife', 7], ['valet_hook', 55], ['valet_exchange', 70], ['lalo_daiquiri', 138],
      ['lalo_verdict', 138], ['c6_question', 138], ['valet_repeat', 192], ['valets_leave', 220], ['lalo_last_call', 270],
      ['bar_talk_1', 224], ['bar_talk_2', 238], ['bar_talk_3', 250], ['bar_talk_4', 260],
    ]);
  });

  it('stays within 300 words, barks excluded (check 8)', () => {
    expect(nightWords(n1)).toBe(bundle.words['n1']);
    expect(bundle.words['n1']).toBeLessThanOrEqual(300);
  });

  it('band and patience numbers give the designed windows', () => {
    const t = bundle.tuning;
    const well = t.tiers['well']!.perfect * t.onboarding.bandMult;
    expect(well).toBeCloseTo(0.26, 6);
    expect(1.5 + 2 * well).toBeCloseTo(2.02, 6);
    expect(3.6 + 2 * well * t.pour.fillBandMult).toBeCloseTo(4.64, 6);
    expect(t.methods['shake']!.perfect * t.onboarding.bandMult).toBeCloseTo(0.234, 6);
    expect(t.patience.tourist * t.onboarding.patienceMult).toBeCloseTo(52, 6);
    expect(t.patience.regular * t.onboarding.patienceMult).toBeCloseTo(58.5, 6);
  });
});
