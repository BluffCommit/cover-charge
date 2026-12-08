// Table schemas for the season format: the tables the checker reads today.
// Conditions are kept as strings here; the checker parses them with source positions.
import { z } from 'zod';

const num = z.number().finite();
const nonNegInt = z.number().int().nonnegative();
export const ID_RE = /^[a-z][a-z0-9_]*$/;
const id = z.string().regex(ID_RE, 'expected a lower_snake id');
const knotPath = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/, 'expected a knot id (knot or knot.stitch)');
const cond = z.string().min(1, 'expected a condition');

function validDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date, YYYY-MM-DD').refine(validDate, 'not a calendar date');

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const Day = z.enum(DAYS);

export const ANCHOR_KINDS = ['who', 'where', 'when', 'what', 'howmuch', 'role'] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];
const AnchorKind = z.enum(ANCHOR_KINDS);
/** Card slots: the anchor kinds (role is a marked role word), plus link (a second who or a seen note). */
export const SLOT_KINDS = [...ANCHOR_KINDS, 'link'] as const;
const SlotKind = z.enum(SLOT_KINDS);

export const AnchorSchema = z.strictObject({
  id,
  kind: AnchorKind,
  label: z.string().min(1),
  aliases: z.array(z.string().min(1)).optional(),
  resolve: z
    .discriminatedUnion('type', [
      z.strictObject({ type: z.literal('absolute'), date: isoDate }),
      z.strictObject({ type: z.literal('next_weekday'), day: Day }),
      z.strictObject({ type: z.literal('pattern') }),
    ])
    .optional(),
  steps: z.array(id).optional(),
});

// One true value; several, any of which is true; or a value chosen by condition.
const TruthValue = z.union([id, z.array(id).min(2), z.array(z.strictObject({ when: cond, value: id })).min(1)]);
const ByCondition = z.union([id, z.array(z.strictObject({ when: cond, value: id })).min(1)]);

export const ThreadSchema = z.strictObject({
  id,
  card: z.enum(['shipment', 'person', 'money']),
  handler: id,
  file: id,
  filePoints: num,
  filePointsCap: num.optional(),
  truth: z.partialRecord(SlotKind, TruthValue),
  window: z.strictObject({ from: isoDate, to: isoDate }),
  supporting: z.partialRecord(SlotKind, z.array(id)).optional(),
  decoy: z.strictObject({ pair: id, side: z.enum(['a', 'b']) }).optional(),
  onHit: ByCondition,
  onMiss: ByCondition.optional(),
  outcomes: z
    .array(z.strictObject({ id, when: cond, sets: z.array(id).optional(), intervention: id.optional(), filePoints: num.optional() }))
    .optional(),
});

export const BeatSchema = z.strictObject({
  id,
  knot: knotPath,
  part: z.enum(['prologue', 'act1', 'act2a', 'mid', 'act2b', 'act3']),
  tag: z.enum(['fixed', 'conditional', 'system', 'player']),
  opens: isoDate,
  latest: isoDate,
  gate: cond,
  defaultForm: z.union([z.strictObject({ knot: knotPath }), z.strictObject({ none: z.string().min(1) })]),
  placement: z.enum(['all_hands', 'next_played', 'relay', 'player']),
  venue: z.enum(['club', 'sky', 'upstairs', 'monday', 'booking', 'room', 'normandy', 'offshift']),
  slot: z.enum(['open', 'moment', 'last_call', 'close', 'monday', 'fragment', 'arc_visit', 'set_dressing']),
  nights: z.array(Day).optional(),
  prefer: z.strictObject({ t0: isoDate.optional(), t1: isoDate.optional() }).optional(),
  circles: z.boolean().optional(),
  offShift: z.strictObject({ relayKnot: knotPath, relayBy: z.array(id).min(1) }).optional(),
  flagsIn: z.array(id).optional(),
  flagsOut: z.array(id).optional(),
  echoOwed: z.array(id).optional(),
  recapHint: id.optional(),
  note: knotPath.optional(),
  tickets: z.array(z.strictObject({ order: id, at: num, after: z.strictObject({ knot: knotPath, s: num }).optional() })).optional(),
});

export const ArcSchema = z.strictObject({
  id,
  npc: id,
  visits: z.array(z.strictObject({ knot: knotPath, gate: cond, minGapNights: nonNegInt })).min(1),
});

export const EchoSchema = z.strictObject({
  id,
  trigger: z.strictObject({ type: z.enum(['lever', 'flag', 'event', 'label', 'intervention']), key: id, when: cond.optional() }),
  context: z.string().min(1).optional(),
  channel: z.enum(['talk', 'vidal_note', 'bark', 'behaviour', 'media', 'set_dressing', 'monday', 'straight_card']),
  speaker: id.optional(),
  content: z.strictObject({ knot: knotPath.optional(), bark: id.optional(), state: id.optional() }),
  window: z.strictObject({ min: nonNegInt, max: nonNegInt }),
  priority: z.number().int().min(1).max(5),
  once: z.boolean(),
  cooldown: num.nonnegative().optional(),
  fallback: z.boolean().optional(),
});

export const BARK_BANKS = [
  'order',
  'served_perfect',
  'served_good',
  'served_sloppy',
  'wrong',
  'waiting',
  'leaving',
  'talk_open',
  'talk_recap',
  'recap_night',
  'recap_regular',
  'vidal_note',
  'ambience',
  'one_for_you',
  'decline_reaction',
  'lever_reaction',
  'label',
  'event_night',
  'rumour',
  'garble_filler',
  'last_call',
  // Lines played only by echo rows; the composer never draws from it at random.
  'echo',
  // Generic stay talk: at most one line per generic customer after their last drink, outside the word budgets.
  'stay_generic',
] as const;

export const BarkSchema = z.strictObject({
  id,
  bank: z.enum(BARK_BANKS),
  speaker: id,
  text: z.string().min(1),
  when: cond.optional(),
  weight: num.nonnegative().optional(),
  order: z.array(z.string()).min(1).optional(),
  noticesWell: z.boolean().optional(),
  // YAML reads an unquoted true or false as a boolean; both spellings mean the same here.
  truth: z.union([z.enum(['true', 'false', 'decoy']), z.boolean()]).optional(),
  thread: id.optional(),
  // lever_reaction only, and required there: the lever the line answers (a levers.yaml id).
  lever: id.optional(),
});

export const CrumbSchema = z.strictObject({
  id,
  label: z.string().min(1),
  source: z.enum(['valet_stub', 'seating', 'new_face', 'carbon', 'other']),
  barOnly: z.boolean(),
});

const EventRow = z.strictObject({
  heat: num.optional(),
  pressure: num.optional(),
  standing: num.optional(),
  rapport: z.record(id, num).optional(),
  tips: num.optional(),
  cash: num.optional(),
  mood: num.optional(),
  limit: z.strictObject({ perNight: z.number().int().positive().optional(), watcher: z.boolean().optional() }).optional(),
});

/** Only the story-facing tables are checked; the rest of tuning is numbers the simulator owns. */
export const TuningSchema = z.looseObject({
  events: z.record(id, EventRow).optional(),
  house: z.record(id, num).optional(),
});

export const FlagDefSchema = z.strictObject({
  id,
  kind: z.enum(['decision', 'minor', 'label', 'event', 'state']),
  whether: z.boolean(),
});

/** A flag registry given on the command line: only the ids are read. */
export const FlagRegistrySchema = z.array(z.looseObject({ id }));

/** Id types a partial content tree may borrow from the rest of the season. */
export const EXTERNAL_TYPES = ['knots', 'anchors', 'threads', 'barks', 'echoes', 'crumbs', 'flags'] as const;
export type ExternalType = (typeof EXTERNAL_TYPES)[number];

/**
 * What a partial tree (a slice of the season) takes from outside itself: ids that resolve
 * elsewhere, and knots that are entered from elsewhere.
 */
export const ExternalSchema = z.strictObject({
  resolves: z.partialRecord(z.enum(EXTERNAL_TYPES), z.array(id).nullable()).nullable().optional(),
  entered: z.array(id).nullable().optional(),
});

const IdMap = z.record(z.string(), z.unknown()).nullable().optional();

/** The expressions registry: faces, tells and acts per speaker. Only the parts the checker reads. */
export const ExpressionsSchema = z.looseObject({
  expression_ids: z.array(z.string()),
  fallback: z.record(z.string(), z.string()).optional(),
  standard_tells: IdMap,
  drug_sign_tells: IdMap,
  system_only_tells: z.array(z.string()).optional(),
  speakers: z.record(
    z.string(),
    z.looseObject({
      expr: z.array(z.string()).optional(),
      resolves: z.record(z.string(), z.string()).optional(),
      tells: IdMap,
      acts: IdMap,
      drug_signs: z.string().optional(),
    }),
  ),
  no_bust: z.record(z.string(), z.looseObject({ acts: IdMap })).optional(),
});

export type Anchor = z.infer<typeof AnchorSchema>;
export type Thread = z.infer<typeof ThreadSchema>;
export type Beat = z.infer<typeof BeatSchema>;
export type Arc = z.infer<typeof ArcSchema>;
export type Echo = z.infer<typeof EchoSchema>;
export type Bark = z.infer<typeof BarkSchema>;
export type Crumb = z.infer<typeof CrumbSchema>;
export type Tuning = z.infer<typeof TuningSchema>;
export type Expressions = z.infer<typeof ExpressionsSchema>;
