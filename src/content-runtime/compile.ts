// Compile content source (YAML text by relative path) into one validated bundle.
// Pure: no file system. tools/content/build.ts does the reading and writing.
import { parse } from 'yaml';
import { parseExpr } from './expr.ts';
import { countWords, resolveMarkup } from './text.ts';

export { countWords, resolveMarkup };
import {
  BundleSchema,
  NightSchema,
  RecipesSchema,
  StringsSchema,
  TuningSchema,
  STATIONS,
  type Bundle,
  type Knot,
  type Night,
  type Rail,
} from './schema.ts';

export interface CompileResult {
  bundle: Bundle | null;
  errors: string[];
}

function knotWords(k: Knot): number {
  if (k.bark) return 0;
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

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function zodErrors(file: string, err: { issues: Array<{ path: PropertyKey[]; message: string }> }): string[] {
  return err.issues.map((i) => `${file}: ${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
}

function checkNight(file: string, n: Night, rail: Rail, tiers: string[], methods: string[]): string[] {
  const e: string[] = [];
  const err = (m: string) => e.push(`${file}: ${m}`);
  const arrivalIds = new Set(n.arrivals.map((a) => a.id));
  const speakers = new Set([...Object.keys(n.speakers), 'self', ...arrivalIds]);
  let last = -Infinity;
  for (const a of n.arrivals) {
    if (a.at < last) err(`arrival ${a.id} is out of time order`);
    last = a.at;
    for (const r of a.order) if (!rail.recipes[r]) err(`arrival ${a.id}: unknown recipe ${r}`);
    if (a.barkBy && !speakers.has(a.barkBy)) err(`arrival ${a.id}: unknown speaker ${a.barkBy}`);
  }
  if (arrivalIds.size !== n.arrivals.length) err('duplicate arrival ids');
  const knotLines = new Map<string, Set<string>>();
  const anchorIds = new Set<string>();
  for (const [kid, k] of Object.entries(n.knots)) {
    if (!k.lines && !k.variants) err(`knot ${kid} has no lines`);
    const ids = new Set<string>();
    const all = [...(k.lines ?? []), ...(k.variants ?? []).flatMap((v) => v.lines)];
    for (const l of all) {
      if (!speakers.has(l.who)) err(`knot ${kid}: unknown speaker ${l.who}`);
      if (l.id) ids.add(l.id);
      const words = resolveMarkup(l.text).split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, ''));
      for (const an of l.anchors ?? []) {
        anchorIds.add(an.id);
        if (!words.includes(an.word)) err(`knot ${kid}: anchor word "${an.word}" not in its line`);
      }
    }
    for (const v of k.variants ?? []) if (v.when) tryExpr(`knot ${kid} variant`, v.when, err);
    if (k.options) {
      for (const c of k.options.choices) if (c.text.split(/\s+/).length > 10) err(`knot ${kid}: option over 10 words`);
    }
    knotLines.set(kid, ids);
  }
  const cueIds = new Set(n.cues.map((c) => c.id));
  const channels = new Set<string>(['staff', ...STATIONS, ...arrivalIds]);
  for (const c of n.cues) {
    if (!n.knots[c.knot]) err(`cue ${c.id}: unknown knot ${c.knot}`);
    if (!channels.has(c.channel)) err(`cue ${c.id}: unknown channel ${c.channel}`);
    if (c.when) tryExpr(`cue ${c.id}`, c.when, err);
    if (c.after && !cueIds.has(c.after.cue)) err(`cue ${c.id}: after unknown cue ${c.after.cue}`);
    if (c.until !== undefined && c.until < c.at) err(`cue ${c.id}: until before at`);
    for (const eff of [c.onEnd, c.onSkip]) if (eff && !arrivalIds.has(eff.leave)) err(`cue ${c.id}: leave unknown ${eff.leave}`);
  }
  for (const [h, k] of Object.entries(n.helpers)) if (!n.knots[k]) err(`helper ${h}: unknown knot ${k}`);
  for (const k of [n.close.vidal, n.close.lalo]) if (!n.knots[k]) err(`close: unknown knot ${k}`);
  for (const ref of n.napkin.heard) {
    const [kid, lid] = ref.split('.') as [string, string];
    if (!knotLines.get(kid)?.has(lid)) err(`napkin: unknown line ${ref}`);
  }
  for (const c of n.napkin.candidates) if (!anchorIds.has(c.anchor)) err(`napkin: unknown anchor ${c.anchor}`);
  // Recipes used tonight must resolve against the rail, tiers and methods.
  const bottles = new Set(rail.bottles.map((b) => b.id));
  for (const [rid, r] of Object.entries(rail.recipes)) {
    if (!tiers.includes(r.tier)) err(`recipe ${rid}: unknown tier ${r.tier}`);
    let sawFill = false;
    r.steps.forEach((s, i) => {
      if ('pour' in s) {
        if (!bottles.has(s.pour)) err(`recipe ${rid}: unknown bottle ${s.pour}`);
        if (!s.fill && !s.counts) err(`recipe ${rid}: step ${i} needs counts or fill`);
        if (sawFill) err(`recipe ${rid}: a fill must be the last pour`);
        if (s.fill) sawFill = true;
      } else {
        if (!methods.includes(s.method)) err(`recipe ${rid}: unknown method ${s.method}`);
        if (i !== r.steps.length - 1) err(`recipe ${rid}: the method must be the last step`);
      }
    });
  }
  const words = nightWords(n);
  if (words > n.wordBudget) err(`over the word budget: ${words} > ${n.wordBudget}`);
  return e;
}

function tryExpr(where: string, src: string, err: (m: string) => void): void {
  try {
    parseExpr(src);
  } catch (x) {
    err(`${where}: ${(x as Error).message}`);
  }
}

/** files: relative path (forward slashes) -> YAML text. Needs tuning.yaml, recipes.yaml, strings.yaml, nights/*.yaml. */
export function compile(files: Record<string, string>): CompileResult {
  const errors: string[] = [];
  const load = (path: string): unknown => {
    const text = files[path];
    if (text === undefined) {
      errors.push(`${path}: missing`);
      return undefined;
    }
    try {
      return parse(text);
    } catch (x) {
      errors.push(`${path}: ${(x as Error).message}`);
      return undefined;
    }
  };
  const tuning = TuningSchema.safeParse(load('tuning.yaml'));
  if (!tuning.success) errors.push(...zodErrors('tuning.yaml', tuning.error));
  const rail = RecipesSchema.safeParse(load('recipes.yaml'));
  if (!rail.success) errors.push(...zodErrors('recipes.yaml', rail.error));
  const strings = StringsSchema.safeParse(load('strings.yaml'));
  if (!strings.success) errors.push(...zodErrors('strings.yaml', strings.error));
  const nights: Record<string, Night> = {};
  for (const path of Object.keys(files).filter((p) => /^nights\/[^/]+\.ya?ml$/.test(p)).sort()) {
    const n = NightSchema.safeParse(load(path));
    if (!n.success) {
      errors.push(...zodErrors(path, n.error));
      continue;
    }
    if (nights[n.data.id]) errors.push(`${path}: duplicate night id ${n.data.id}`);
    nights[n.data.id] = n.data;
    if (rail.success && tuning.success) {
      errors.push(...checkNight(path, n.data, rail.data, Object.keys(tuning.data.tiers), Object.keys(tuning.data.methods)));
    }
  }
  if (Object.keys(nights).length === 0) errors.push('nights/: no nights');
  if (errors.length || !tuning.success || !rail.success || !strings.success) return { bundle: null, errors };
  const words = Object.fromEntries(Object.entries(nights).map(([k, n]) => [k, nightWords(n)]));
  const body = { tuning: tuning.data, rail: rail.data, strings: strings.data, nights, words };
  const bundle = { version: 1 as const, hash: fnv(JSON.stringify(body)), ...body };
  const check = BundleSchema.safeParse(bundle);
  if (!check.success) return { bundle: null, errors: zodErrors('bundle', check.error) };
  return { bundle: check.data, errors: [] };
}
