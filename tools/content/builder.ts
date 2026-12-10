// The content build, as a pure function: source text in, compiled files and findings out.
// tools/content/build.ts reads the disk, calls this and writes content-dist/.
//
// Two private sources go in:
//   night   the night-one format (tuning.yaml, recipes.yaml, strings.yaml, nights/*.yaml,
//           and m1/ files laid over them)
//   season  the season format (ink/, data/, tuning.yaml), checked whole by the content
//           checker; only the prologue's ink chunk and the rows night one plays are compiled
// What comes out is compiled data only: no ink source, no comments, no table the game does
// not read yet.
import { parse } from 'yaml';
import { compile, EMPTY_SEASON, PATCH_DIR, type Issue, type SeasonInput } from '../../src/content-runtime/compile.ts';
import { walkKnot } from '../../src/content-runtime/ink-walk.ts';
import { VALIDATOR_VERSION, type Bundle, type InkChunk, type Manifest, type Season } from '../../src/content-runtime/schema.ts';
import { BUNDLE, MANIFEST, SCENE_HOLDS, SCENE_TAGS, chunkFile, verifyContent } from '../../src/content-runtime/verify.ts';
import { checkContent, type CheckInput } from './checker/check.ts';
import { isError, sortFindings, type Code } from './checker/findings.ts';
import { compileChunk, inkChunks } from './checker/ink-compile.ts';
import { scanInk, type InkFile } from './checker/ink-source.ts';
import { YamlSource } from './checker/yaml-source.ts';

/** Codes the build adds to the checker's (tools/content/checker/findings.ts). All are errors. */
export const BUILD_CODES = {
  'E-N1-YAML': 'a night-one file is missing or does not parse',
  'E-N1-SCHEMA': 'a night-one file does not match its schema',
  'E-N1-REF': 'a night-one reference does not resolve',
  'E-N1-EXPR': 'a night-one condition does not parse',
  'E-N1-RULE': 'a night-one rule is broken (order, options, recipes)',
  'E-BUDGET': 'a night or a scene is over its word budget',
  'E-SCENE-TAG': 'a tag in a shipped scene is not one the scene runtime plays',
  'E-SCENE-WAIT': 'a #wait in a shipped scene is not one a scene can play',
  'E-SCENE-SPEAKER': 'a speaker in a shipped scene has no on-screen tag',
  'E-SCENE-STRIP': 'a choice point in a shipped scene has more than four lines',
  'E-SCENE-MISSING': 'the prologue beat or its knot was not found',
  'E-VERIFY': 'the compiled files fail content:verify',
} as const;
export type BuildCode = keyof typeof BUILD_CODES;

export interface BuildFinding {
  /** `night:` or `season:` then the path inside that source, forward slashes. */
  path: string;
  line: number;
  col: number;
  code: Code | BuildCode;
  message: string;
}

export const formatBuildFinding = (f: BuildFinding): string => `${f.path}:${f.line}:${f.col}  ${f.code}  ${f.message}`;

export interface BuildInput {
  night: Record<string, string>;
  season: Record<string, string>;
  flags?: CheckInput['flags'];
  expressions?: CheckInput['expressions'];
  external?: CheckInput['external'];
  sha256: (text: string) => string;
}

export interface BuildOutput {
  /** content-dist/ files by relative path; empty when there are errors. */
  files: Record<string, string>;
  findings: BuildFinding[];
  errors: number;
  warnings: number;
  bundle: Bundle | null;
  summary: string[];
}

interface EchoRow {
  id: string;
  trigger: { type: string; key: string; when?: string };
  channel: string;
  speaker?: string;
  content: { bark?: string; state?: string };
  window: { min: number; max: number };
  once: boolean;
}
interface BarkRow {
  id: string;
  bank: string;
  speaker: string;
  text: string;
  when?: string;
}

const FLAG_REF = /\bflag\.([a-z][a-z0-9_]*)/g;

export function buildContent(input: BuildInput): BuildOutput {
  const findings: BuildFinding[] = [];
  const summary: string[] = [];
  const done = (files: Record<string, string>, bundle: Bundle | null): BuildOutput => {
    const errors = findings.filter((f) => !f.code.startsWith('W-')).length;
    return { files: errors ? {} : files, findings, errors, warnings: findings.length - errors, bundle: errors ? null : bundle, summary };
  };

  // ---- the season tree: the whole check, as content:check runs it -----------------------
  const check = checkContent({
    files: input.season,
    ...(input.flags ? { flags: input.flags } : {}),
    ...(input.expressions ? { expressions: input.expressions } : {}),
    ...(input.external ? { external: input.external } : {}),
  });
  for (const f of sortFindings(check.findings)) findings.push({ ...f, path: `season:${f.path}` });
  summary.push(`season check: ${check.errors} error(s), ${check.warnings} warning(s)`);
  if (check.findings.some((f) => isError(f.code))) return done({}, null);

  const rows = <T>(path: string): T[] => {
    const text = input.season[path];
    if (text === undefined) return [];
    const data = parse(text) as unknown;
    return Array.isArray(data) ? (data as T[]) : [];
  };
  const registry = new Set<string>();
  if (input.flags) for (const r of (parse(input.flags.text) as Array<{ id?: string }> | null) ?? []) if (r?.id) registry.add(r.id);
  for (const r of rows<{ id?: string }>('data/flags.yaml')) if (r?.id) registry.add(r.id);

  // ---- the prologue: its beat, its knot, its chunk ---------------------------------------
  const inkPaths = Object.keys(input.season).filter((p) => /^ink\/.+\.ink$/.test(p));
  const scans = new Map<string, InkFile>(inkPaths.map((p) => [p, scanInk(p, input.season[p] as string)]));
  const beat = rows<{ id: string; knot: string; part: string }>('data/beats.yaml').find((b) => b.part === 'prologue');
  let chunk: InkChunk | null = null;
  let prologue: SeasonInput['prologue'] = null;
  const sceneSets = new Set<string>();
  const sceneEvents = new Set<string>();
  const sceneFlagReads = new Set<string>();
  if (beat) {
    const knotName = beat.knot.split('.')[0] as string;
    const file = [...scans.values()].find((f) => f.knots.some((k) => k.name === knotName));
    if (!file) {
      const src = new YamlSource('data/beats.yaml', input.season['data/beats.yaml'] as string);
      findings.push({ path: 'season:data/beats.yaml', ...src.at([0]), code: 'E-SCENE-MISSING', message: `the prologue beat's knot ${knotName} is in no ink file` });
    } else {
      const chunkName = [...inkChunks(inkPaths)].find(([, files]) => files.includes(file.path)) as [string, string[]];
      const id = (chunkName[0].split('/').pop() as string).replace(/\.ink$/, '');
      const compiled = compileChunk(Object.fromEntries(chunkName[1].map((p) => [p, input.season[p] as string])));
      if (compiled.story) {
        const story = JSON.parse(compiled.story.ToJson() as string) as InkChunk['story'];
        const knots: InkChunk['knots'] = {};
        const words: InkChunk['words'] = {};
        for (const p of chunkName[1]) {
          for (const k of (scans.get(p) as InkFile).knots) {
            if (k.isFunction) continue;
            const has = (name: string) => k.header.some((t) => t.name === name);
            knots[k.name] = { kind: k.header.find((t) => t.name === 'kind')?.value ?? 'beat', once: has('once'), acceptBump: has('accept_bump') };
            words[k.name] = walkKnot(story, k.name).words;
          }
        }
        chunk = { version: 1, chunk: id, knots, words, story };
        prologue = { chunk: id, knot: knotName };
        const walk = walkKnot(story, knotName);
        for (const t of walk.lineTags) {
          if ((t.name === 'set' || t.name === 'clear') && t.value) sceneSets.add(t.value);
          if (t.name === 'event' && t.value) sceneEvents.add(t.value);
        }
        for (const c of walk.conditions) for (const m of c.matchAll(FLAG_REF)) sceneFlagReads.add(m[1] as string);
        summary.push(`prologue: knot ${knotName} in chunk ${id}, ${walk.words} on-screen words on the longest of ${walk.paths} paths`);
      }
    }
  } else {
    findings.push({ path: 'season:data/beats.yaml', line: 1, col: 1, code: 'E-SCENE-MISSING', message: 'no beat with part: prologue' });
  }

  // ---- season rows: everything a night could reach, then pruned to what it does ---------
  const allEchoes = rows<EchoRow>('data/echoes.yaml').filter(
    (e) => e.trigger.type === 'flag' && e.channel === 'bark' && e.window.min === 0 && e.window.max === 0 && e.content.bark && e.speaker,
  );
  const allBarks = new Map<string, BarkRow>();
  for (const p of Object.keys(input.season).filter((q) => /^data\/barks\/[^/]+\.ya?ml$/.test(q))) for (const b of rows<BarkRow>(p)) allBarks.set(b.id, b);
  const allCrumbs = rows<{ id: string; label: string }>('data/crumbs.yaml');
  const tuningEvents = ((parse(input.season['tuning.yaml'] ?? '') as { events?: Record<string, Record<string, unknown>> } | null) ?? {}).events ?? {};
  const candidate: Season = {
    barks: {},
    echoes: [],
    crumbs: Object.fromEntries(allCrumbs.map((c) => [c.id, { label: c.label }])),
    events: {},
    flags: [...registry].sort(),
  };
  const first = compile(input.night, { season: candidate, prologue });
  nightFindings(first.issues, input.night, findings);
  sceneFindings(chunk, prologue, scans, input, first.bundle, findings);
  if (!first.bundle || findings.some((f) => !f.code.startsWith('W-'))) return done({}, null);

  // Flags the shipped nights and scene set, and every flag they read.
  const sets = new Set<string>(sceneSets);
  const reads = new Set<string>(sceneFlagReads);
  const crumbs = new Set<string>();
  for (const n of Object.values(first.bundle.nights)) {
    for (const a of n.arrivals) for (const f of Object.values(a.flags ?? {})) if (f) sets.add(f);
    for (const k of Object.values(n.knots)) {
      for (const l of [...(k.lines ?? []), ...(k.variants ?? []).flatMap((v) => v.lines)]) {
        if (l.crumb) crumbs.add(l.crumb);
        for (const an of l.anchors ?? []) if (an.sets) sets.add(an.sets);
      }
      for (const v of k.variants ?? []) for (const m of (v.when ?? '').matchAll(FLAG_REF)) reads.add(m[1] as string);
    }
    for (const c of n.cues) for (const m of `${c.when ?? ''} ${c.prefer ?? ''}`.matchAll(FLAG_REF)) reads.add(m[1] as string);
    for (const f of Object.values(n.napkin.sets ?? {})) sets.add(f);
    if (n.marks?.firstGood) sets.add(n.marks.firstGood);
  }
  const season: Season = { ...EMPTY_SEASON, barks: {}, echoes: [], crumbs: {}, events: {}, flags: [] };
  for (const e of allEchoes) {
    if (!sets.has(e.trigger.key)) continue;
    const bark = allBarks.get(e.content.bark as string);
    if (!bark) continue;
    season.echoes.push({
      id: e.id,
      flag: e.trigger.key,
      ...(e.trigger.when ? { when: e.trigger.when } : {}),
      speaker: e.speaker as string,
      bark: bark.id,
      ...(e.content.state ? { state: e.content.state } : {}),
      once: e.once,
    });
    season.barks[bark.id] = { bank: bark.bank, speaker: bark.speaker, text: bark.text, ...(bark.when ? { when: bark.when } : {}) };
    for (const src of [e.trigger.when ?? '', bark.when ?? '']) for (const m of src.matchAll(FLAG_REF)) reads.add(m[1] as string);
  }
  for (const c of allCrumbs) if (crumbs.has(c.id)) season.crumbs[c.id] = { label: c.label };
  for (const ev of sceneEvents) if (tuningEvents[ev]) season.events[ev] = tuningEvents[ev];
  season.flags = [...new Set([...sets, ...reads])].filter((f) => !registry.size || registry.has(f)).sort();

  const final = compile(input.night, { season, prologue });
  nightFindings(final.issues, input.night, findings);
  if (!final.bundle) return done({}, null);

  // ---- files, manifest, and the same verify CI runs ---------------------------------------
  const files: Record<string, string> = { [BUNDLE]: JSON.stringify(final.bundle, null, 1) + '\n' };
  if (chunk) files[chunkFile(chunk.chunk)] = JSON.stringify(chunk) + '\n';
  const manifest: Manifest = {
    version: 1,
    validator: VALIDATOR_VERSION,
    files: Object.fromEntries(Object.entries(files).map(([p, text]) => [p, { sha256: input.sha256(text), bytes: new TextEncoder().encode(text).length }])),
  };
  files[MANIFEST] = JSON.stringify(manifest, null, 1) + '\n';
  const verified = verifyContent(files, input.sha256);
  for (const p of verified.problems) findings.push({ path: 'content-dist', line: 1, col: 1, code: 'E-VERIFY', message: p });
  const words = Object.entries(final.bundle.words).map(([k, n]) => `${k} ${n} words`);
  summary.push(
    `nights: ${words.join(', ')}`,
    `season rows shipped: ${season.echoes.length} echo(es), ${Object.keys(season.barks).length} bark(s), ${Object.keys(season.crumbs).length} crumb(s), ` +
      `${Object.keys(season.events).length} event(s), ${season.flags.length} flag(s)`,
    `bundle hash ${final.bundle.hash}, validator ${VALIDATOR_VERSION}`,
  );
  return done(files, final.bundle);
}

/** Night-one issues with their line and column, looked up in the m1/ file first, then the base file. */
function nightFindings(issues: Issue[], night: Record<string, string>, out: BuildFinding[]): void {
  const sources = new Map<string, YamlSource>();
  const source = (p: string): YamlSource | null => {
    if (night[p] === undefined) return null;
    let s = sources.get(p);
    if (!s) {
      s = new YamlSource(p, night[p] as string);
      sources.set(p, s);
    }
    return s;
  };
  for (const i of issues) {
    const patch = i.file.startsWith(PATCH_DIR) ? null : source(PATCH_DIR + i.file);
    const base = source(i.file);
    const inPatch = patch !== null && i.path.length > 0 && patch.doc.hasIn(i.path);
    const src = inPatch ? patch : base;
    const pos = src ? src.at(i.path) : { line: 1, col: 1 };
    const f: BuildFinding = { path: `night:${src?.path ?? i.file}`, line: pos.line, col: pos.col, code: i.code, message: i.message };
    if (!out.some((o) => o.path === f.path && o.line === f.line && o.col === f.col && o.code === f.code && o.message === f.message)) out.push(f);
  }
}

/** What the scene runtime cannot play in the prologue's knot, at its place in the ink source. */
function sceneFindings(
  chunk: InkChunk | null,
  prologue: SeasonInput['prologue'],
  scans: Map<string, InkFile>,
  input: BuildInput,
  bundle: Bundle | null,
  out: BuildFinding[],
): void {
  if (!chunk || !prologue) return;
  const file = [...scans.values()].find((f) => f.knots.some((k) => k.name === prologue.knot));
  if (!file) return;
  const P = `season:${file.path}`;
  const knot = file.knots.find((k) => k.name === prologue.knot) as InkFile['knots'][number];
  const add = (line: number, col: number, code: BuildCode, message: string) => out.push({ path: P, line, col, code, message });
  const tags = new Set<string>(SCENE_TAGS);
  // Speaker tags come from the night-one strings (m1/ laid over the base file).
  const speakers = bundle ? new Set(Object.keys(bundle.strings.prologue.speakers)) : null;
  const tagRule = (line: number, t: { name: string; value: string | null; col: number; valueCol: number }) => {
    if (!tags.has(t.name)) add(line, t.col, 'E-SCENE-TAG', `#${t.name}: the scene runtime does not play this tag (${SCENE_TAGS.join(', ')})`);
    else if (t.name === 'wait') {
      const v = t.value ?? '';
      const hold = /^hold:([a-z][a-z0-9_]*)$/.exec(v)?.[1];
      if (!(/^dwell:\d+(\.\d+)?$/.test(v) || (hold !== undefined && (SCENE_HOLDS as readonly string[]).includes(hold)))) {
        add(line, t.valueCol, 'E-SCENE-WAIT', `#wait:${v}: a scene plays wait:dwell:<seconds> and wait:hold:<${SCENE_HOLDS.join('|')}>`);
      }
    }
  };
  for (const l of file.lines.filter((x) => x.knot === knot.name)) {
    if (speakers && l.speaker && !speakers.has(l.speaker)) add(l.line, l.col, 'E-SCENE-SPEAKER', `speaker ${l.speaker} has no tag in strings.yaml prologue.speakers`);
    for (const t of l.tags) tagRule(l.line, t);
  }
  for (const tl of file.tagLines.filter((x) => x.knot === knot.name)) for (const t of tl.tags) tagRule(tl.line, t);
  const byPoint = new Map<number, InkFile['choices']>();
  for (const c of file.choices.filter((x) => x.knot === knot.name)) byPoint.set(c.point, [...(byPoint.get(c.point) ?? []), c]);
  for (const cs of byPoint.values()) {
    const spoken = cs.filter((c) => !c.tags.some((t) => t.name === 'stance' && t.value === 'silence'));
    const firstChoice = cs[0] as InkFile['choices'][number];
    if (spoken.length > 4) add(firstChoice.line, firstChoice.col, 'E-SCENE-STRIP', `${spoken.length} lines at one choice point: a strip has four cells`);
  }
  const budget = bundle?.tuning.prologue.wordBudget;
  const words = chunk.words[knot.name] ?? 0;
  if (budget !== undefined && words > budget) add(knot.line, knot.col, 'E-BUDGET', `knot ${knot.name}: ${words} on-screen words on its longest path (budget ${budget})`);
  void input;
}
