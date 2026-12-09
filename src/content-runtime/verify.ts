// content:verify: check the committed bundles alone, with no content source at hand.
// CI runs this on every push; the build runs the same function before it writes.
// Pure: give it the files of content-dist/ and a SHA-256 function.
//
//   manifest   parses; names the validator version this code is; lists every file with its
//              hash and size, and nothing is missing or extra
//   bundle     parses against the schema; its own hash matches its body; every reference
//              resolves; each night is inside its word budget and its stored count is right
//   ink chunk  parses; loads in the runtime; every path of the prologue's knot is walked:
//              speakers have a tag, tags are ones the runtime plays, #event and #set ids
//              exist, each choice point has exactly one silence, options are ten words at
//              most, conditions parse, and the longest path fits the budget
import { EMPTY_SEASON, checkNight, checkSeason, fnv, nightWords } from './compile.ts';
import { parseExpr } from './expr.ts';
import { walkKnot } from './ink-walk.ts';
import { BundleSchema, InkChunkSchema, ManifestSchema, VALIDATOR_VERSION, type Bundle, type InkChunk } from './schema.ts';

export const MANIFEST = 'manifest.json';
export const BUNDLE = 'bundle.json';
export const chunkFile = (chunk: string): string => `ink/${chunk}.json`;

/** Line tags the runtime plays in a scene. Anything else in a shipped chunk fails the build. */
export const SCENE_TAGS = ['act', 'tell', 'expr', 'sfx', 'voice', 'music', 'pause', 'event', 'set', 'clear', 'wait', 'crumb', 'seen'] as const;
/** Objects a scene can ask the player to hold (#wait:hold:<object>). */
export const SCENE_HOLDS = ['letter'] as const;

export interface VerifyResult {
  problems: string[];
  bundle: Bundle | null;
  chunks: Record<string, InkChunk>;
}

export function verifyContent(files: Record<string, string>, sha256: (text: string) => string): VerifyResult {
  const problems: string[] = [];
  const bad = (file: string, message: string) => problems.push(`${file}: ${message}`);
  const json = (file: string): unknown => {
    const text = files[file];
    if (text === undefined) {
      bad(file, 'missing');
      return undefined;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      bad(file, 'is not JSON');
      return undefined;
    }
  };
  const zodProblems = (file: string, err: { issues: Array<{ path: PropertyKey[]; message: string }> }) => {
    for (const i of err.issues.slice(0, 12)) bad(file, `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
  };
  const result: VerifyResult = { problems, bundle: null, chunks: {} };

  // ---- manifest ---------------------------------------------------------------------
  const m = ManifestSchema.safeParse(json(MANIFEST));
  if (!m.success) {
    if (files[MANIFEST] !== undefined) zodProblems(MANIFEST, m.error);
    return result;
  }
  if (m.data.validator !== VALIDATOR_VERSION) {
    bad(MANIFEST, `built by validator ${m.data.validator}; this is ${VALIDATOR_VERSION}. Rebuild the content (npm run content:build).`);
  }
  for (const [file, want] of Object.entries(m.data.files)) {
    const text = files[file];
    if (text === undefined) {
      bad(file, 'listed in the manifest but missing');
      continue;
    }
    // A checkout may turn LF into CRLF; the hash is of the LF text the build wrote.
    if (sha256(text.replace(/\r\n/g, '\n')) !== want.sha256) bad(file, 'does not match its hash in the manifest (edited by hand, or a stale manifest)');
  }
  for (const file of Object.keys(files)) if (file !== MANIFEST && !m.data.files[file]) bad(file, 'is not listed in the manifest');

  // ---- bundle -----------------------------------------------------------------------
  const b = BundleSchema.safeParse(json(BUNDLE));
  if (!b.success) {
    if (files[BUNDLE] !== undefined) zodProblems(BUNDLE, b.error);
    return result;
  }
  const bundle = b.data;
  result.bundle = bundle;
  const { version: _v, hash, ...body } = bundle;
  if (fnv(JSON.stringify(body)) !== hash) bad(BUNDLE, 'hash does not match its body');
  const season = bundle.season ?? EMPTY_SEASON;
  for (const [nid, n] of Object.entries(bundle.nights)) {
    checkNight(n, bundle.rail, Object.keys(bundle.tuning.tiers), Object.keys(bundle.tuning.methods), season, (_code, message) => bad(BUNDLE, `night ${nid}: ${message}`));
    if (bundle.words[nid] !== nightWords(n)) bad(BUNDLE, `night ${nid}: stored word count ${bundle.words[nid]} is not the count of its lines (${nightWords(n)})`);
  }
  checkSeason(season, (_code, message) => bad(BUNDLE, message));
  for (const bg of new Set(Object.values(bundle.tuning.prologue.bag.background))) {
    if (!bundle.tuning.backgrounds[bg]) bad(BUNDLE, `the bag strip names background ${bg}, which has no row in tuning.backgrounds`);
  }

  // ---- ink chunks -------------------------------------------------------------------
  const chunkFiles = Object.keys(m.data.files).filter((f) => f.startsWith('ink/'));
  for (const file of chunkFiles) {
    const c = InkChunkSchema.safeParse(json(file));
    if (!c.success) {
      if (files[file] !== undefined) zodProblems(file, c.error);
      continue;
    }
    if (chunkFile(c.data.chunk) !== file) bad(file, `holds chunk ${c.data.chunk}`);
    result.chunks[c.data.chunk] = c.data;
  }
  const pro = bundle.prologue;
  if (pro) {
    const file = chunkFile(pro.chunk);
    const chunk = result.chunks[pro.chunk];
    if (!chunk) bad(BUNDLE, `the prologue's chunk ${pro.chunk} is not in the manifest (${file})`);
    else if (!chunk.knots[pro.knot]) bad(file, `no knot ${pro.knot}`);
    else {
      const budget = bundle.tuning.prologue.wordBudget;
      problems.push(...sceneProblems(chunk, pro.knot, bundle, budget).map((p) => `${file}: ${p}`));
    }
  }
  return result;
}

/** What the runtime would trip on in one scene knot, found by walking every path of it. */
export function sceneProblems(chunk: InkChunk, knot: string, bundle: Bundle, budget: number): string[] {
  const out: string[] = [];
  let walk;
  try {
    walk = walkKnot(chunk.story, knot);
  } catch (x) {
    return [`knot ${knot} does not run: ${(x as Error).message}`];
  }
  if (walk.truncated) out.push(`knot ${knot}: too many paths to walk`);
  const tags = new Set<string>(SCENE_TAGS);
  const flags = new Set(bundle.season.flags);
  for (const s of walk.speakers) if (!bundle.strings.prologue.speakers[s]) out.push(`knot ${knot}: speaker ${s} has no tag in strings.prologue.speakers`);
  for (const text of walk.unspoken) out.push(`knot ${knot}: a line is not "speaker: text" (${text.slice(0, 24)}…)`);
  for (const t of walk.lineTags) {
    if (!tags.has(t.name)) out.push(`knot ${knot}: #${t.name} is not a tag the scene runtime plays`);
    else if (t.name === 'event' && !(t.value !== null && t.value in bundle.season.events)) out.push(`knot ${knot}: #event:${t.value} has no row in the shipped events`);
    else if ((t.name === 'set' || t.name === 'clear') && !(t.value !== null && flags.has(t.value))) out.push(`knot ${knot}: #${t.name}:${t.value} is not a shipped flag`);
    else if (t.name === 'crumb' && !(t.value !== null && bundle.season.crumbs[t.value])) out.push(`knot ${knot}: #crumb:${t.value} is not a shipped crumb`);
    else if (t.name === 'wait') {
      const v = t.value ?? '';
      const hold = /^hold:([a-z][a-z0-9_]*)$/.exec(v)?.[1];
      const ok = /^dwell:\d+(\.\d+)?$/.test(v) || (hold !== undefined && (SCENE_HOLDS as readonly string[]).includes(hold));
      if (!ok) out.push(`knot ${knot}: #wait:${v} is not a wait a scene can play (dwell:<s>, hold:${SCENE_HOLDS.join('|')})`);
    }
  }
  for (const c of walk.conditions) {
    try {
      parseExpr(c);
    } catch (x) {
      out.push(`knot ${knot}: condition does not parse: ${(x as Error).message}`);
    }
  }
  // Every act a prop waits for is one the scene plays.
  const acts = new Set<string>();
  for (const t of walk.lineTags) if (t.name === 'act' && t.value) acts.add(t.value);
  for (const p of walk.points) for (const o of p.options) for (const t of o.tags) if (t.name === 'act' && t.value) acts.add(t.value);
  for (const [prop, verbs] of Object.entries(bundle.tuning.prologue.props)) {
    for (const [verb, act] of Object.entries(verbs)) if (!acts.has(act)) out.push(`knot ${knot}: tuning.prologue.props.${prop}.${verb} names #act:${act}, which the scene never plays`);
  }
  for (const p of walk.points) {
    if (p.silences !== 1) out.push(`knot ${knot}: the choice point at ${p.path} has ${p.silences} silence options (exactly 1)`);
    for (const o of p.options) if (o.words > 10) out.push(`knot ${knot}: option "${o.text.slice(0, 16)}…" is ${o.words} words (at most 10)`);
    if (p.options.length - p.silences > 4) out.push(`knot ${knot}: the choice point at ${p.path} has more than four lines`);
  }
  if (walk.words > budget) out.push(`knot ${knot}: ${walk.words} on-screen words on its longest path (budget ${budget})`);
  const stored = chunk.words[knot];
  if (stored !== walk.words) out.push(`knot ${knot}: stored word count ${stored} is not the walked count (${walk.words})`);
  return out;
}
