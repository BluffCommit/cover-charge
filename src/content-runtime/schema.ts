// Content schemas. Source YAML is authored outside this repository and compiled
// by tools/content/build.ts into content-dist/bundle.json, which ships with the
// game. The same schemas validate the committed bundle in CI.
// Imports only zod, so Node can run it directly (tools) and the sim can use it.
import { z } from 'zod';
import { CHALK_IDS, STATIONS, type ChalkId, type StationId } from './ids.ts';

export { CHALK_IDS, STATIONS, type ChalkId, type StationId };

const num = z.number().finite();
const pos = num.nonnegative();
const id = z.string().regex(/^[a-z][a-z0-9_.]*$/, 'lower_snake id');

export const TuningSchema = z.strictObject({
  speech: z.strictObject({ wordSec: pos, commaPause: pos, stopPause: pos, lead: pos, lineGap: pos }),
  pour: z.strictObject({ countSec: pos, fillCounts: pos, fillBandMult: pos, autoReleaseExtra: pos }),
  onboarding: z.strictObject({ bandMult: pos, patienceMult: pos }),
  tiers: z.record(id, z.strictObject({ perfect: pos, tipBase: pos })),
  methods: z.record(id, z.strictObject({ perfect: pos, targetSec: pos })),
  patience: z.strictObject({ tourist: pos, regular: pos }),
  drain: z.strictObject({ waveUnserved: pos, listen: pos, building: pos, wavePhases: z.array(id) }),
  mood: z.strictObject({ warm: pos, neutral: pos }),
  tips: z.strictObject({
    quality: z.strictObject({ perfect: pos, good: pos, sloppy: pos, wrong: pos }),
    mood: z.strictObject({ warm: pos, neutral: pos, cold: pos }),
    type: z.strictObject({ tourist: pos, regular: pos }),
    tipPool: pos,
  }),
  score: z.strictObject({ perfect: num, good: num, sloppy: num, wrong: num, walkout: num, targetPerDrink: num }),
  helpers: z.strictObject({
    wiliSet: pos, laloDump: pos, wiliReset: pos, garnishLead: pos, slide: pos, strain: pos, sit: pos,
    walkOff: pos, reorderDelay: pos, verdictDelay: pos, replyDelay: pos, laloServes: pos,
  }),
  chalk: z.strictObject({ bottleDelay: pos, handsBusySec: pos, judgeFlashSec: pos }),
  close: z.strictObject({
    vidalEnter: pos, vidalLine: pos, ring: pos, print: pos, count: pos, napkinDelay: pos, fold: pos,
    slipDelay: pos, slipShow: pos, fadeDelay: pos, fade: pos, leave: pos, grade: pos, tapeTear: pos,
  }),
  intro: z.strictObject({ card: pos, fade: pos }),
  camera: z.strictObject({ panMs: pos }),
});

export const BottleSchema = z.strictObject({
  slot: z.number().int().min(1).max(8),
  id,
  label: z.string().min(1),
  kind: z.enum(['spirit', 'modifier', 'mixer']),
});

export const StepSchema = z.union([
  z.strictObject({ pour: id, counts: pos.optional(), fill: z.boolean().optional() }),
  z.strictObject({ method: id }),
]);

export const RecipeSchema = z.strictObject({
  name: z.string().min(1),
  chit: z.string().min(1),
  card: z.string().min(1),
  tier: id,
  vessel: z.enum(['highball', 'tin']),
  serveIn: z.enum(['coupe', 'highball']).optional(),
  garnish: id.optional(),
  tipMult: pos.optional(),
  steps: z.array(StepSchema).min(1),
});

export const RecipesSchema = z.strictObject({
  bottles: z.array(BottleSchema).length(8),
  recipes: z.record(id, RecipeSchema),
});

const Platformed = z.strictObject({ desktop: z.string(), phone: z.string() });

export const StringsSchema = z.strictObject({
  chalk: z.strictObject(Object.fromEntries(CHALK_IDS.map((k) => [k, Platformed])) as Record<ChalkId, typeof Platformed>),
  judge: z.strictObject({ perfect: z.string(), good: z.string(), miss: z.string() }),
  ui: z.strictObject({
    start: Platformed,
    paused: z.string(),
    resume: Platformed,
    pauseButton: z.string(),
    stations: z.strictObject({ s1: z.string(), s2: z.string(), s3: z.string() }),
    optionSilence: z.string(),
    jarTotal: z.string(),
    xread: z.string(),
    money: z.string(),
    nightEnd: z.string(),
    replay: Platformed,
  }),
});


const AnchorSchema = z.strictObject({
  word: z.string().min(1),
  id,
  kind: z.enum(['who', 'what', 'when', 'where', 'how_much', 'hedge']),
  sets: id.optional(),
});

export const LineSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_]+$/).optional(),
  who: z.string().min(1),
  text: z.string().min(1),
  anchors: z.array(AnchorSchema).optional(),
});

const OptionsSchema = z.strictObject({
  timeout: pos,
  choices: z.array(z.strictObject({ key: z.string().length(1), text: z.string().min(1), reply: z.string().min(1).nullable() })).min(1).max(3),
  silence: z.strictObject({ key: z.string().length(1), label: z.string() }),
});

export const KnotSchema = z.strictObject({
  bark: z.boolean().optional(),
  free: z.boolean().optional(),
  lines: z.array(LineSchema).optional(),
  variants: z.array(z.strictObject({ when: z.string().optional(), lines: z.array(LineSchema).min(1) })).optional(),
  options: OptionsSchema.optional(),
});

const Effect = z.strictObject({ leave: id });

export const CueSchema = z.strictObject({
  id,
  at: num,
  until: num.optional(),
  channel: id,
  knot: id,
  when: z.string().optional(),
  delay: pos.optional(),
  after: z.strictObject({ cue: id, gap: pos }).optional(),
  stake: z.strictObject({ windowS: pos }).optional(),
  onEnd: Effect.optional(),
  onSkip: Effect.optional(),
});

export const ArrivalSchema = z.strictObject({
  id,
  at: num,
  station: z.enum(STATIONS),
  npc: id,
  type: z.enum(['tourist', 'regular']),
  order: z.array(id).min(1),
  dwell: pos,
  bark: z.string().min(1),
  barkBy: id.optional(),
  atZero: z.enum(['lalo_serves']).optional(),
  reorder: z.enum(['stake']).optional(),
  stayUntil: num.optional(),
  stayAfterReply: pos.optional(),
  flags: z.strictObject({ ordered: id.optional(), served: id.optional(), quality: id.optional() }).optional(),
});

export const NightSchema = z.strictObject({
  id,
  dateCard: z.string(),
  nextCard: z.string(),
  preset: z.string(),
  wordBudget: pos,
  phases: z.record(id, pos),
  speakers: z.record(id, z.strictObject({ tag: z.string(), voice: z.tuple([pos, pos]) })),
  arrivals: z.array(ArrivalSchema).min(1),
  knots: z.record(id, KnotSchema),
  cues: z.array(CueSchema),
  helpers: z.strictObject({ firstWalkout: id, laloServes: id, dump: id, stakeReorder: id }),
  close: z.strictObject({
    vidal: id,
    lalo: id,
    xread: pos,
    clicker: pos,
    slip: z.strictObject({ good: z.string(), fine: z.string() }),
    notepad: z.string(),
    tapeNote: z.strictObject({ id, anchors: z.array(id) }),
  }),
  napkin: z.strictObject({
    title: z.string(),
    slot: z.enum(['who', 'what', 'when', 'where', 'how_much']),
    flag: id,
    heard: z.array(z.string().regex(/^[a-z0-9_]+\.[A-Za-z0-9_]+$/)),
    candidates: z.array(z.strictObject({ anchor: id, name: z.string() })),
    blank: z.string(),
  }),
});

export const BundleSchema = z.strictObject({
  version: z.literal(1),
  /** FNV-1a of the canonical JSON of the other fields, as hex. */
  hash: z.string().regex(/^[0-9a-f]{8}$/),
  tuning: TuningSchema,
  rail: RecipesSchema,
  strings: StringsSchema,
  nights: z.record(id, NightSchema),
  /** Words per night excluding barks, longest path. */
  words: z.record(id, z.number().int().nonnegative()),
});

export type Tuning = z.infer<typeof TuningSchema>;
export type Bottle = z.infer<typeof BottleSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Recipe = z.infer<typeof RecipeSchema>;
export type Rail = z.infer<typeof RecipesSchema>;
export type Strings = z.infer<typeof StringsSchema>;
export type Line = z.infer<typeof LineSchema>;
export type Knot = z.infer<typeof KnotSchema>;
export type Cue = z.infer<typeof CueSchema>;
export type Arrival = z.infer<typeof ArrivalSchema>;
export type Night = z.infer<typeof NightSchema>;
export type Bundle = z.infer<typeof BundleSchema>;
