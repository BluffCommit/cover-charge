// The content checker: YAML tables and ink, checked together. Pure: give it the files,
// get findings back. tools/content/check.ts reads the disk and prints.
import type { z } from 'zod';
import { checkCondition, parseCondition, type CondRef } from '../../../src/content-runtime/expr-full.ts';
import { HEADER_TAG_NAMES } from '../../../src/content-runtime/ink-format.ts';
import { CODES, isError, sortFindings, type Code, type Finding } from './findings.ts';
import { compileChunk, inkChunks } from './ink-compile.ts';
import { scanInk, type InkFile, type InkKnot, type InkTag } from './ink-source.ts';
import { parseMarkup, shownWords, type Markup } from './markup.ts';
import {
  AnchorSchema,
  ArcSchema,
  BarkSchema,
  BeatSchema,
  CrumbSchema,
  EchoSchema,
  EXTERNAL_TYPES,
  ExpressionsSchema,
  ExternalSchema,
  FlagDefSchema,
  FlagRegistrySchema,
  ThreadSchema,
  TuningSchema,
  type Anchor,
  type Arc,
  type Bark,
  type Beat,
  type Crumb,
  type Echo,
  type Expressions,
  type ExternalType,
  type Thread,
} from './schemas.ts';
import { YamlSource, type Pos, type YamlPath } from './yaml-source.ts';

export interface CheckInput {
  /** Content files by path relative to the content root, forward slashes. */
  files: Record<string, string>;
  /** A flag registry (a YAML list of rows with ids); path as it should print. */
  flags?: { path: string; text: string };
  /** The expressions registry; path as it should print. */
  expressions?: { path: string; text: string };
  /**
   * For a partial tree: `resolves.<type>` lists ids defined outside it (knots, anchors,
   * threads, barks, echoes, crumbs, flags), `entered` lists knots played from outside it.
   */
  external?: { path: string; text: string };
}

export interface CheckOutput {
  findings: Finding[];
  errors: number;
  warnings: number;
  /** Rules of the format this checker does not run yet. */
  deferred: string[];
  /** What was skipped or adapted, so a clean run is not read as more than it is. */
  notes: string[];
  stats: { yaml: number; ink: number; chunks: number; knots: number; lines: number; choices: number; conditions: number };
}

/** Rules of the format that this checker does not run yet. */
export const DEFERRED = [
  'graded strips (an option without #event where others carry one)',
  'authored tickets (beats that circle a night; spacing; after-ticket lead time)',
  'orders: recipe, call bottle, garnish and +tall against the recipe and bottle tables (the syntax is checked)',
  'line fit (phone strip and desktop band, measured with the font)',
  'three or more NPC lines in a row without a choice or beat',
  'word budget per night, longest path',
  'busy rule dry run',
  'anchors: truth consistent with the thread, hedge share per thread, decoy lines only on decoy threads',
  'onboarding table',
  'decisions: every decision flag read by an ending or epilogue; decision flags set only where decisions.yaml allows',
  'the Book fact knots',
  'source reliability share',
  'concurrent anchor conversations per night',
  'decoy pairs: tell and cross-source contradiction',
  'echo coverage',
  'flags: set somewhere, read somewhere, minor flags never gate whether',
  'bump rule (no positive delta reachable from an accept_bump knot)',
  'endings sweep',
  'beats: opens <= latest, placement and default forms, relay knots',
  'references to tables not read yet: speakers and NPCs, recipes, levers, labels, interventions, decoys, asks, bookings, cues, presets and assets',
];

const ID = /^[a-z][a-z0-9_]*$/;
const AUTHOR_MARK = /\b(TODO|TK|XXX)\b/g;
const LEDGER_TAGS = new Set(['rapport', 'standing', 'heat', 'pressure', 'name', 'tips', 'cash']);
const HEADER_TAGS = new Set<string>(HEADER_TAG_NAMES);
export const KNOT_KINDS = [
  'beat',
  'arc',
  'fragment',
  'exchange',
  'talk',
  'vidal_note',
  'correa',
  'monday',
  'booking',
  'straight_card',
  'ending',
  'epilogue',
] as const;
/** Kinds the night composer places by itself, so nothing has to divert to them (fragments by file). */
const COMPOSER_KINDS = new Set(['fragment', 'exchange', 'talk', 'vidal_note']);
const STANCES =['warm', 'flat', 'deflect', 'laugh', 'ask', 'silence', 'spanish', 'redirect', 'hold'];
const ORDER = /^[a-z][a-z0-9_]*(@[a-z][a-z0-9_]*)?(-[a-z][a-z0-9_]*)?(\+tall)?$/;

type TagRule = { value: 'none' } | { value: 'id' } | { value: 'text' } | { value: 'number' } | { value: 'enum'; of: string[] } | { value: 'custom' };
const LINE_TAGS: Record<string, TagRule> = {
  ch: { value: 'enum', of: ['s1', 's2', 's3', 'well', 'room', 'wall'] },
  tell: { value: 'custom' },
  expr: { value: 'id' },
  act: { value: 'id' },
  truth: { value: 'enum', of: ['true', 'false', 'embellished', 'planted', 'decoy'] },
  thread: { value: 'id' },
  guarded: { value: 'none' },
  spoken: { value: 'id' },
  lang: { value: 'enum', of: ['es'] },
  gloss: { value: 'text' },
  pause: { value: 'number' },
  voice: { value: 'id' },
  sfx: { value: 'id' },
  music: { value: 'id' },
  wait: { value: 'custom' },
  set: { value: 'id' },
  clear: { value: 'id' },
  event: { value: 'id' },
  house: { value: 'id' },
  label: { value: 'id' },
  crumb: { value: 'id' },
  // Puts a named customer's order bark up at this line; the knot's next #wait:serve holds for it.
  order: { value: 'id' },
  seen: { value: 'id' },
  echo: { value: 'id' },
  intervene: { value: 'id' },
};
const CHOICE_TAGS: Record<string, TagRule> = {
  stance: { value: 'enum', of: STANCES },
  hint: { value: 'text' },
  lever: { value: 'id' },
  act: { value: 'id' },
  correct: { value: 'none' },
};

interface Row<T> {
  row: T;
  src: YamlSource;
  at: YamlPath;
}

export function checkContent(input: CheckInput): CheckOutput {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const add = (path: string, pos: Pos, code: Code, message: string) => findings.push({ path, line: pos.line, col: pos.col, code, message });
  const unchecked = new Map<string, Set<string>>();
  const skip = (what: string, example: string) => {
    const s = unchecked.get(what) ?? new Set<string>();
    s.add(example);
    unchecked.set(what, s);
  };

  // ---- YAML -------------------------------------------------------------------------
  const paths = Object.keys(input.files).sort();
  const yamlPaths = paths.filter((p) => /\.ya?ml$/.test(p));
  const sources = new Map<string, YamlSource>();
  for (const p of yamlPaths) {
    const src = new YamlSource(p, input.files[p] as string);
    for (const e of src.errors) add(p, e.pos, 'E-YAML', e.message);
    sources.set(p, src);
  }

  const zodIssues = (src: YamlSource, base: YamlPath, error: z.ZodError) => {
    for (const iss of error.issues) {
      const rel = iss.path.map((s) => (typeof s === 'number' ? s : String(s)));
      const p = [...base, ...rel];
      const where = rel.join('.');
      if (iss.code === 'unrecognized_keys') {
        for (const k of iss.keys) add(src.path, src.keyAt(p, k), 'E-SCHEMA', `${where ? where + ': ' : ''}unknown key "${k}"`);
      } else if (iss.code === 'invalid_type' && /received undefined/.test(iss.message)) {
        add(src.path, src.at(p), 'E-SCHEMA', `missing "${where}"`);
      } else {
        add(src.path, src.at(p), 'E-SCHEMA', `${where ? where + ': ' : ''}${iss.message}`);
      }
    }
  };
  const list = <T>(p: string, schema: z.ZodType<T>): Row<T>[] => {
    const src = sources.get(p);
    if (!src || src.errors.length) return [];
    if (src.data === null || src.data === undefined) return [];
    if (!Array.isArray(src.data)) {
      add(p, src.at([]), 'E-SCHEMA', 'expected a list of rows');
      return [];
    }
    const rows: Row<T>[] = [];
    src.data.forEach((raw: unknown, i: number) => {
      const r = schema.safeParse(raw);
      if (r.success) rows.push({ row: r.data, src, at: [i] });
      else zodIssues(src, [i], r.error);
    });
    return rows;
  };
  /** Ids of every row, valid or not, so one bad row does not hide its id from references. */
  const rawIds = (p: string): string[] => {
    const d = sources.get(p)?.data;
    return Array.isArray(d) ? d.map((r: unknown) => (r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined)).filter((x): x is string => typeof x === 'string') : [];
  };

  const known = new Set(['tuning.yaml', 'data/anchors.yaml', 'data/threads.yaml', 'data/beats.yaml', 'data/arcs.yaml', 'data/echoes.yaml', 'data/crumbs.yaml', 'data/flags.yaml']);
  const barkPaths = yamlPaths.filter((p) => /^data\/barks\/[^/]+\.ya?ml$/.test(p));
  for (const p of yamlPaths) if (!known.has(p) && !barkPaths.includes(p)) notes.push(`not checked yet: ${p}`);
  for (const p of paths) if (!/\.ya?ml$/.test(p) && !/^ink\/.+\.ink$/.test(p)) notes.push(`not content: ${p}`);

  const anchors = list('data/anchors.yaml', AnchorSchema);
  const threads = list('data/threads.yaml', ThreadSchema);
  const beats = list('data/beats.yaml', BeatSchema);
  const arcs = list('data/arcs.yaml', ArcSchema);
  const echoes = list('data/echoes.yaml', EchoSchema);
  const crumbs = list('data/crumbs.yaml', CrumbSchema);
  const barks: Row<Bark>[] = barkPaths.flatMap((p) => list(p, BarkSchema));

  let events = new Set<string>();
  let house = new Set<string>();
  const tuningSrc = sources.get('tuning.yaml');
  if (!tuningSrc) notes.push('no tuning.yaml: every #event and #house id is reported');
  else if (!tuningSrc.errors.length) {
    const t = TuningSchema.safeParse(tuningSrc.data ?? {});
    if (t.success) {
      events = new Set(Object.keys(t.data.events ?? {}));
      house = new Set(Object.keys(t.data.house ?? {}));
    } else zodIssues(tuningSrc, [], t.error);
  }

  // Flag registry: data/flags.yaml in the tree, and/or --flags.
  let flagRegistry: Set<string> | null = null;
  let flagRegistryName = '';
  if (sources.has('data/flags.yaml')) {
    flagRegistry = new Set(rawIds('data/flags.yaml'));
    flagRegistryName = 'data/flags.yaml';
    list('data/flags.yaml', FlagDefSchema);
  }
  if (input.flags) {
    const src = new YamlSource(input.flags.path, input.flags.text);
    for (const e of src.errors) add(src.path, e.pos, 'E-YAML', e.message);
    if (!src.errors.length) {
      const r = FlagRegistrySchema.safeParse(src.data ?? []);
      if (!r.success) zodIssues(src, [], r.error);
      else {
        flagRegistry = new Set([...(flagRegistry ?? []), ...r.data.map((x) => x.id)]);
        flagRegistryName = flagRegistryName ? `${flagRegistryName} or ${input.flags.path}` : input.flags.path;
      }
    }
  }
  if (!flagRegistry) notes.push('no flag registry (data/flags.yaml or --flags): flags are reported as warnings');

  let registry: Expressions | null = null;
  if (input.expressions) {
    const src = new YamlSource(input.expressions.path, input.expressions.text);
    for (const e of src.errors) add(src.path, e.pos, 'E-YAML', e.message);
    if (!src.errors.length) {
      const r = ExpressionsSchema.safeParse(src.data);
      if (r.success) registry = r.data;
      else zodIssues(src, [], r.error);
    }
  } else notes.push('no expressions registry (--expressions): #expr, #tell and #act ids are not checked');

  // What a partial tree borrows: ids that resolve outside it, knots entered from outside it.
  const external = new Map<ExternalType, Set<string>>();
  const entered: Array<{ id: string; pos: Pos }> = [];
  let externalSrc: YamlSource | null = null;
  if (input.external) {
    const src = new YamlSource(input.external.path, input.external.text);
    for (const e of src.errors) add(src.path, e.pos, 'E-YAML', e.message);
    if (!src.errors.length) {
      const r = ExternalSchema.safeParse(src.data ?? {});
      if (!r.success) zodIssues(src, [], r.error);
      else {
        externalSrc = src;
        for (const t of EXTERNAL_TYPES) external.set(t, new Set(r.data.resolves?.[t] ?? []));
        (r.data.entered ?? []).forEach((id, i) => entered.push({ id, pos: src.at(['entered', i]) }));
      }
    }
  }
  const borrowedUses = new Map<string, number>();
  /** True when `id` is declared as resolving outside the tree; counts the use for the notes. */
  const borrowed = (type: ExternalType, id: string): boolean => {
    if (!external.get(type)?.has(id)) return false;
    const k = `${type} ${id}`;
    borrowedUses.set(k, (borrowedUses.get(k) ?? 0) + 1);
    return true;
  };

  // ---- Ink --------------------------------------------------------------------------
  const inkPaths = paths.filter((p) => /^ink\/.+\.ink$/.test(p));
  const scans: InkFile[] = inkPaths.map((p) => scanInk(p, input.files[p] as string));
  const chunks = inkChunks(inkPaths);
  let protectedSpans = 0;
  for (const files of chunks.values()) {
    const r = compileChunk(Object.fromEntries(files.map((p) => [p, input.files[p] as string])));
    findings.push(...r.findings);
    protectedSpans += r.protectedSpans;
  }
  if (protectedSpans) {
    notes.push(
      `${protectedSpans} inline markup span(s) protected before inkjs compiled them: as written, "|" inside [[…]] and {m:…|f:…}, {name}, {sig} are ink syntax, not text`,
    );
  }

  // ---- Indexes ----------------------------------------------------------------------
  const knots = new Map<string, InkKnot>();
  for (const f of scans) {
    for (const k of f.knots) {
      const prev = knots.get(k.name);
      if (prev) add(f.path, { line: k.line, col: k.col }, 'E-ID-DUP', `knot "${k.name}" is also defined at ${prev.file}:${prev.line}`);
      else knots.set(k.name, k);
    }
  }
  const kindOf = (k: InkKnot) => k.header.find((t) => t.name === 'kind')?.value ?? null;

  const dupCheck = <T extends { id: string }>(rows: Row<T>[], what: string) => {
    const seen = new Map<string, Row<T>>();
    for (const r of rows) {
      const prev = seen.get(r.row.id);
      if (prev) add(r.src.path, r.src.at([...r.at, 'id']), 'E-ID-DUP', `${what} "${r.row.id}" is also defined at ${prev.src.path}:${prev.src.at([...prev.at, 'id']).line}`);
      else seen.set(r.row.id, r);
    }
  };
  dupCheck(anchors, 'anchor');
  dupCheck(threads, 'thread');
  dupCheck(beats, 'beat');
  dupCheck(arcs, 'arc');
  dupCheck(echoes, 'echo');
  dupCheck(crumbs, 'crumb');
  dupCheck(barks, 'bark');

  const anchorById = new Map<string, Anchor>(anchors.map((r) => [r.row.id, r.row]));
  const anchorIds = new Set([...anchorById.keys(), ...rawIds('data/anchors.yaml')]);
  const threadById = new Map<string, Thread>(threads.map((r) => [r.row.id, r.row]));
  const threadIds = new Set([...threadById.keys(), ...rawIds('data/threads.yaml')]);
  const barkById = new Map<string, Bark>(barks.map((r) => [r.row.id, r.row]));
  const barkIds = new Set([...barkById.keys(), ...barkPaths.flatMap(rawIds)]);
  const echoIds = new Set([...echoes.map((r) => r.row.id), ...rawIds('data/echoes.yaml')]);
  const crumbIds = new Set([...crumbs.map((r) => r.row.id), ...rawIds('data/crumbs.yaml')]);
  const haveAnchors = sources.has('data/anchors.yaml');
  const haveThreads = sources.has('data/threads.yaml');

  /** Unique anchor value for a display text of a kind, for anchors written without an id. */
  const anchorByText = (kind: string, display: string): string | null => {
    const want = display.trim().toLowerCase();
    const hits = anchors.filter((r) => r.row.kind === kind && [r.row.label, ...(r.row.aliases ?? [])].some((s) => s.toLowerCase() === want));
    return hits.length === 1 ? (hits[0] as Row<Anchor>).row.id : null;
  };

  // ---- Shared checks ----------------------------------------------------------------
  const played = new Set<string>();
  const knotRef = (path: string, pos: Pos, ref: string, what: string, wantKind?: string) => {
    const [k, st] = ref.split('.') as [string, string | undefined];
    const def = knots.get(k);
    if (!def) {
      if (!borrowed('knots', k)) add(path, pos, 'E-REF-KNOT', `${what} "${ref}": no such knot`);
      return;
    }
    played.add(k);
    if (st !== undefined && !def.stitches.includes(st)) add(path, pos, 'E-REF-KNOT', `${what} "${ref}": knot ${k} has no stitch ${st}`);
    if (wantKind && kindOf(def) !== wantKind) add(path, pos, 'E-REF-KNOT', `${what} "${ref}" is a kind:${kindOf(def) ?? '(none)'} knot, not kind:${wantKind}`);
  };
  const flagRef = (path: string, pos: Pos, id: string, how: 'read' | 'set') => {
    if (borrowed('flags', id)) return;
    if (flagRegistry) {
      if (!flagRegistry.has(id)) add(path, pos, 'E-FLAG-UNDECLARED', `flag "${id}" (${how}) is not in ${flagRegistryName}`);
    } else add(path, pos, 'W-FLAG-UNDECLARED', `flag "${id}" (${how}): no flag registry given`);
  };
  const authorMarks = (path: string, text: string, posAt: (offset: number) => Pos) => {
    for (const m of text.matchAll(AUTHOR_MARK)) add(path, posAt(m.index ?? 0), 'E-AUTHOR-MARK', `"${m[0]}" in shipped text`);
  };
  let conditionCount = 0;
  const condition = (path: string, src: string, posAt: (offset: number) => Pos) => {
    conditionCount++;
    const parsed = parseCondition(src);
    for (const iss of parsed.issues) add(path, posAt(iss.at.start), 'E-EXPR-SYNTAX', `${iss.message} (condition: ${src})`);
    if (!parsed.ast) return;
    const typed = checkCondition(parsed.ast);
    for (const iss of typed.issues) {
      const code: Code = iss.kind === 'path' ? 'E-EXPR-PATH' : iss.kind === 'value' ? 'E-EXPR-VALUE' : iss.kind === 'syntax' ? 'E-EXPR-SYNTAX' : 'E-EXPR-TYPE';
      add(path, posAt(iss.at.start), code, `${iss.message} (condition: ${src})`);
    }
    for (const ref of typed.refs) condRef(path, ref, posAt(ref.at.start));
  };
  const condRef = (path: string, ref: CondRef, pos: Pos) => {
    switch (ref.kind) {
      case 'flag':
        flagRef(path, pos, ref.id, 'read');
        return;
      case 'knot': {
        const [k, st] = ref.id.split('.') as [string, string | undefined];
        const def = knots.get(k);
        if (!def) {
          if (!borrowed('knots', k)) add(path, pos, 'E-EXPR-ID', `seen.${ref.id}: no such knot`);
        }
        else if (st !== undefined && !def.stitches.includes(st)) add(path, pos, 'E-EXPR-ID', `seen.${ref.id}: knot ${k} has no stitch ${st}`);
        return;
      }
      case 'thread':
        if (borrowed('threads', ref.id)) return;
        if (!haveThreads) skip('thread ids in conditions (no data/threads.yaml)', ref.id);
        else if (!threadIds.has(ref.id)) add(path, pos, 'E-EXPR-ID', `no thread "${ref.id}"`);
        return;
      default:
        skip(`${ref.kind} ids in conditions (no table read yet)`, ref.id);
    }
  };

  /** Anchor rules for one line of text: ink lines and bark rows. */
  const anchorRules = (path: string, linePos: Pos, posAt: (offset: number) => Pos, mk: Markup, truth: string | undefined, thread: string | undefined) => {
    if (!mk.anchors.length) return;
    const missing = [truth === undefined ? '#truth' : '', thread === undefined ? '#thread' : ''].filter(Boolean);
    if (missing.length) add(path, linePos, 'E-ANCHOR-TAGS', `a line with anchors needs ${missing.join(' and ')}`);
    const n = mk.anchors.length;
    if (truth === 'planted') {
      if (n !== 3) add(path, linePos, 'E-ANCHOR-PLANTED', `a planted line carries exactly 3 anchors, not ${n}`);
    } else if (n > 2) add(path, linePos, 'E-ANCHOR-COUNT', `${n} anchors on one line (at most 2)`);
    const falses = mk.anchors.filter((a) => a.isFalse);
    if (truth === 'embellished' && falses.length !== 1) add(path, linePos, 'E-ANCHOR-EMBELLISHED', `an embellished line carries exactly one [[!…]] anchor, not ${falses.length}`);
    for (const a of truth === 'embellished' ? [] : falses) add(path, posAt(a.offset), 'E-ANCHOR-EMBELLISHED', '[[!…]] belongs only on a #truth:embellished line');
    const th = thread !== undefined ? threadById.get(thread) : undefined;
    const slots = th ? new Set([...Object.keys(th.truth), ...Object.keys(th.supporting ?? {})]) : null;
    if (slots && (slots.has('role') || slots.has('link'))) slots.add('who');
    for (const a of mk.anchors) {
      const pos = posAt(a.offset);
      const id = a.id ?? anchorByText(a.kind, a.display);
      if (id !== null && !anchorIds.has(id) && borrowed('anchors', id)) {
        // Defined outside this tree: nothing to resolve here.
      } else if (!haveAnchors) skip('anchor values (no data/anchors.yaml)', a.id ?? a.display);
      else if (a.id === null && id === null) add(path, pos, 'E-REF-ANCHOR', `"${a.display}" is not the label or alias of exactly one ${a.kind} value: add the id`);
      else if (id !== null && !anchorIds.has(id)) add(path, pos, 'E-REF-ANCHOR', `no anchor value "${id}"`);
      const value = id !== null ? anchorById.get(id) : undefined;
      if (value && value.kind !== a.kind) add(path, pos, 'E-ANCHOR-KIND', `"${id}" is a ${value.kind} value used as ${a.kind}`);
      if (slots && !slots.has(a.kind)) add(path, pos, 'E-ANCHOR-SLOT', `thread ${thread} has no ${a.kind} slot (${[...slots].join(', ')})`);
    }
  };

  // ---- Ink rules --------------------------------------------------------------------
  let lineCount = 0;
  let choiceCount = 0;
  for (const f of scans) {
    const P = f.path;
    for (const v of f.vars) add(P, v, 'E-VAR', 'VAR is not allowed; use CONST');
    for (const a of f.authorLines) add(P, a, 'E-AUTHOR-MARK', `author mark: ${a.message}`);
    for (const b of f.badTests) add(P, b, 'E-EXPR-SYNTAX', b.message);
    for (const c of f.conditions) condition(P, c.src, (o) => ({ line: c.line, col: c.col + o }));
    for (const d of f.diverts) if (d.from !== d.target.split('.')[0]) played.add(d.target.split('.')[0] as string);

    for (const k of f.knots) {
      if (k.isFunction) continue;
      const at = { line: k.line, col: k.col };
      const kinds = k.header.filter((t) => t.name === 'kind');
      if (kinds.length === 0) add(P, at, 'E-KNOT-HEADER', `knot ${k.name} has no "# kind:" header tag`);
      if (kinds.length > 1) add(P, at, 'E-KNOT-HEADER', `knot ${k.name} has ${kinds.length} kind tags`);
      for (const t of k.header) {
        const pos = { line: t.line, col: t.col };
        if (!HEADER_TAGS.has(t.name)) add(P, pos, 'E-KNOT-HEADER', `#${t.raw} is not a header tag (kind, once, accept_bump); a line tag needs a line below it`);
        else if (t.name === 'kind' && !(KNOT_KINDS as readonly string[]).includes(t.value ?? '')) add(P, pos, 'E-KNOT-HEADER', `unknown knot kind "${t.value ?? ''}" (${KNOT_KINDS.join(', ')})`);
        else if (t.name !== 'kind' && t.value !== null) add(P, pos, 'E-KNOT-HEADER', `#${t.name} takes no value`);
      }
    }

    // Which spoken line receives each tag-only line's tags (for speaker-based checks).
    const receiver = new Map<string, string | null>();
    for (const l of f.lines) for (const p of l.pending) receiver.set(`${p.line}:${p.col}`, l.speaker);

    for (const tl of f.tagLines) {
      for (const t of tl.tags) tag(P, tl.line, t, 'line', receiver.get(`${tl.line}:${t.col}`) ?? null, null);
    }

    for (const l of f.lines) {
      lineCount++;
      const lp = { line: l.line, col: l.col };
      const at = (o: number) => ({ line: l.line, col: l.textCol + o });
      if (l.problem) add(P, lp, 'E-LINE', l.problem);
      const mk = parseMarkup(l.text);
      for (const iss of mk.issues) add(P, at(iss.offset), 'E-MARKUP', iss.message);
      authorMarks(P, l.text, at);
      for (const t of l.tags) tag(P, l.line, t, 'line', l.speaker, mk);
      // Tags from tag-only lines above carry their own line; the line's own tags sit on it.
      const all: Array<InkTag & { line: number }> = [...l.pending, ...l.tags.map((t) => ({ ...t, line: l.line }))];
      const get = (name: string) => all.find((t) => t.name === name);
      anchorRules(P, lp, at, mk, get('truth')?.value ?? undefined, get('thread')?.value ?? undefined);
      // Spanish lines and their glosses.
      const lang = get('lang');
      const gloss = get('gloss');
      if (lang?.value === 'es' && !gloss) add(P, lp, 'E-GLOSS-MISSING', 'a #lang:es line needs #gloss:<English>');
      if (gloss && lang?.value !== 'es') add(P, { line: gloss.line, col: gloss.col }, 'E-TAG-VALUE', '#gloss on a line without #lang:es');
      if (gloss?.value) {
        const gAt = (o: number) => ({ line: gloss.line, col: gloss.valueCol + o });
        const gm = parseMarkup(gloss.value);
        for (const iss of gm.issues) add(P, gAt(iss.offset), 'E-MARKUP', `in the gloss: ${iss.message}`);
        authorMarks(P, gloss.value, gAt);
        const sig = (m: Markup) =>
          [...m.anchors.map((a) => `${a.isFalse ? '!' : ''}${a.kind}:${a.id ?? anchorByText(a.kind, a.display) ?? a.display}`), ...m.hedges.map(() => 'neg')].sort();
        const a = sig(mk);
        const b = sig(gm);
        if (a.join(' ') !== b.join(' ')) {
          add(P, { line: gloss.line, col: gloss.col }, 'E-GLOSS-ANCHORS', `the gloss carries [${b.join(', ')}], the line [${a.join(', ')}]`);
        }
      }
    }

    for (const c of f.choices) {
      choiceCount++;
      const at = (o: number) => ({ line: c.line, col: c.displayCol + o });
      const mk = parseMarkup(c.display);
      for (const iss of mk.issues) add(P, at(iss.offset), 'E-MARKUP', iss.message);
      authorMarks(P, c.display, at);
      const words = shownWords(mk);
      if (words > 10) add(P, at(0), 'E-CHOICE-WORDS', `option is ${words} words (at most 10)`);
      for (const t of c.tags) {
        // After "]" ink hands the tag to the line printed after the pick, not to the option.
        if (t.afterBracket && CHOICE_TAGS[t.name]) {
          add(P, { line: c.line, col: t.col }, 'E-CHOICE-TAG-PLACE', `#${t.name} after "]" never reaches the option; write it inside the brackets: [text #${t.raw}]`);
        } else tag(P, c.line, t, 'choice', 'you', null);
      }
    }
    // The option's own tags: the ones the player's choice actually carries.
    const own = (c: (typeof f.choices)[number]) => c.tags.filter((t) => !t.afterBracket);
    const byPoint = new Map<number, typeof f.choices>();
    for (const c of f.choices) byPoint.set(c.point, [...(byPoint.get(c.point) ?? []), c]);
    for (const cs of byPoint.values()) {
      const first = cs[0];
      if (!first) continue;
      const firstAt = { line: first.line, col: first.col };
      const silences = cs.filter((c) => own(c).some((t) => t.name === 'stance' && t.value === 'silence'));
      if (silences.length !== 1) add(P, firstAt, 'E-CHOICE-SILENCE', `choice point has ${silences.length} silence options (exactly 1)`);
      const stances = new Map<string, number>();
      for (const c of cs) {
        for (const t of own(c).filter((x) => x.name === 'stance' && x.value)) {
          const prev = stances.get(t.value as string);
          if (prev !== undefined) add(P, { line: c.line, col: t.col }, 'E-CHOICE-STANCE', `a second #stance:${t.value} at this choice point (first on line ${prev})`);
          else stances.set(t.value as string, c.line);
        }
      }
      // A correa knot grades the pick: exactly one option is the correct one, and never an ask.
      const knot = first.knot !== null ? knots.get(first.knot) : undefined;
      if (knot && kindOf(knot) === 'correa') {
        const correct = cs.filter((c) => own(c).some((t) => t.name === 'correct'));
        if (correct.length !== 1) add(P, firstAt, 'E-CORRECT-COUNT', `choice point in correa knot ${knot.name} has ${correct.length} #correct options (exactly 1)`);
        for (const c of correct) {
          const ask = own(c).find((t) => t.name === 'stance' && t.value === 'ask');
          if (ask) add(P, { line: c.line, col: ask.col }, 'E-CORRECT-ASK', 'a #correct option cannot be #stance:ask');
        }
      }
    }
  }

  /** One tag in its place. `mk` is the line's markup when the tag sits on a spoken line. */
  function tag(path: string, line: number, t: InkTag, place: 'line' | 'choice', speaker: string | null, mk: Markup | null) {
    const pos = { line, col: t.col };
    const vpos = { line, col: t.valueCol };
    const table = place === 'line' ? LINE_TAGS : CHOICE_TAGS;
    const rule = table[t.name];
    if (HEADER_TAGS.has(t.name)) {
      // Ink would deliver it as a tag of the next line; the runtime strips header tags from line tags.
      add(path, pos, 'E-HEADER-TAG-PLACE', `#${t.name} is a header tag: it belongs only in a knot header, right under the knot line`);
      return;
    }
    if (!rule) {
      if (LEDGER_TAGS.has(t.name)) add(path, pos, 'E-NUM-TAG', `#${t.raw}: there is no #${t.name} tag; story files carry no numbers, use #event:<id>`);
      else if (place === 'choice' && LINE_TAGS[t.name]) add(path, pos, 'E-TAG-UNKNOWN', `#${t.name} is a line tag; put it on a line in the option's body`);
      else if (place === 'line' && CHOICE_TAGS[t.name]) add(path, pos, 'E-TAG-UNKNOWN', `#${t.name} is a choice tag; it belongs on a choice line`);
      else add(path, pos, 'E-TAG-UNKNOWN', `unknown tag #${t.name}`);
      return;
    }
    const v = t.value;
    const bad = (why: string) => add(path, vpos, 'E-TAG-VALUE', `#${t.raw}: ${why}`);
    switch (rule.value) {
      case 'none':
        if (v !== null) bad('takes no value');
        break;
      case 'id':
        if (!v || !ID.test(v)) return bad('needs a lower_snake id');
        break;
      case 'text':
        if (!v) return bad('needs text');
        break;
      case 'number':
        if (!v || !/^\d+(\.\d+)?$/.test(v)) return bad('needs a number of seconds');
        break;
      case 'enum':
        if (!v || !rule.of.includes(v)) return bad(`expected one of ${rule.of.join(', ')}`);
        break;
      case 'custom':
        if (t.name === 'wait') {
          const ok =
            v === 'serve' ||
            /^build:[a-z][a-z0-9_]*$/.test(v ?? '') ||
            /^dwell:\d+(\.\d+)?$/.test(v ?? '') ||
            /^hold:[a-z][a-z0-9_]*$/.test(v ?? '');
          if (!ok) return bad('expected wait:serve, wait:build:<recipe>, wait:dwell:<seconds> or wait:hold:<object>');
          if (v?.startsWith('build:')) skip('recipes in #wait:build (no recipe table read yet)', v.slice(6));
        } else if (t.name === 'tell') {
          const m = /^([a-z][a-z0-9_]*)(?:@(.+))?$/.exec(v ?? '');
          if (!m) return bad('expected #tell:<id> or #tell:<id>@<word>');
          const word = m[2];
          if (word && mk) {
            const re = new RegExp(`(^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu');
            if (!re.test(mk.shownM) && !re.test(mk.shownF)) bad(`"${word}" is not a word of this line`);
          }
        }
        break;
    }
    // References and registries.
    switch (t.name) {
      case 'thread':
        if (v && borrowed('threads', v)) break;
        if (!haveThreads) skip('thread ids in #thread (no data/threads.yaml)', v ?? '');
        else if (v && !threadIds.has(v)) add(path, vpos, 'E-REF-THREAD', `no thread "${v}"`);
        break;
      case 'event':
        if (v && !events.has(v)) add(path, vpos, 'E-NUM-EVENT', `no row "${v}" in tuning.yaml events`);
        break;
      case 'house':
        if (v && !house.has(v)) add(path, vpos, 'E-NUM-HOUSE', `no row "${v}" in tuning.yaml house`);
        break;
      case 'set':
      case 'clear':
        if (v) flagRef(path, vpos, v, 'set');
        break;
      case 'crumb':
        if (v && !crumbIds.has(v) && !borrowed('crumbs', v)) add(path, vpos, 'E-REF-CRUMB', `no crumb "${v}"`);
        break;
      case 'echo':
        if (v && !echoIds.has(v) && !borrowed('echoes', v)) add(path, vpos, 'E-REF-ECHO', `no echo "${v}"`);
        break;
      case 'order': {
        if (!v || borrowed('barks', v)) break;
        const b = barkById.get(v);
        if (!barkIds.has(v)) add(path, vpos, 'E-REF-BARK', `no bark "${v}"`);
        else if (b && b.bank !== 'order') add(path, vpos, 'E-TAG-VALUE', `#order:${v} is a ${b.bank} bark; #order names an order bark`);
        break;
      }
      case 'lever':
      case 'label':
      case 'intervene':
      case 'seen':
        if (v) skip(`#${t.name} ids (no table read yet)`, v);
        break;
      case 'expr':
      case 'tell':
      case 'act':
        if (registry && v && speaker) expressionTag(path, vpos, t.name, v.split('@')[0] as string, speaker, place);
        break;
    }
  }

  function expressionTag(path: string, pos: Pos, name: string, id: string, speaker: string, place: 'line' | 'choice') {
    const reg = registry as Expressions;
    const noBust = reg.no_bust?.[speaker];
    const row = reg.speakers[speaker] ?? (noBust ? undefined : reg.speakers['generic']);
    const who = reg.speakers[speaker] || noBust ? speaker : `${speaker} (generic)`;
    if (name === 'act') {
      const acts = new Set(Object.keys({ ...(row?.acts ?? {}), ...(noBust?.acts ?? {}) }));
      if (!acts.has(id)) add(path, pos, 'W-REG-ACT', `#act:${id} is not in ${place === 'choice' ? 'the bartender' : who}'s acts`);
      return;
    }
    if (noBust) {
      add(path, pos, name === 'expr' ? 'W-REG-EXPR' : 'W-REG-TELL', `${speaker} has no bust: no #${name}`);
      return;
    }
    if (name === 'expr') {
      if (!reg.expression_ids.includes(id)) return add(path, pos, 'W-REG-EXPR', `"${id}" is not an expression id (${reg.expression_ids.join(', ')})`);
      const own = new Set(row?.expr ?? []);
      let cur: string | undefined = id;
      const seen = new Set<string>();
      while (cur !== undefined && !own.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = row?.resolves?.[cur] ?? reg.fallback?.[cur];
      }
      if (cur === undefined || !own.has(cur)) add(path, pos, 'W-REG-EXPR', `${who} has no "${id}" face and no fallback to one`);
      return;
    }
    if ((reg.system_only_tells ?? []).includes(id)) return add(path, pos, 'W-REG-TELL', `"${id}" is played by the systems; writers never tag it`);
    const drug = Object.keys(reg.drug_sign_tells ?? {});
    if (drug.includes(id)) {
      if (row?.drug_signs !== 'allowed') add(path, pos, 'W-REG-TELL', `"${id}" is a drug-sign tell and ${who} does not allow them`);
      return;
    }
    const tells = new Set([...Object.keys(row?.tells ?? {}), ...Object.keys(reg.standard_tells ?? {})]);
    if (!tells.has(id)) add(path, pos, 'W-REG-TELL', `#tell:${id} is not in ${who}'s tells or the standard tells`);
  }

  // ---- YAML rules -------------------------------------------------------------------
  const pos = (r: { src: YamlSource; at: YamlPath }, ...rest: Array<string | number>) => r.src.at([...r.at, ...rest]);
  const cond = (r: { src: YamlSource; at: YamlPath }, src: string, ...rest: Array<string | number>) =>
    condition(r.src.path, src, (o) => r.src.charAt([...r.at, ...rest], o));
  const anchorValue = (r: Row<unknown>, value: string, slot: string, ...rest: Array<string | number>) => {
    const p = pos(r, ...rest);
    if (!anchorIds.has(value)) {
      if (borrowed('anchors', value)) return;
      if (haveAnchors) add(r.src.path, p, 'E-REF-ANCHOR', `no anchor value "${value}"`);
      else skip('anchor values (no data/anchors.yaml)', value);
      return;
    }
    const a = anchorById.get(value);
    if (a && slot !== 'link' && a.kind !== slot) add(r.src.path, p, 'E-ANCHOR-KIND', `"${value}" is a ${a.kind} value used as ${slot}`);
  };

  for (const r of anchors) {
    for (const [i, s] of [r.row.label, ...(r.row.aliases ?? [])].entries()) {
      authorMarks(r.src.path, s, (o) => r.src.charAt(i === 0 ? [...r.at, 'label'] : [...r.at, 'aliases', i - 1], o));
    }
  }
  for (const r of threads as Row<Thread>[]) {
    for (const [slot, v] of Object.entries(r.row.truth)) {
      if (typeof v === 'string') anchorValue(r, v, slot, 'truth', slot);
      else
        v.forEach((alt, i) => {
          if (typeof alt === 'string') return anchorValue(r, alt, slot, 'truth', slot, i);
          cond(r, alt.when, 'truth', slot, i, 'when');
          anchorValue(r, alt.value, slot, 'truth', slot, i, 'value');
        });
    }
    for (const [slot, vs] of Object.entries(r.row.supporting ?? {})) vs.forEach((v, i) => anchorValue(r, v, slot, 'supporting', slot, i));
    (r.row.outcomes ?? []).forEach((o, i) => {
      cond(r, o.when, 'outcomes', i, 'when');
      (o.sets ?? []).forEach((fl, j) => flagRef(r.src.path, pos(r, 'outcomes', i, 'sets', j), fl, 'set'));
    });
    for (const key of ['onHit', 'onMiss'] as const) {
      const v = r.row[key];
      if (Array.isArray(v)) v.forEach((alt, i) => cond(r, alt.when, key, i, 'when'));
    }
    const hit = r.row.onHit;
    skip('thread onHit/onMiss/outcome interventions, decoy pairs and files (no table read yet)', typeof hit === 'string' ? hit : hit.map((h) => h.value).join('|'));
  }
  for (const r of beats as Row<Beat>[]) {
    const b = r.row;
    knotRef(r.src.path, pos(r, 'knot'), b.knot, 'knot');
    if (b.note) knotRef(r.src.path, pos(r, 'note'), b.note, 'note', 'vidal_note');
    if ('knot' in b.defaultForm) knotRef(r.src.path, pos(r, 'defaultForm', 'knot'), b.defaultForm.knot, 'defaultForm');
    if (b.offShift) knotRef(r.src.path, pos(r, 'offShift', 'relayKnot'), b.offShift.relayKnot, 'relayKnot');
    cond(r, b.gate, 'gate');
    (b.flagsIn ?? []).forEach((fl, i) => flagRef(r.src.path, pos(r, 'flagsIn', i), fl, 'read'));
    (b.flagsOut ?? []).forEach((fl, i) => flagRef(r.src.path, pos(r, 'flagsOut', i), fl, 'set'));
    (b.echoOwed ?? []).forEach((e, i) => {
      if (!echoIds.has(e) && !borrowed('echoes', e)) add(r.src.path, pos(r, 'echoOwed', i), 'E-REF-ECHO', `no echo "${e}"`);
    });
    if (b.recapHint) barkRef(r, b.recapHint, 'recap_night', 'recapHint');
    (b.tickets ?? []).forEach((t, i) => {
      barkRef(r, t.order, 'order', 'tickets', i, 'order');
      if (t.after) knotRef(r.src.path, pos(r, 'tickets', i, 'after', 'knot'), t.after.knot, 'ticket after');
    });
  }
  function barkRef(r: Row<unknown>, id: string, bank: string, ...rest: Array<string | number>) {
    const b = barkById.get(id);
    if (!barkIds.has(id)) {
      if (!borrowed('barks', id)) add(r.src.path, pos(r, ...rest), 'E-REF-BARK', `no bark "${id}"`);
    } else if (b && b.bank !== bank) add(r.src.path, pos(r, ...rest), 'E-REF-BARK', `bark "${id}" is in bank ${b.bank}, not ${bank}`);
  }
  for (const r of arcs as Row<Arc>[]) {
    skip('NPC ids (no NPC table read yet)', r.row.npc);
    r.row.visits.forEach((v, i) => {
      knotRef(r.src.path, pos(r, 'visits', i, 'knot'), v.knot, 'visit');
      cond(r, v.gate, 'visits', i, 'gate');
    });
  }
  for (const r of echoes as Row<Echo>[]) {
    const e = r.row;
    if (e.trigger.when) cond(r, e.trigger.when, 'trigger', 'when');
    if (e.trigger.type === 'flag') flagRef(r.src.path, pos(r, 'trigger', 'key'), e.trigger.key, 'read');
    else skip(`echo trigger keys of type ${e.trigger.type} (no table read yet)`, e.trigger.key);
    if (e.content.knot) knotRef(r.src.path, pos(r, 'content', 'knot'), e.content.knot, 'content');
    if (e.content.bark && !barkIds.has(e.content.bark) && !borrowed('barks', e.content.bark)) add(r.src.path, pos(r, 'content', 'bark'), 'E-REF-BARK', `no bark "${e.content.bark}"`);
  }
  for (const r of crumbs as Row<Crumb>[]) authorMarks(r.src.path, r.row.label, (o) => r.src.charAt([...r.at, 'label'], o));
  for (const r of barks) {
    const b = r.row;
    const stem = (r.src.path.split('/').pop() ?? '').replace(/\.ya?ml$/, '');
    if (b.bank !== stem) add(r.src.path, pos(r, 'bank'), 'E-SCHEMA', `bank "${b.bank}" in barks/${stem}.yaml; a bank's rows live in barks/<bank>.yaml`);
    if (b.bank === 'lever_reaction' && b.lever === undefined) add(r.src.path, pos(r, 'bank'), 'E-SCHEMA', 'a lever_reaction row names its lever (lever: <id>)');
    if (b.bank !== 'lever_reaction' && b.lever !== undefined) add(r.src.path, pos(r, 'lever'), 'E-SCHEMA', `lever is for lever_reaction rows, not ${b.bank}`);
    if (b.lever !== undefined) skip('levers in lever_reaction rows (no levers table read yet)', b.lever);
    if (b.when) cond(r, b.when, 'when');
    if (b.thread && haveThreads && !threadIds.has(b.thread) && !borrowed('threads', b.thread)) add(r.src.path, pos(r, 'thread'), 'E-REF-THREAD', `no thread "${b.thread}"`);
    const at = (o: number) => r.src.charAt([...r.at, 'text'], o);
    const mk = parseMarkup(b.text);
    for (const iss of mk.issues) add(r.src.path, at(iss.offset), 'E-MARKUP', iss.message);
    authorMarks(r.src.path, b.text, at);
    anchorRules(r.src.path, pos(r, 'text'), at, mk, b.truth === undefined ? undefined : String(b.truth), b.thread);
    (b.order ?? []).forEach((o, i) => {
      if (!ORDER.test(o)) add(r.src.path, pos(r, 'order', i), 'E-ORDER', `"${o}" is not recipe[@bottle][-garnish][+tall]`);
    });
    for (const o of b.order ?? []) skip('recipes in orders (no recipe or bottle table read yet)', o.replace(/[@+-].*$/, ''));
  }

  // ---- Orphans ----------------------------------------------------------------------
  for (const e of entered) {
    if (knots.has(e.id)) played.add(e.id);
    else add(externalSrc?.path ?? '', e.pos, 'E-REF-KNOT', `entered from outside: no knot "${e.id}" in this tree`);
  }
  for (const k of knots.values()) {
    if (k.isFunction || played.has(k.name)) continue;
    const at = { line: k.line, col: k.col };
    const kind = kindOf(k);
    if (kind === 'fragment') {
      // The composer finds a thread's fragments by file: ink/threads/<thread>.ink.
      const thread = /^ink\/threads\/([a-z][a-z0-9_]*)\.ink$/.exec(k.file)?.[1];
      if (thread === undefined) add(k.file, at, 'W-ORPHAN-KNOT', `fragment ${k.name} is outside ink/threads/<thread>.ink, where the composer looks, and nothing diverts to it`);
      else if (haveThreads && !threadIds.has(thread) && !borrowed('threads', thread)) add(k.file, at, 'W-ORPHAN-KNOT', `fragment ${k.name} is in ink/threads/${thread}.ink and there is no thread "${thread}"`);
    } else if (kind === null || !COMPOSER_KINDS.has(kind)) {
      add(k.file, at, 'W-ORPHAN-KNOT', `no divert or table plays knot ${k.name} (kind:${kind ?? 'none'})`);
    }
  }

  if (externalSrc) {
    const src = externalSrc;
    const uses = [...borrowedUses].map(([k, n]) => `${k} (${n} use${n === 1 ? '' : 's'})`);
    const unused = [...external].flatMap(([t, ids]) => [...ids].filter((id) => !borrowedUses.has(`${t} ${id}`)).map((id) => `${t} ${id}`));
    notes.push(`borrowed from outside this tree (${src.path}): ${uses.length ? uses.join(', ') : 'nothing'}`);
    if (entered.length) notes.push(`entered from outside (${src.path}): ${entered.map((e) => e.id).join(', ')}`);
    if (unused.length) notes.push(`declared in ${src.path} but never needed from outside: ${unused.join(', ')}`);
  }
  for (const [what, ids] of unchecked) notes.push(`not resolved, ${what}: ${[...ids].slice(0, 6).join(', ')}${ids.size > 6 ? ', …' : ''}`);

  const sorted = sortFindings(dedupe(findings));
  const errors = sorted.filter((f) => isError(f.code)).length;
  return {
    findings: sorted,
    errors,
    warnings: sorted.length - errors,
    deferred: DEFERRED,
    notes,
    stats: {
      yaml: yamlPaths.length,
      ink: inkPaths.length,
      chunks: chunks.size,
      knots: knots.size,
      lines: lineCount,
      choices: choiceCount,
      conditions: conditionCount,
    },
  };
}

function dedupe(fs: Finding[]): Finding[] {
  const seen = new Set<string>();
  return fs.filter((f) => {
    const k = `${f.path}:${f.line}:${f.col}:${f.code}:${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Every code the checker can emit, for the tests. */
export const ALL_CODES = Object.keys(CODES) as Code[];
