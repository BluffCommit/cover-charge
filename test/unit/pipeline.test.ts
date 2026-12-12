// The content pipeline (tools/content/builder.ts) on synthetic fixtures, and the committed
// content-dist/ against content:verify:
//   test/fixtures/content            the night-one format
//   test/fixtures/content-check/good the season format (the checker's clean tree)
//   test/fixtures/content-build      what the build's tests add: an opening scene, its beat,
//                                    and an m1/ patch that reaches the season's rows
// Planted errors must come back with the source, the file, the line and the code.
import { describe, expect, it } from 'vitest';
import { overlay } from '../../src/content-runtime/compile';
import { BUNDLE, MANIFEST, chunkFile, verifyContent } from '../../src/content-runtime/verify';
import { VALIDATOR_VERSION, type Bundle, type InkChunk } from '../../src/content-runtime/schema';
import { formatBuildFinding, type BuildOutput } from '../../tools/content/builder';
import { build, fakeSha as sha256, sources } from './fixtures';

const lineOf = (text: string, needle: string): number => text.split(/\r?\n/).findIndex((row) => row.includes(needle)) + 1;
const swap = (files: Record<string, string>, path: string, from: string, to: string): number => {
  const text = files[path] as string;
  expect(text).toContain(from);
  files[path] = text.replace(from, to);
  return lineOf(files[path] as string, to);
};
const errorsOf = (out: BuildOutput): string[] => out.findings.filter((f) => !f.code.startsWith('W-')).map(formatBuildFinding);

describe('content build: the fixture', () => {
  const out = build();

  it('builds with no errors into a bundle, an ink chunk and a manifest', () => {
    expect(errorsOf(out)).toEqual([]);
    expect(Object.keys(out.files).sort()).toEqual([BUNDLE, chunkFile('prologue'), MANIFEST].sort());
    for (const text of Object.values(out.files)) expect(() => JSON.parse(text) as unknown).not.toThrow();
  });

  it('finds the opening scene by its beat and compiles its chunk', () => {
    const bundle = out.bundle as Bundle;
    expect(bundle.version).toBe(2);
    expect(bundle.prologue).toEqual({ chunk: 'prologue', knot: 'fx_scene' });
    const chunk = JSON.parse(out.files[chunkFile('prologue')] as string) as InkChunk;
    expect(chunk.knots['fx_scene']).toEqual({ kind: 'beat', once: true, acceptBump: false });
    expect(chunk.words['fx_scene']).toBeGreaterThan(0);
    expect(chunk.words['fx_scene']).toBeLessThanOrEqual(bundle.tuning.prologue.wordBudget);
    // Compiled ink, not ink: no knot headers, no choice syntax.
    expect(out.files[chunkFile('prologue')]).not.toMatch(/===|^\s*\*\s*\[/m);
  });

  it('ships only the season rows the night and the scene reach', () => {
    const s = (out.bundle as Bundle).season;
    // The m1/ patch marks flag_out_b at the first good serve: the flag-keyed, same-scene bark echo ships.
    expect(s.echoes).toEqual([{ id: 'echo_b', flag: 'flag_out_b', speaker: 'npc_b', bark: 'reaction_a', once: false }]);
    expect(Object.keys(s.barks)).toEqual(['reaction_a']);
    // Echoes on levers, events and labels, and anything with a window, are another slice's.
    expect(s.echoes.some((e) => ['echo_a', 'echo_c', 'echo_d', 'echo_e'].includes(e.id))).toBe(false);
    expect(Object.keys(s.crumbs)).toEqual(['crumb_a']);
    expect(Object.keys(s.events)).toEqual(['ev_a']);
    expect(s.flags).toEqual(expect.arrayContaining(['flag_out_a', 'flag_out_b']));
  });

  it('lays the m1/ patch over the base night', () => {
    const n = (out.bundle as Bundle).nights['n1'];
    expect(n?.marks?.firstGood).toBe('flag_out_b');
    expect(n?.knots['k_close1']?.lines?.[0]).toMatchObject({ who: 'staff1', crumb: 'crumb_a' });
    expect(n?.date).toBe('1984-01-01');
  });

  it('writes files that pass content:verify, byte for byte and after a CRLF checkout', () => {
    expect(verifyContent(out.files, sha256).problems).toEqual([]);
    const crlf = Object.fromEntries(Object.entries(out.files).map(([k, v]) => [k, v.replace(/\n/g, '\r\n')]));
    expect(verifyContent(crlf, sha256).problems).toEqual([]);
  });

  it('is deterministic', () => {
    expect(build().files).toEqual(out.files);
  });
});

describe('content build: planted errors report source, file, line and code', () => {
  const expectError = (out: BuildOutput, path: string, line: number, code: string) => {
    const hits = out.findings.filter((f) => f.path === path && f.code === code);
    expect(errorsOf(out).join('\n')).toContain(`${path}:${line}:`);
    expect(hits.map((f) => f.line)).toContain(line);
    for (const f of hits) expect(f.col).toBeGreaterThan(0);
    // Nothing is written when anything is wrong.
    expect(out.errors).toBeGreaterThan(0);
    expect(out.files).toEqual({});
    expect(out.bundle).toBeNull();
  };

  it('a cue that names no knot (night format)', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.night, 'nights/n1.yaml', 'knot: k_open }', 'knot: k_missing }')));
    expectError(out, 'night:nights/n1.yaml', line, 'E-N1-REF');
  });

  it('a patch that names an unknown crumb (the m1/ file is the one reported)', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.night, 'm1/nights/n1.yaml', 'crumb: crumb_a', 'crumb: crumb_none')));
    expectError(out, 'night:m1/nights/n1.yaml', line, 'E-N1-REF');
  });

  it('a night file that does not parse', () => {
    const out = build((s) => swap(s.night, 'nights/n1.yaml', 'preset: TUE', 'preset: [TUE'));
    const f = out.findings.find((x) => x.code === 'E-N1-YAML');
    expect(f?.path).toBe('night:nights/n1.yaml');
    expect(f?.line).toBeGreaterThan(1);
    expect(out.files).toEqual({});
  });

  it('a night over its word budget', () => {
    const out = build((s) => swap(s.night, 'nights/n1.yaml', 'wordBudget: 300', 'wordBudget: 3'));
    expect(out.findings.some((f) => f.code === 'E-BUDGET' && f.path.startsWith('night:nights/n1.yaml'))).toBe(true);
    expect(out.files).toEqual({});
  });

  it('a scene speaker with no on-screen tag', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.season, 'ink/prologue.ink', 'npc_b: [A first line.]', 'npc_d: [A first line.]')));
    expectError(out, 'season:ink/prologue.ink', line, 'E-SCENE-SPEAKER');
  });

  it('a wait the scene cannot play', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.season, 'ink/prologue.ink', '#wait:hold:letter', '#wait:hold:object_a')));
    expectError(out, 'season:ink/prologue.ink', line, 'E-SCENE-WAIT');
  });

  it('a tag the scene runtime does not play', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.season, 'ink/prologue.ink', 'npc_a: [A question.] #expr:warm', 'npc_a: [A question.] #expr:warm #order:order_a')));
    expectError(out, 'season:ink/prologue.ink', line, 'E-SCENE-TAG');
  });

  it('a scene over its word budget', () => {
    const out = build((s) => swap(s.night, 'tuning.yaml', 'wordBudget: 250', 'wordBudget: 5'));
    const f = out.findings.find((x) => x.code === 'E-BUDGET');
    expect(f?.path).toBe('season:ink/prologue.ink');
    expect(f?.line).toBe(lineOf(sources().season['ink/prologue.ink'] as string, '=== fx_scene ==='));
    expect(out.files).toEqual({});
  });

  it('an error the season check finds stops the build with the checker\'s own code', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.season, 'ink/prologue.ink', '#set:flag_out_a', '#set:flag_nowhere')));
    const f = out.findings.find((x) => x.path === 'season:ink/prologue.ink' && x.line === line && x.code.startsWith('E-'));
    expect(f, errorsOf(out).join('\n')).toBeDefined();
    expect(out.files).toEqual({});
  });

  it('a season with no opening scene', () => {
    const out = build((s) => {
      s.season['data/beats.yaml'] = (s.season['data/beats.yaml'] as string).replace('part: prologue', 'part: act1');
    });
    expect(out.findings.some((f) => f.code === 'E-SCENE-MISSING')).toBe(true);
    expect(out.files).toEqual({});
  });

  it('a prop wired to an act the scene never plays fails verify', () => {
    const out = build((s) => swap(s.night, 'tuning.yaml', 'photo: { down: act_you }', 'photo: { down: act_nowhere }'));
    expect(out.findings.some((f) => f.code === 'E-VERIFY' && f.message.includes('act_nowhere'))).toBe(true);
    expect(out.files).toEqual({});
  });

  // Bar talk: a knot marked ambience, played by a cue on a customer's channel inside a window.
  const NIGHT = 'nights/n1.yaml';
  const barTalk = (s: { night: Record<string, string> }, knot: string, cue: string): { knot: number; cue: number } => {
    swap(s.night, NIGHT, '  k_walk:', `  k_bar:    ${knot}\n  k_walk:`);
    swap(s.night, NIGHT, 'helpers: {', `  - ${cue}\nhelpers: {`);
    const text = s.night[NIGHT] as string;
    return { knot: lineOf(text, 'k_bar:'), cue: lineOf(text, 'id: c_bar') };
  };
  const GOOD_KNOT = '{ ambience: true, lines: [{ who: self, text: "[bar talk]" }] }';
  const GOOD_CUE = '{ id: c_bar, at: 14, until: 20, channel: a1, knot: k_bar, prefer: "shift.busy" }';

  it('bar talk written to the rules builds, and adds nothing to the word count', () => {
    const plain = build();
    const out = build((s) => barTalk(s, GOOD_KNOT, GOOD_CUE));
    expect(errorsOf(out)).toEqual([]);
    const n = (out.bundle as Bundle).nights['n1'];
    expect(n?.knots['k_bar']?.ambience).toBe(true);
    expect(n?.cues.find((c) => c.id === 'c_bar')?.prefer).toBe('shift.busy');
    expect((out.bundle as Bundle).words['n1']).toBe((plain.bundle as Bundle).words['n1']);
  });

  it('bar talk that carries an anchor', () => {
    let at = { knot: 0, cue: 0 };
    const out = build((s) => (at = barTalk(s, '{ ambience: true, lines: [{ who: self, text: "[bar talk] Name.", anchors: [{ word: Name, id: name_b, kind: who }] }] }', GOOD_CUE)));
    expectError(out, 'night:nights/n1.yaml', at.knot, 'E-N1-RULE');
  });

  it('bar talk said by somebody other than the customer on its channel', () => {
    let at = { knot: 0, cue: 0 };
    const out = build((s) => (at = barTalk(s, '{ ambience: true, lines: [{ who: staff1, text: "[bar talk]" }] }', GOOD_CUE)));
    expectError(out, 'night:nights/n1.yaml', at.knot, 'E-N1-RULE');
  });

  it('bar talk on a station instead of a customer, or with no window', () => {
    let at = { knot: 0, cue: 0 };
    const station = build((s) => (at = barTalk(s, GOOD_KNOT, GOOD_CUE.replace('channel: a1', 'channel: s2'))));
    expectError(station, 'night:nights/n1.yaml', at.cue, 'E-N1-RULE');
    const open = build((s) => (at = barTalk(s, GOOD_KNOT, '{ id: c_bar, at: 14, channel: a1, knot: k_bar }')));
    expectError(open, 'night:nights/n1.yaml', at.cue, 'E-N1-RULE');
  });

  // One more: a served customer orders again at a set time, with a free bark.
  const A1 = 'dwell: 5, bark: "[order one]" }';
  const more = (rest: string) => `dwell: 5, bark: "[order one]", oneMore: { ${rest} } }`;

  it('a "one more" written to the rules builds, and adds nothing to the word count', () => {
    const plain = build();
    const out = build((s) => swap(s.night, NIGHT, A1, more('at: 30, bark: "[more]"')));
    expect(errorsOf(out)).toEqual([]);
    expect((out.bundle as Bundle).nights['n1']?.arrivals.find((a) => a.id === 'a1')?.oneMore).toEqual({ at: 30, bark: '[more]' });
    expect((out.bundle as Bundle).words['n1']).toBe((plain.bundle as Bundle).words['n1']);
  });

  it('a "one more" that names an unknown recipe', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.night, NIGHT, A1, more('at: 30, bark: "[more]", order: r_none'))));
    expectError(out, 'night:nights/n1.yaml', line, 'E-N1-REF');
  });

  it('a "one more" after the close', () => {
    let line = 0;
    const out = build((s) => (line = swap(s.night, NIGHT, A1, more('at: 45, bark: "[more]"'))));
    expectError(out, 'night:nights/n1.yaml', line, 'E-N1-RULE');
  });

  it('a cue\'s prefer that does not parse', () => {
    let at = { knot: 0, cue: 0 };
    const out = build((s) => (at = barTalk(s, GOOD_KNOT, GOOD_CUE.replace('"shift.busy"', '"shift.busy and"'))));
    expectError(out, 'night:nights/n1.yaml', at.cue, 'E-N1-EXPR');
  });
});

describe('content:verify', () => {
  const good = build().files;
  const problems = (change: (f: Record<string, string>) => void): string[] => {
    const files = { ...good };
    change(files);
    return verifyContent(files, sha256).problems;
  };

  it('catches a file edited by hand', () => {
    const p = problems((f) => (f[BUNDLE] = (f[BUNDLE] as string).replace('"[staff line one]"', '"[staff line won]"')));
    expect(p.some((x) => x.startsWith(`${BUNDLE}: does not match its hash`))).toBe(true);
  });

  it('catches an edit hidden behind a rewritten manifest (the bundle carries its own hash and counts)', () => {
    const p = problems((f) => {
      f[BUNDLE] = (f[BUNDLE] as string).replace('"[staff line one]"', '"[staff line one] [and more]"');
      const m = JSON.parse(f[MANIFEST] as string) as { files: Record<string, { sha256: string; bytes: number }> };
      (m.files[BUNDLE] as { sha256: string }).sha256 = sha256(f[BUNDLE] as string);
      f[MANIFEST] = JSON.stringify(m);
    });
    expect(p.some((x) => x.includes('hash does not match its body'))).toBe(true);
    expect(p.some((x) => x.includes('stored word count'))).toBe(true);
  });

  it('catches a missing chunk, an unlisted file and a missing manifest', () => {
    expect(problems((f) => delete f[chunkFile('prologue')]).join('\n')).toContain('listed in the manifest but missing');
    expect(problems((f) => (f['ink/extra.json'] = '{}')).join('\n')).toContain('ink/extra.json: is not listed in the manifest');
    expect(problems((f) => delete f[MANIFEST])).toEqual([`${MANIFEST}: missing`]);
  });

  it('catches a build from another validator', () => {
    const p = problems((f) => (f[MANIFEST] = (f[MANIFEST] as string).replace(`"${VALIDATOR_VERSION}"`, '"m0.9"')));
    expect(p.join('\n')).toContain('built by validator m0.9');
  });

  it('catches a chunk whose scene was swapped for another', () => {
    const p = problems((f) => {
      const c = JSON.parse(f[chunkFile('prologue')] as string) as InkChunk;
      (c.words as Record<string, number>)['fx_scene'] = 1;
      f[chunkFile('prologue')] = JSON.stringify(c) + '\n';
      const m = JSON.parse(f[MANIFEST] as string) as { files: Record<string, { sha256: string; bytes: number }> };
      (m.files[chunkFile('prologue')] as { sha256: string }).sha256 = sha256(f[chunkFile('prologue')] as string);
      f[MANIFEST] = JSON.stringify(m);
    });
    expect(p.join('\n')).toContain('stored word count 1 is not the walked count');
  });
});

describe('the m1/ overlay', () => {
  it('merges maps, rows by id, and rows without ids by position', () => {
    expect(overlay({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 4, e: 5 } })).toEqual({ a: 1, b: { c: 2, d: 4, e: 5 } });
    expect(overlay([{ id: 'x', n: 1 }, { id: 'y', n: 2 }], [{ id: 'y', m: 3 }, { id: 'z', n: 9 }])).toEqual([{ id: 'x', n: 1 }, { id: 'y', n: 2, m: 3 }, { id: 'z', n: 9 }]);
    expect(overlay([{ who: 'a', text: 't' }], [{ crumb: 'c' }])).toEqual([{ who: 'a', text: 't', crumb: 'c' }]);
    expect(overlay({ a: [1, 2] }, undefined)).toEqual({ a: [1, 2] });
    expect(overlay('old', 'new')).toBe('new');
  });
});

describe('the committed content-dist/', async () => {
  const dist = import.meta.glob('../../content-dist/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const paths = Object.keys(dist);
  const files = Object.fromEntries(paths.map((p) => [p.slice('../../content-dist/'.length), dist[p] as string]));
  // The real SHA-256, worked out ahead (the platform's digest is async; verify wants a plain function).
  const digests = new Map<string, string>();
  for (const text of Object.values(files)) {
    const lf = text.replace(/\r\n/g, '\n');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(lf));
    digests.set(lf, [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  const realSha = (text: string): string => digests.get(text) ?? '';

  it('holds compiled JSON only: no readable script source', () => {
    expect(paths.length).toBeGreaterThanOrEqual(3);
    for (const p of paths) expect(p).toMatch(/\.json$/);
  });

  it('passes content:verify', () => {
    expect(verifyContent(files, realSha).problems).toEqual([]);
  });

  it('keeps the prologue within 250 on-screen words and night one within 300 (barks apart)', () => {
    const v = verifyContent(files, realSha);
    const bundle = v.bundle as Bundle;
    const pro = bundle.prologue as { chunk: string; knot: string };
    const words = (v.chunks[pro.chunk] as InkChunk).words[pro.knot] as number;
    expect(words).toBeGreaterThan(0);
    expect(words).toBeLessThanOrEqual(250);
    expect(bundle.tuning.prologue.wordBudget).toBeLessThanOrEqual(250);
    expect(bundle.words['n1']).toBeGreaterThan(0);
    expect(bundle.words['n1']).toBeLessThanOrEqual(300);
    expect((bundle.nights['n1'] as { wordBudget: number }).wordBudget).toBeLessThanOrEqual(300);
  });
});

describe('the runtime ships no ink compiler', () => {
  it('nothing under src/ imports inkjs/full', () => {
    const src = import.meta.glob('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(src).length).toBeGreaterThan(20);
    const hits = Object.entries(src).filter(([, text]) => /from\s+['"]inkjs\/(full|compiler)/.test(text)).map(([p]) => p);
    expect(hits).toEqual([]);
  });
});
