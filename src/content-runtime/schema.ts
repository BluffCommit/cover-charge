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
  /** The prologue scene: card, pauses, strips and holds. */
  prologue: z.strictObject({
    card: pos, fade: pos, beat: pos, bareBeat: pos, lineGap: pos, stripTimeout: pos, bagTimeout: pos,
    holdSec: pos, endHold: pos, nameMax: z.number().int().positive(), wordBudget: pos,
    /** The strip whose picked stance is the background: the story path its choices sit under. */
    bag: z.strictObject({ path: z.string().min(1), background: z.record(id, id) }),
    /** Things on the table and the acts that move them: prop -> verb -> act id. */
    props: z.record(id, z.record(id, id)),
  }),
  backgrounds: z.record(id, z.strictObject({ bandMult: pos })),
  echo: z.strictObject({ barkDelay: pos }),
  /** The frame-time watch that drops the full post chain to lite. */
  perf: z.strictObject({ p95Ms: pos, windowS: pos }),
  /** The listening rules: the rag, settled stations, bar talk. Left out, a night plays as it did before them. */
  listen: z
    .strictObject({
      /** A channel settles this long after the last word of an overheard cue on it. */
      settleAfter: pos,
      /** A settled face turns back in this long at the channel's next word. */
      settleTurn: pos,
      /** A hold on a settled channel is answered by a lifted glass within this long. */
      quietAnswer: pos,
      /** Listen's patience drain applies only while the held channel has speech. */
      drainOnSpeech: z.boolean(),
      /** Bar talk never starts within this long of another overheard cue's line. */
      talkGap: pos,
      /** The rag: taking it up or putting it down, one wiping pass, the flat press after a refused pour. */
      rag: z.strictObject({ take: pos, pass: pos, press: pos }),
    })
    .optional(),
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
    title: z.string(),
    begin: Platformed,
    back: Platformed,
    hold: Platformed,
  }),
  prologue: z.strictObject({
    dateCard: z.string(),
    speakers: z.record(id, z.string()),
    letter: z.strictObject({ dear: z.string(), mr: z.string(), ms: z.string(), nameHint: z.string(), sign: Platformed, signed: z.string() }),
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
  /** A crumb the player holds once this line has played. */
  crumb: id.optional(),
});

const OptionsSchema = z.strictObject({
  timeout: pos,
  choices: z.array(z.strictObject({ key: z.string().length(1), text: z.string().min(1), reply: z.string().min(1).nullable() })).min(1).max(3),
  silence: z.strictObject({ key: z.string().length(1), label: z.string() }),
});

export const KnotSchema = z.strictObject({
  bark: z.boolean().optional(),
  free: z.boolean().optional(),
  /** Bar talk: said to nobody, overheard like any line, outside the word budget, never carries an anchor. */
  ambience: z.boolean().optional(),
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
  /** Start early while this holds; at `until` the cue starts without it. */
  prefer: z.string().optional(),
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
  /** Stays on the stool until the house lights come up. */
  stayToClose: z.boolean().optional(),
  /**
   * Orders once more at this time if served and still on the stool, with a free bark (not
   * counted). The recipe is the last one ordered unless given.
   */
  oneMore: z.strictObject({ at: num, bark: z.string().min(1), order: id.optional() }).optional(),
  flags: z.strictObject({ ordered: id.optional(), served: id.optional(), quality: id.optional() }).optional(),
});

export const NightSchema = z.strictObject({
  id,
  /** The night's calendar date, YYYY-MM-DD (conditions read it as `date`). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Night flags the engine sets by itself. */
  marks: z.strictObject({ firstGood: id.optional() }).optional(),
  /** Night values kept under flag.<id> that the season flag registry does not carry. */
  localFlags: z.array(id).optional(),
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
    /** The thread whose report takes the pick as its Who. */
    thread: id.optional(),
    /** Flags set by the pick, by anchor. */
    sets: z.record(id, id).optional(),
  }),
});

/** Season rows night one plays, picked by the build from the season tables. */
export const SeasonBarkSchema = z.strictObject({ bank: id, speaker: id, text: z.string().min(1), when: z.string().optional() });
export const SeasonEchoSchema = z.strictObject({
  id,
  /** The flag whose setting triggers the row. */
  flag: id,
  when: z.string().optional(),
  speaker: id,
  bark: id,
  state: id.optional(),
  once: z.boolean(),
});
export const SeasonSchema = z.strictObject({
  barks: z.record(id, SeasonBarkSchema),
  echoes: z.array(SeasonEchoSchema),
  crumbs: z.record(id, z.strictObject({ label: z.string().min(1) })),
  /** Story-event rows named by the shipped ink (numbers live here, never in story text). */
  events: z.record(id, z.record(z.string(), z.unknown())),
  /** Flags the shipped content may set or read. */
  flags: z.array(id),
});

/** A compiled ink chunk: the inkjs story, its knots' header tags and its measured words. */
export const InkChunkSchema = z.strictObject({
  version: z.literal(1),
  chunk: id,
  knots: z.record(id, z.strictObject({ kind: id, once: z.boolean(), acceptBump: z.boolean() })),
  /** On-screen words on each knot's longest path. */
  words: z.record(id, z.number().int().nonnegative()),
  story: z.looseObject({ inkVersion: z.number(), root: z.array(z.unknown()) }),
});

export const ManifestSchema = z.strictObject({
  version: z.literal(1),
  /** The validator that built and checked the bundles. */
  validator: z.string().min(1),
  files: z.record(z.string().regex(/^[a-z0-9_/.-]+\.json$/), z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive() })),
});

export const BundleSchema = z.strictObject({
  version: z.literal(2),
  /** FNV-1a of the canonical JSON of the other fields, as hex. */
  hash: z.string().regex(/^[0-9a-f]{8}$/),
  tuning: TuningSchema,
  rail: RecipesSchema,
  strings: StringsSchema,
  nights: z.record(id, NightSchema),
  /** Words per night excluding barks, longest path. */
  words: z.record(id, z.number().int().nonnegative()),
  season: SeasonSchema,
  /** The prologue: its ink chunk and the knot that plays. */
  prologue: z.strictObject({ chunk: id, knot: id }).nullable(),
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
export type Season = z.infer<typeof SeasonSchema>;
export type SeasonEcho = z.infer<typeof SeasonEchoSchema>;
export type InkChunk = z.infer<typeof InkChunkSchema>;
export type Manifest = z.infer<typeof ManifestSchema>;

/** Bumped whenever a rule of the build or of content:verify changes. */
export const VALIDATOR_VERSION = 'm1.3';
