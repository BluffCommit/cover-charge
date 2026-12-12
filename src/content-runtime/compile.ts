// Compile content source (YAML text by relative path) into one validated bundle.
// Pure: no file system. tools/content/build.ts does the reading and writing.
//
// The night-one format is tuning.yaml, recipes.yaml, strings.yaml and nights/*.yaml. A file
// under m1/ with the same relative path is laid over its base file before validation
// (maps merge; list rows merge by id, or by position when a row has no id).
// The season rows a night plays (echo barks, crumbs, story events, flags) and the prologue's
// ink chunk are picked by the build from the season tables and passed in as `season`.
import { parse } from 'yaml';
import { parseExpr } from './expr.ts';
import { countWords, resolveMarkup } from './text.ts';

export { countWords, resolveMarkup };
import {
  BundleSchema,
  NightSchema,
  RecipesSchema,
  SeasonSchema,
  StringsSchema,
  TuningSchema,
  STATIONS,
  type Bundle,
  type Knot,
  type Night,
  type Rail,
  type Season,
} from './schema.ts';

/** One problem, with where it is: the file and the path inside its YAML. */
export interface Issue {
  file: string;
  path: Array<string | number>;
  code: 'E-N1-YAML' | 'E-N1-SCHEMA' | 'E-N1-REF' | 'E-N1-EXPR' | 'E-N1-RULE' | 'E-BUDGET';
  message: string;
}

export interface CompileResult {
  bundle: Bundle | null;
  /** `file: message`, one per issue. */
  errors: string[];
  issues: Issue[];
}

export interface SeasonInput {
  season: Season;
  prologue: { chunk: string; knot: string } | null;
}

export const EMPTY_SEASON: Season = { barks: {}, echoes: [], crumbs: {}, events: {}, flags: [] };
export const PATCH_DIR = 'm1/';

function knotWords(k: Knot): number {
  if (k.bark || k.ambience) return 0;
  let n = (k.lines ?? []).reduce((s, l) => s + countWords(l.text), 0);
  if (k.variants) n += Math.max(0, ...k.variants.map((v) => v.lines.reduce((s, l) => s + countWords(l.text), 0)));
  if (k.options) {
    n += k.options.choices.reduce((s, c) => s + countWords(c.text), 0);
    n += Math.max(0, ...k.options.choices.map((c) => (c.reply ? countWords(c.reply) : 0)));
  }
  return n;
}

/** Authored words on the night's longest path, barks excluded. */
export function nightWords(n: Night): number {
  const used = new Set<string>([...n.cues.map((c) => c.knot), ...Object.values(n.helpers), n.close.vidal, n.close.lalo]);
  let total = 0;
  for (const id of used) {
    const k = n.knots[id];
    if (k) total += knotWords(k);
  }
  total += Math.max(countWords(n.close.slip.good), countWords(n.close.slip.fine));
  total += countWords(n.napkin.title);
  return total;
}

export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Lay `over` on `base`: maps merge, list rows merge by id or by position, anything else is replaced. */
export function overlay(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (Array.isArray(base) && Array.isArray(over)) {
    const out = [...base];
    over.forEach((row, i) => {
      const rid = isMap(row) ? row['id'] : undefined;
      const at = rid !== undefined ? out.findIndex((b) => isMap(b) && b['id'] === rid) : i;
      if (at >= 0 && at < out.length) out[at] = overlay(out[at], row);
      else out.push(row);
    });
    return out;
  }
  if (isMap(base) && isMap(over)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(over)) out[k] = k in base ? overlay(base[k], v) : v;
    return out;
  }
  return over;
}
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Add = (code: Issue['code'], message: string, path?: Array<string | number>) => void;

/** Reference and rule checks on one night against the rail, the tuning and the season rows. */
export function checkNight(n: Night, rail: Rail, tiers: string[], methods: string[], season: Season, add: Add): void {
  const ref = (m: string, path?: Array<string | number>) => add('E-N1-REF', m, path);
  const arrivalIds = new Set(n.arrivals.map((a) => a.id));
  const speakers = new Set([...Object.keys(n.speakers), 'self', ...arrivalIds]);
  const flags = new Set([...season.flags, ...(n.localFlags ?? [])]);
  const flag = (id: string | undefined, what: string, path: Array<string | number>) => {
    // The night-one format's own flags (n1.*) are not season flags.
    if (id !== undefined && !id.includes('.') && season.flags.length && !flags.has(id)) ref(`${what}: flag ${id} is not in the flag registry`, path);
  };
  let last = -Infinity;
  n.arrivals.forEach((a, i) => {
    if (a.at < last) add('E-N1-RULE', `arrival ${a.id} is out of time order`, ['arrivals', i, 'at']);
    last = a.at;
    a.order.forEach((r, j) => {
      if (!rail.recipes[r]) ref(`arrival ${a.id}: unknown recipe ${r}`, ['arrivals', i, 'order', j]);
    });
    if (a.barkBy && !speakers.has(a.barkBy)) ref(`arrival ${a.id}: unknown speaker ${a.barkBy}`, ['arrivals', i, 'barkBy']);
    for (const k of ['ordered', 'served', 'quality'] as const) flag(a.flags?.[k], `arrival ${a.id}`, ['arrivals', i, 'flags', k]);
    if (a.oneMore) {
      const length = Object.values(n.phases).reduce((s, d) => s + d, 0);
      if (a.oneMore.order && !rail.recipes[a.oneMore.order]) ref(`arrival ${a.id}: unknown recipe ${a.oneMore.order}`, ['arrivals', i, 'oneMore', 'order']);
      if (a.oneMore.at <= a.at || a.oneMore.at >= length) add('E-N1-RULE', `arrival ${a.id}: oneMore must fall after the arrival and before the close (${length} s)`, ['arrivals', i, 'oneMore', 'at']);
    }
  });
  if (arrivalIds.size !== n.arrivals.length) add('E-N1-RULE', 'duplicate arrival ids', ['arrivals']);
  const knotLines = new Map<string, Set<string>>();
  const anchorIds = new Set<string>();
  for (const [kid, k] of Object.entries(n.knots)) {
    const at = ['knots', kid];
    if (!k.lines && !k.variants) add('E-N1-RULE', `knot ${kid} has no lines`, at);
    const ids = new Set<string>();
    const all = [
      ...(k.lines ?? []).map((l, i) => ({ l, path: [...at, 'lines', i] })),
      ...(k.variants ?? []).flatMap((v, vi) => v.lines.map((l, i) => ({ l, path: [...at, 'variants', vi, 'lines', i] }))),
    ];
    for (const { l, path } of all) {
      if (!speakers.has(l.who)) ref(`knot ${kid}: unknown speaker ${l.who}`, [...path, 'who']);
      if (l.id) ids.add(l.id);
      if (l.crumb && !season.crumbs[l.crumb]) ref(`knot ${kid}: unknown crumb ${l.crumb}`, [...path, 'crumb']);
      const words = resolveMarkup(l.text).split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, ''));
      (l.anchors ?? []).forEach((an, ai) => {
        anchorIds.add(an.id);
        if (!words.includes(an.word)) ref(`knot ${kid}: anchor word "${an.word}" not in its line`, [...path, 'anchors', ai, 'word']);
        flag(an.sets, `knot ${kid}`, [...path, 'anchors', ai, 'sets']);
      });
    }
    (k.variants ?? []).forEach((v, vi) => {
      if (v.when) tryExpr(`knot ${kid} variant`, v.when, add, [...at, 'variants', vi, 'when']);
    });
    if (k.options) {
      k.options.choices.forEach((c, ci) => {
        if (c.text.split(/\s+/).length > 10) add('E-N1-RULE', `knot ${kid}: option over 10 words`, [...at, 'options', 'choices', ci, 'text']);
      });
    }
    if (k.ambience) {
      // Bar talk is filler: it is overheard, it leads nowhere, and it is one person talking.
      const rule = (m: string, path: Array<string | number>) => add('E-N1-RULE', `knot ${kid}: bar talk ${m}`, path);
      if (k.free || k.bark) rule('cannot also be free or a bark', [...at, k.free ? 'free' : 'bark']);
      if (k.options) rule('cannot carry options', [...at, 'options']);
      for (const { l, path } of all) {
        if (l.anchors?.length) rule('cannot carry an anchor', [...path, 'anchors']);
        if (l.crumb) rule('cannot carry a crumb', [...path, 'crumb']);
        if (l.who !== 'self') rule("is said by the customer on its cue's channel (who: self)", [...path, 'who']);
      }
    }
    knotLines.set(kid, ids);
  }
  const cueIds = new Set(n.cues.map((c) => c.id));
  const channels = new Set<string>(['staff', ...STATIONS, ...arrivalIds]);
  n.cues.forEach((c, i) => {
    const at = ['cues', i];
    if (!n.knots[c.knot]) ref(`cue ${c.id}: unknown knot ${c.knot}`, [...at, 'knot']);
    if (!channels.has(c.channel)) ref(`cue ${c.id}: unknown channel ${c.channel}`, [...at, 'channel']);
    if (c.when) tryExpr(`cue ${c.id}`, c.when, add, [...at, 'when']);
    if (c.prefer) {
      tryExpr(`cue ${c.id}`, c.prefer, add, [...at, 'prefer']);
      if (c.until === undefined) add('E-N1-RULE', `cue ${c.id}: prefer needs until (the moment it stops waiting)`, [...at, 'prefer']);
    }
    if (n.knots[c.knot]?.ambience) {
      if (!arrivalIds.has(c.channel)) add('E-N1-RULE', `cue ${c.id}: bar talk needs a customer as its channel`, [...at, 'channel']);
      if (c.until === undefined) add('E-N1-RULE', `cue ${c.id}: bar talk needs a window (until)`, [...at, 'until']);
      if (c.stake || c.onEnd || c.onSkip) add('E-N1-RULE', `cue ${c.id}: bar talk carries no stake and moves nobody`, at);
    }
    if (c.after && !cueIds.has(c.after.cue)) ref(`cue ${c.id}: after unknown cue ${c.after.cue}`, [...at, 'after', 'cue']);
    if (c.until !== undefined && c.until < c.at) add('E-N1-RULE', `cue ${c.id}: until before at`, [...at, 'until']);
    for (const key of ['onEnd', 'onSkip'] as const) {
      const eff = c[key];
      if (eff && !arrivalIds.has(eff.leave)) ref(`cue ${c.id}: leave unknown ${eff.leave}`, [...at, key, 'leave']);
    }
  });
  for (const [h, k] of Object.entries(n.helpers)) if (!n.knots[k]) ref(`helper ${h}: unknown knot ${k}`, ['helpers', h]);
  for (const key of ['vidal', 'lalo'] as const) if (!n.knots[n.close[key]]) ref(`close: unknown knot ${n.close[key]}`, ['close', key]);
  n.napkin.heard.forEach((r, i) => {
    const [kid, lid] = r.split('.') as [string, string];
    if (!knotLines.get(kid)?.has(lid)) ref(`napkin: unknown line ${r}`, ['napkin', 'heard', i]);
  });
  n.napkin.candidates.forEach((c, i) => {
    if (!anchorIds.has(c.anchor)) ref(`napkin: unknown anchor ${c.anchor}`, ['napkin', 'candidates', i, 'anchor']);
  });
  for (const [anchor, f] of Object.entries(n.napkin.sets ?? {})) {
    if (!n.napkin.candidates.some((c) => c.anchor === anchor)) ref(`napkin: sets names ${anchor}, which is not a candidate`, ['napkin', 'sets', anchor]);
    flag(f, 'napkin', ['napkin', 'sets', anchor]);
  }
  flag(n.marks?.firstGood, 'marks', ['marks', 'firstGood']);
  // Recipes used tonight must resolve against the rail, tiers and methods.
  const bottles = new Set(rail.bottles.map((b) => b.id));
  for (const [rid, r] of Object.entries(rail.recipes)) {
    const rule = (m: string) => add('E-N1-RULE', m, ['#recipes', 'recipes', rid]);
    if (!tiers.includes(r.tier)) rule(`recipe ${rid}: unknown tier ${r.tier}`);
    let sawFill = false;
    r.steps.forEach((s, i) => {
      if ('pour' in s) {
        if (!bottles.has(s.pour)) rule(`recipe ${rid}: unknown bottle ${s.pour}`);
        if (!s.fill && !s.counts) rule(`recipe ${rid}: step ${i} needs counts or fill`);
        if (sawFill) rule(`recipe ${rid}: a fill must be the last pour`);
        if (s.fill) sawFill = true;
      } else {
        if (!methods.includes(s.method)) rule(`recipe ${rid}: unknown method ${s.method}`);
        if (i !== r.steps.length - 1) rule(`recipe ${rid}: the method must be the last step`);
      }
    });
  }
  const words = nightWords(n);
  if (words > n.wordBudget) add('E-BUDGET', `over the word budget: ${words} > ${n.wordBudget}`, ['wordBudget']);
}

/** Season rows against each other: an echo's bark exists; every condition parses. */
export function checkSeason(season: Season, add: Add): void {
  season.echoes.forEach((e, i) => {
    if (!season.barks[e.bark]) add('E-N1-REF', `echo ${e.id}: unknown bark ${e.bark}`, ['#season', 'echoes', i]);
    if (e.when) tryExpr(`echo ${e.id}`, e.when, add, ['#season', 'echoes', i]);
  });
  for (const [bid, b] of Object.entries(season.barks)) if (b.when) tryExpr(`bark ${bid}`, b.when, add, ['#season', 'barks', bid]);
}

function tryExpr(where: string, src: string, add: Add, path?: Array<string | number>): void {
  try {
    parseExpr(src);
  } catch (x) {
    add('E-N1-EXPR', `${where}: ${(x as Error).message}`, path);
  }
}

/** files: relative path (forward slashes) -> YAML text. Needs tuning.yaml, recipes.yaml, strings.yaml, nights/*.yaml. */
export function compile(files: Record<string, string>, input: SeasonInput = { season: EMPTY_SEASON, prologue: null }): CompileResult {
  const issues: Issue[] = [];
  const fail = (): CompileResult => ({ bundle: null, errors: issues.map((i) => `${i.file}: ${i.message}`), issues });
  const load = (path: string): unknown => {
    const text = files[path];
    if (text === undefined) {
      issues.push({ file: path, path: [], code: 'E-N1-YAML', message: 'missing' });
      return undefined;
    }
    let data: unknown;
    try {
      data = parse(text);
    } catch (x) {
      issues.push({ file: path, path: [], code: 'E-N1-YAML', message: (x as Error).message.split('\n')[0] ?? 'does not parse' });
      return undefined;
    }
    const patch = files[PATCH_DIR + path];
    if (patch !== undefined) {
      try {
        data = overlay(data, parse(patch) ?? undefined);
      } catch (x) {
        issues.push({ file: PATCH_DIR + path, path: [], code: 'E-N1-YAML', message: (x as Error).message.split('\n')[0] ?? 'does not parse' });
      }
    }
    return data;
  };
  const zod = (file: string, err: { issues: Array<{ path: PropertyKey[]; message: string }> }) => {
    for (const i of err.issues) {
      const path = i.path.map((s) => (typeof s === 'number' ? s : String(s)));
      issues.push({ file, path, code: 'E-N1-SCHEMA', message: `${path.join('.') || '(root)'}: ${i.message}` });
    }
  };
  const tuning = TuningSchema.safeParse(load('tuning.yaml'));
  if (!tuning.success) zod('tuning.yaml', tuning.error);
  const rail = RecipesSchema.safeParse(load('recipes.yaml'));
  if (!rail.success) zod('recipes.yaml', rail.error);
  const strings = StringsSchema.safeParse(load('strings.yaml'));
  if (!strings.success) zod('strings.yaml', strings.error);
  const season = SeasonSchema.safeParse(input.season);
  if (!season.success) zod('(season rows)', season.error);
  const nights: Record<string, Night> = {};
  for (const path of Object.keys(files).filter((p) => /^nights\/[^/]+\.ya?ml$/.test(p)).sort()) {
    const n = NightSchema.safeParse(load(path));
    if (!n.success) {
      zod(path, n.error);
      continue;
    }
    if (nights[n.data.id]) issues.push({ file: path, path: ['id'], code: 'E-N1-RULE', message: `duplicate night id ${n.data.id}` });
    nights[n.data.id] = n.data;
    if (rail.success && tuning.success && season.success) {
      checkNight(n.data, rail.data, Object.keys(tuning.data.tiers), Object.keys(tuning.data.methods), season.data, (code, message, p = []) => {
        // A path that starts with "#recipes" points into recipes.yaml.
        if (p[0] === '#recipes') issues.push({ file: 'recipes.yaml', path: p.slice(1), code, message });
        else issues.push({ file: path, path: p, code, message });
      });
    }
  }
  if (Object.keys(nights).length === 0) issues.push({ file: 'nights/', path: [], code: 'E-N1-YAML', message: 'no nights' });
  if (season.success) checkSeason(season.data, (code, message) => issues.push({ file: '(season rows)', path: [], code, message }));
  if (issues.length || !tuning.success || !rail.success || !strings.success || !season.success) return fail();
  const words = Object.fromEntries(Object.entries(nights).map(([k, n]) => [k, nightWords(n)]));
  const body = { tuning: tuning.data, rail: rail.data, strings: strings.data, nights, words, season: season.data, prologue: input.prologue };
  const bundle = { version: 2 as const, hash: fnv(JSON.stringify(body)), ...body };
  const check = BundleSchema.safeParse(bundle);
  if (!check.success) {
    zod('bundle', check.error);
    return fail();
  }
  return { bundle: check.data, errors: [], issues: [] };
}
