// The shift: night one's whole simulation.
// Headless and deterministic: step(dt, intents) -> events. Every timed thing is
// a timer at an exact sim time, so results do not depend on the tick size.
import type { Arrival, Bundle, Cue, Knot, Line, Night, Recipe, Tuning } from '../content-runtime/schema';
import { STATIONS, type ChalkId, type StationId } from '../content-runtime/ids';
import { evalExpr, parseExpr, testExpr, truthy, type Expr, type Value } from '../content-runtime/expr';
import { resolveMarkup } from '../content-runtime/text';
import { DEFAULT_RAG, isCaptured, lineEnd, ragPhase, timeLine, type Hold, type Rag, type RagParams, type TimedWord } from './listen';
import { drinkQuality, judgePour, type DrinkQuality, type PourSpec, type StepGrade } from './pour';
import { hash32 } from './rng';
import { HELD_BACK, type Channel, type CloseStep, type CloseTarget, type Intent, type Mood, type Phase, type SimEvent, type SimEventBody } from './types';

export interface ShiftOptions {
  nightId?: string;
  /** Chalk marks already taught (state.taught, persisted by the app). */
  taught?: readonly string[];
  gender?: 'm' | 'f';
  seed?: number;
  /** The background chosen in the prologue (a row of tuning.backgrounds). */
  background?: string | null;
  /** Flags carried into the night. */
  flags?: Readonly<Record<string, Value>>;
  name?: string;
}

/** What a finished night hands back to the save. */
export interface ShiftResult {
  night: string;
  flags: Record<string, Value>;
  crumbs: string[];
  notes: Array<{ id: string; anchors: string[] }>;
  /** Filed Who per thread ('none' for a slot left empty). */
  report: Record<string, { who: string }>;
  slip: string | null;
}

export interface Customer {
  id: string;
  arrival: Arrival;
  look: number;
  seat: StationId | null;
  state: 'queued' | 'walking' | 'barking' | 'waiting' | 'staying' | 'leaving' | 'gone';
  arriveAt: number;
  /** Drinks ordered so far (C4's reorder appends). */
  orders: string[];
  served: number;
  inFlight: boolean;
  laloServing: boolean;
  /** Waiting since (the order bark's end). */
  readyAt: number;
  patience: number;
  patienceMax: number;
  lastServeAt: number | null;
  leaveAt: number | null;
  leftAt: number | null;
  replyEndAt: number | null;
  walkedOut: boolean;
  tips: number;
  lastMood: Mood | null;
  servedByPlayer: number;
}

export interface StepRecord {
  stepIndex: number | null;
  slot: number | null;
  grade: StepGrade;
  method: boolean;
}

export interface Build {
  cid: string;
  recipeId: string;
  recipe: Recipe;
  vessel: 'highball' | 'tin';
  setAt: number;
  steps: StepRecord[];
  done: boolean[];
  wrong: boolean;
  methodReady: boolean;
  dumping: boolean;
  straining: boolean;
  /** Bottle ids poured, in order (for drawing the liquid). */
  poured: Array<{ slot: number; counts: number }>;
}

export interface ActivePour {
  slot: number;
  t0: number;
  stepIndex: number | null;
  spec: PourSpec;
  wrong: boolean;
  autoAt: number;
  token: number;
}

export interface Utterance {
  id: number;
  cue: string | null;
  knot: string;
  lineId: string | null;
  channel: Channel;
  speaker: string;
  cid: string | null;
  text: string;
  words: TimedWord[];
  free: boolean;
  bark: boolean;
  /** Bar talk: overheard filler that leads nowhere. */
  talk: boolean;
  anchors: NonNullable<Line['anchors']>;
  /** null until the word's midpoint passes. */
  captured: Array<boolean | null>;
  clear: Array<boolean | null>;
  start: number;
  end: number;
}

interface CueRun {
  cue: Cue;
  when: Expr | null;
  /** Start early while this holds; at the window's end the cue starts without it. */
  prefer: Expr | null;
  /** The cue plays bar talk. */
  talk: boolean;
  state: 'pending' | 'armed' | 'playing' | 'done' | 'skipped';
  startAt: number | null;
  endAt: number | null;
}

interface Timer {
  t: number;
  seq: number;
  fn: () => void;
}

export interface OptionStrip {
  cue: string;
  cid: string | null;
  channel: Channel;
  shownAt: number;
  until: number;
  choices: NonNullable<Knot['options']>['choices'];
  silence: NonNullable<Knot['options']>['silence'];
}

export interface CloseState {
  at: number;
  step: CloseStep;
  stepAt: number;
  tapePrinted: boolean;
  tapeTorn: boolean;
  pick: string | null;
  slipText: string | null;
  done: boolean;
}

export interface Candidate {
  anchor: string | null;
  name: string;
  /** "knot.lineId" the name was heard in. */
  source: string | null;
}

export interface Stake {
  cid: string;
  orderIndex: number;
  T: number;
  windowS: number;
  reordered: boolean | null;
}

const PLAY_PHASES: readonly Phase[] = ['open', 'wave1', 'lull1', 'wave2', 'last_call'];
const EPS = 1e-9;

export class Shift {
  readonly bundle: Bundle;
  readonly night: Night;
  readonly tuning: Tuning;
  readonly speech: Tuning['speech'];
  readonly gender: 'm' | 'f';
  readonly background: string | null;
  readonly playerName: string;
  /** Every pour and shake band is the tier's band times this (onboarding, and the background's hands). */
  readonly bandMult: number;

  now: number;
  phase: Phase = 'card';
  /** Shift clock end (last call ends). */
  readonly endAt: number;
  readonly phaseStarts: Array<{ phase: Phase; at: number }>;

  customers: Customer[] = [];
  queue: Customer[] = [];
  build: Build | null = null;
  pour: ActivePour | null = null;
  shake: { t0: number; token: number; autoAt: number } | null = null;
  /** The drink in flight after a release: slide / strain. */
  flight: { cid: string; vessel: 'highball' | 'tin' | 'coupe'; at: number; serveAt: number; recipeId: string } | null = null;
  listen: { channel: Channel | null; from: number } | null = null;
  holds: Record<Channel, Hold[]> = { s1: [], s2: [], s3: [], staff: [] };
  utterances: Utterance[] = [];
  options: OptionStrip | null = null;
  optionPicked: { index: number; at: number } | null = null;
  chalk: Record<ChalkId, { on: boolean; at: number }>;
  taught: Set<string>;
  flags: Record<string, Value> = {};
  heardAnchors = new Map<string, string>();
  notes: Array<{ id: string; anchors: string[] }> = [];
  /** Crumbs the player holds: a line that carries one files it when it has played. */
  crumbs: string[] = [];
  /** The Who filed per thread at the napkin. */
  report: Record<string, { who: string }> = {};
  /** The grade of the last drink the player served each customer (Lalo's pour is not a serve). */
  servedGrade: Record<string, DrinkQuality> = {};
  /** The echo row playing its behaviour state now (a face held a beat). */
  echoState: { id: string; state: string | null; at: number } | null = null;
  /** The hands' rag: taken up at Listen, put down at its release. A pose only. */
  rag: Rag | null = null;
  readonly ragParams: RagParams;
  /** Stations gone quiet: faces to their glasses until the station's next word. */
  settled: Record<StationId, { since: number } | null> = { s1: null, s2: null, s3: null };
  /** When each station last spoke up again (the turn back). */
  unsettledAt: Record<StationId, number> = { s1: -Infinity, s2: -Infinity, s3: -Infinity };
  /** A hold on a settled station, answered by a lifted glass. */
  quiet: { channel: StationId; cid: string | null; at: number } | null = null;
  /** The station the neighbour mark sits under: the last one that spoke unheard. */
  neighbourAt: StationId = 's3';
  close: CloseState | null = null;
  stake: Stake | null = null;
  score = 0;
  drinksOrdered = 0;
  tipsTotal = 0;
  walkouts = 0;
  heads = 0;
  lastDump: { at: number } | null = null;
  lastGarnish: { at: number } | null = null;
  judgeFlash: { grade: StepGrade; at: number } | null = null;

  private timers: Timer[] = [];
  private seq = 0;
  private token = 0;
  private events: SimEvent[] = [];
  private cueRuns: CueRun[];
  private wiliPending = false;
  private zoneFreeAt = -Infinity;
  private zoneDelay: number;
  private firstGlassDone = false;
  private firstWalkoutDone = false;
  private lastBarkEnd: { cid: string; t: number } | null = null;
  private uttSeq = 0;
  private echoesPlayed = new Set<string>();
  /** The drink being built holds a pour judged Good or better. */
  private goodPour = false;
  /** The end of the last word begun on each channel. */
  private lastWordEnd: Record<Channel, number> = { s1: -Infinity, s2: -Infinity, s3: -Infinity, staff: -Infinity };

  constructor(bundle: Bundle, opts: ShiftOptions = {}) {
    this.bundle = bundle;
    const night = bundle.nights[opts.nightId ?? 'n1'];
    if (!night) throw new Error(`no night ${opts.nightId ?? 'n1'}`);
    this.night = night;
    this.tuning = bundle.tuning;
    this.speech = bundle.tuning.speech;
    this.gender = opts.gender ?? 'm';
    this.background = opts.background ?? null;
    this.playerName = opts.name ?? '';
    this.flags = { ...(opts.flags ?? {}) };
    this.bandMult = this.tuning.onboarding.bandMult * (this.background ? (this.tuning.backgrounds[this.background]?.bandMult ?? 1) : 1);
    this.taught = new Set(opts.taught ?? []);
    this.zoneDelay = this.tuning.helpers.wiliSet;
    this.ragParams = this.tuning.listen?.rag ?? DEFAULT_RAG;
    this.now = -(this.tuning.intro.card + this.tuning.intro.fade);
    this.chalk = Object.fromEntries(
      (['bottle', 'neighbour', 'hands_busy', 'shaker', 'register', 'jar', 'napkin_slot'] as const).map((k) => [k, { on: false, at: 0 }]),
    ) as Record<ChalkId, { on: boolean; at: number }>;

    // Phases.
    let t = 0;
    this.phaseStarts = [];
    for (const [phase, len] of Object.entries(night.phases)) {
      this.phaseStarts.push({ phase: phase as Phase, at: t });
      const at = t;
      this.at(at, () => this.setPhase(phase as Phase));
      t += len;
    }
    this.endAt = t;
    this.at(t, () => this.startClose());

    // Arrivals.
    const seed = opts.seed ?? 1984;
    for (const a of night.arrivals) {
      const c: Customer = {
        id: a.id, arrival: a, look: hash32(seed, a.id) % 997, seat: null, state: 'queued', arriveAt: a.at,
        orders: [...a.order], served: 0, inFlight: false, laloServing: false, readyAt: Infinity, patience: 0,
        patienceMax: this.tuning.patience[a.type] * this.tuning.onboarding.patienceMult, lastServeAt: null,
        leaveAt: null, leftAt: null, replyEndAt: null, walkedOut: false, tips: 0, lastMood: null, servedByPlayer: 0,
      };
      this.at(a.at, () => this.arrive(c));
      if (a.oneMore) {
        const more = a.oneMore;
        this.at(more.at, () => this.oneMore(c, more.order ?? (c.orders[c.orders.length - 1] as string), more.bark));
      }
    }

    // Cues.
    this.cueRuns = night.cues.map((cue) => ({
      cue, when: cue.when ? parseExpr(cue.when) : null, prefer: cue.prefer ? parseExpr(cue.prefer) : null,
      talk: !!night.knots[cue.knot]?.ambience, state: 'pending', startAt: null, endAt: null,
    }));
    for (const r of this.cueRuns) {
      this.at(r.cue.at, () => undefined);
      if (r.cue.until !== undefined) {
        this.at(r.cue.until, () => {
          this.evaluateCues();
          // The window's end: a cue that was waiting for a better moment starts now, or is skipped.
          if (r.state === 'pending' && this.inPlay) this.tryCue(r, true);
          if (r.state === 'pending') this.skipCue(r);
        });
      }
    }
  }

  // ---------------------------------------------------------------- stepping

  step(dt: number, intents: readonly Intent[] = []): SimEvent[] {
    this.events = [];
    const tEnd = this.now + dt;
    const queue = [...intents].sort((a, b) => a.t - b.t);
    let qi = 0;
    for (let guard = 0; guard < 100000; guard++) {
      const tTimer = this.timers[0]?.t ?? Infinity;
      const next = queue[qi];
      const tIntent = next ? Math.min(Math.max(this.now, next.t), tEnd) : Infinity;
      const target = Math.min(tTimer, tIntent, tEnd);
      if (this.integrate(target)) {
        this.evaluate();
        continue;
      }
      let did = false;
      while (this.timers.length && (this.timers[0] as Timer).t <= this.now + EPS) {
        const tm = this.timers.shift() as Timer;
        tm.fn();
        this.evaluate();
        did = true;
      }
      if (next && tIntent <= this.now + EPS) {
        qi++;
        this.apply(next);
        this.evaluate();
        did = true;
      }
      if (!did && this.now >= tEnd - EPS) break;
    }
    this.now = Math.max(this.now, tEnd);
    return this.events;
  }

  /** Advance patience to `target`, stopping early at the first patience zero. Returns true if stopped early. */
  private integrate(target: number): boolean {
    const dt = target - this.now;
    if (dt <= 0) return false;
    let first: { c: Customer; t: number } | null = null;
    const rates = new Map<Customer, number>();
    for (const c of this.customers) {
      const r = this.drainRate(c);
      if (r <= 0) continue;
      rates.set(c, r);
      const tz = c.patience / r;
      if (tz < dt - EPS && (!first || tz < first.t)) first = { c, t: tz };
    }
    const step = first ? first.t : dt;
    for (const [c, r] of rates) c.patience = Math.max(0, c.patience - r * step);
    this.now = first ? this.now + step : target;
    if (first) {
      first.c.patience = 0;
      this.patienceZero(first.c);
      return true;
    }
    return false;
  }

  private at(t: number, fn: () => void): void {
    const tm: Timer = { t, seq: this.seq++, fn };
    let i = this.timers.length;
    while (i > 0) {
      const prev = this.timers[i - 1] as Timer;
      if (prev.t < t || (prev.t === t && prev.seq < tm.seq)) break;
      i--;
    }
    this.timers.splice(i, 0, tm);
  }

  private emit(e: SimEventBody & { t?: number }): void {
    this.events.push({ ...e, t: e.t ?? this.now } as SimEvent);
  }

  private setFlag(name: string, value: Value): void {
    const was = this.flags[name];
    this.flags[name] = value;
    this.emit({ type: 'flag', name, value });
    if (value === true && was !== true) this.echoes(name);
  }

  /** Same-scene echo rows keyed on a flag: each plays its bark a beat after the flag is set. */
  private echoes(flag: string): void {
    for (const e of this.bundle.season.echoes) {
      if (e.flag !== flag || (e.once && this.echoesPlayed.has(e.id))) continue;
      if (e.when && !testExpr(e.when, this.resolve)) continue;
      const bark = this.bundle.season.barks[e.bark];
      if (!bark || (bark.when && !testExpr(bark.when, this.resolve))) continue;
      this.echoesPlayed.add(e.id);
      this.at(this.now + this.tuning.echo.barkDelay, () => {
        if (!this.inPlay) return;
        const ch: Channel = 'staff';
        const start = Math.max(this.now, ...this.utterances.filter((u) => u.channel === ch && u.end > this.now).map((u) => u.end + this.speech.lineGap));
        this.at(start, () => {
          this.echoState = { id: e.id, state: e.state ?? null, at: this.now };
          this.emit({ type: 'echo', id: e.id, state: e.state ?? null });
        });
        this.say({ channel: ch, speaker: e.speaker, cid: null, text: bark.text, knot: e.bark, lineId: null, cue: null, free: true, bark: true, anchors: [], start });
      });
    }
  }

  /** Answer a content condition against the night as it stands (what the story's test() reads). */
  test(condition: string): boolean {
    return testExpr(condition, this.resolve);
  }

  result(): ShiftResult {
    return {
      night: this.night.id,
      flags: { ...this.flags },
      crumbs: [...this.crumbs],
      notes: this.notes.map((n) => ({ id: n.id, anchors: [...n.anchors] })),
      report: Object.fromEntries(Object.entries(this.report).map(([k, v]) => [k, { ...v }])),
      slip: this.close?.slipText ?? null,
    };
  }

  // ----------------------------------------------------------------- queries

  get inPlay(): boolean {
    return PLAY_PHASES.includes(this.phase);
  }

  /** Shift clock in seconds (0 at the first frame after the date card; stops at close). */
  get clock(): number {
    return Math.min(this.now, this.endAt);
  }

  customer(id: string): Customer | undefined {
    return this.customers.find((c) => c.id === id);
  }

  seated(): Customer[] {
    return this.customers.filter((c) => c.seat && c.state !== 'gone');
  }

  isWaiting(c: Customer): boolean {
    return c.state === 'waiting' && !c.inFlight && !c.laloServing && c.served < c.orders.length;
  }

  currentRecipe(c: Customer): string | null {
    return c.orders[c.served] ?? null;
  }

  /** The front. */
  front(): Customer | null {
    if (this.build && !this.build.dumping) {
      const c = this.customer(this.build.cid);
      if (c && c.state !== 'gone' && c.state !== 'leaving') return c;
    }
    let best: Customer | null = null;
    for (const c of this.customers) if (this.isWaiting(c) && (!best || c.readyAt < best.readyAt)) best = c;
    if (best) return best;
    for (const c of this.customers) {
      if (c.lastServeAt === null || !c.seat || c.state === 'gone' || c.state === 'leaving') continue;
      if (!best || c.lastServeAt > (best.lastServeAt ?? -Infinity)) best = c;
    }
    return best;
  }

  frontStation(): StationId | null {
    return this.front()?.seat ?? null;
  }

  /** Waiting orders with no player step on them. */
  unstarted(): number {
    let n = 0;
    for (const c of this.customers) {
      if (!this.isWaiting(c)) continue;
      if (this.build && this.build.cid === c.id && this.build.steps.length > 0) continue;
      n++;
    }
    return n;
  }

  /** The next object the target recipe needs (the Learning outline). */
  outline(): { kind: 'bottle'; slot: number } | { kind: 'tin' } | null {
    const b = this.build;
    if (!b || b.dumping || b.straining || b.wrong) return null;
    if (b.methodReady) return { kind: 'tin' };
    for (let i = 0; i < b.recipe.steps.length; i++) {
      const s = b.recipe.steps[i];
      if (!s || b.done[i] || !('pour' in s)) continue;
      return { kind: 'bottle', slot: this.slotOf(s.pour) };
    }
    return null;
  }

  /**
   * The fill meter: the active hold, or else the next needed step's zones.
   * Seconds: target, Perfect and Good half-widths, the auto-release point, and the hold so far.
   */
  meter(): { target: number; perfect: number; good: number; max: number; held: number | null; shake: boolean } | null {
    const p = this.tuning.pour;
    const band = (tier: string) => (this.tuning.tiers[tier]?.perfect ?? 0.2) * this.bandMult;
    const shakeSpec = () => {
      const m = this.tuning.methods['shake'] ?? { perfect: 0.18, targetSec: 1.2 };
      const half = m.perfect * this.bandMult;
      return { target: m.targetSec, perfect: half, good: 2 * half, max: m.targetSec + 2 * half + p.autoReleaseExtra };
    };
    if (this.shake) return { ...shakeSpec(), held: this.now - this.shake.t0, shake: true };
    if (this.pour) {
      const s = this.pour.spec;
      const half = s.perfectHalf * (s.fill ? p.fillBandMult : 1);
      const target = s.counts * p.countSec;
      return { target, perfect: half, good: 2 * half, max: target + 2 * half + p.autoReleaseExtra, held: this.now - this.pour.t0, shake: false };
    }
    const o = this.outline();
    const b = this.build;
    if (!o || !b) return null;
    if (o.kind === 'tin') return { ...shakeSpec(), held: null, shake: true };
    const bottle = this.bottleAt(o.slot);
    const step = b.recipe.steps.find((s) => 'pour' in s && s.pour === bottle?.id) as { counts?: number; fill?: boolean } | undefined;
    const fill = !!step?.fill;
    const half = band(b.recipe.tier) * (fill ? p.fillBandMult : 1);
    const target = (fill ? p.fillCounts : (step?.counts ?? 5)) * p.countSec;
    return { target, perfect: half, good: 2 * half, max: target + 2 * half + p.autoReleaseExtra, held: null, shake: false };
  }

  /** Channels other than the front with a line playing now. */
  liveNonFrontChannels(): Channel[] {
    const front = this.frontStation();
    const out = new Set<Channel>();
    for (const u of this.utterances) {
      if (u.start <= this.now && u.end > this.now && u.channel !== 'staff' && u.channel !== front && !u.free) out.add(u.channel);
    }
    return [...out];
  }

  /**
   * Somebody at this station is talking where the player can overhear: from the first word
   * of an overheard cue to its last word, the gaps between its lines included. The talk
   * indicator follows this, so it goes out the moment the conversation's last word ends.
   */
  talkingAt(seat: StationId): boolean {
    const spans = new Map<string, [number, number]>();
    for (const u of this.utterances) {
      if (u.channel !== seat || u.cue === null || u.free || u.bark) continue;
      const first = u.words[0];
      const last = u.words[u.words.length - 1];
      if (!first || !last) continue;
      const s = spans.get(u.cue);
      spans.set(u.cue, s ? [Math.min(s[0], first.start), Math.max(s[1], last.end)] : [first.start, last.end]);
    }
    for (const [a, b] of spans.values()) if (a <= this.now + EPS && this.now < b - EPS) return true;
    return false;
  }

  playing(channel?: Channel): Utterance[] {
    return this.utterances.filter((u) => u.start <= this.now + EPS && u.end > this.now && (!channel || u.channel === channel));
  }

  candidates(): Candidate[] {
    const out: Candidate[] = [];
    for (const c of this.night.napkin.candidates) {
      const src = this.heardAnchors.get(c.anchor);
      if (src !== undefined) out.push({ anchor: c.anchor, name: c.name, source: src });
    }
    out.push({ anchor: null, name: this.night.napkin.blank, source: null });
    return out;
  }

  /** The napkin's heard lines: one per napkin ref, or null if the line never played. */
  napkinLines(): Array<{ ref: string; utt: Utterance | null }> {
    return this.night.napkin.heard.map((ref) => {
      const [knot, lineId] = ref.split('.') as [string, string];
      return { ref, utt: this.utterances.find((u) => u.knot === knot && u.lineId === lineId) ?? null };
    });
  }

  scoreTarget(): number {
    return this.tuning.score.targetPerDrink * this.drinksOrdered;
  }

  slipText(): string {
    return this.score >= this.scoreTarget() ? this.night.close.slip.good : this.night.close.slip.fine;
  }

  jarTotal(): number {
    return Math.round(this.tipsTotal + this.tuning.tips.tipPool);
  }

  notepad(): string {
    return this.night.close.notepad
      .replace('{heads}', String(this.heads))
      .replace('{clicker}', String(this.night.close.clicker))
      .replace('{xread}', this.night.close.xread.toLocaleString('en-US'));
  }

  cueState(id: string): CueRun['state'] | undefined {
    return this.cueRuns.find((r) => r.cue.id === id)?.state;
  }

  cueStart(id: string): number | null {
    return this.cueRuns.find((r) => r.cue.id === id)?.startAt ?? null;
  }

  slotOf(bottleId: string): number {
    return this.bundle.rail.bottles.find((b) => b.id === bottleId)?.slot ?? 0;
  }

  bottleAt(slot: number) {
    return this.bundle.rail.bottles.find((b) => b.slot === slot);
  }

  // ------------------------------------------------------------------ intents

  private apply(i: Intent): void {
    if ((HELD_BACK as readonly string[]).includes(i.type)) return; // held back on N1
    const t = i.t;
    switch (i.type) {
      case 'pour_start':
        return this.pourStart(i.slot, Math.max(t, this.now - 0.05));
      case 'pour_end':
        if (this.pour && this.pour.slot === i.slot) this.finishPour(Math.max(t, this.pour.t0), false);
        return;
      case 'listen_start':
        return this.listenStart(i.channel, Math.max(t, this.now - 0.05));
      case 'listen_end':
        return this.listenEnd(Math.max(t, this.listen?.from ?? t));
      case 'method_start':
        return this.methodStart(Math.max(t, this.now - 0.05));
      case 'method_end':
        if (this.shake) this.finishShake(Math.max(t, this.shake.t0), false);
        return;
      case 'option':
        return this.pickOption(i.index);
      case 'close_tap':
        return this.closeTap(i.target);
      case 'candidate':
        return this.pickCandidate(i.index);
      case 'any_input':
        if (this.close?.step === 'slip') this.slipGone();
        return;
      case 'pause':
        return;
    }
  }

  // -------------------------------------------------------------------- phases

  private setPhase(p: Phase): void {
    this.phase = p;
    this.emit({ type: 'phase', phase: p });
  }

  // ----------------------------------------------------------------- customers

  private arrive(c: Customer): void {
    if (!this.inPlay && this.phase !== 'card') return;
    if (!this.customers.includes(c)) this.customers.push(c);
    const seat = this.freeSeatNear(c.arrival.station);
    if (!seat) {
      c.state = 'queued';
      if (!this.queue.includes(c)) this.queue.push(c);
      return;
    }
    c.seat = seat;
    c.state = 'walking';
    c.arriveAt = this.now;
    this.emit({ type: 'arrive', cid: c.id, station: seat });
    this.at(this.now + this.tuning.helpers.sit, () => this.sit(c));
  }

  private freeSeatNear(pref: StationId): StationId | null {
    const taken = new Set(this.customers.filter((c) => c.seat && c.state !== 'gone').map((c) => c.seat));
    const pi = STATIONS.indexOf(pref);
    const order = [...STATIONS].sort((a, b) => Math.abs(STATIONS.indexOf(a) - pi) - Math.abs(STATIONS.indexOf(b) - pi));
    return order.find((s) => !taken.has(s)) ?? null;
  }

  private sit(c: Customer): void {
    if (c.state !== 'walking') return;
    c.state = 'barking';
    this.emit({ type: 'sit', cid: c.id });
    const u = this.say({
      channel: c.seat as StationId, speaker: c.arrival.barkBy ?? c.id, cid: c.id, text: c.arrival.bark,
      knot: `bark.${c.id}`, lineId: null, cue: null, free: true, bark: true, anchors: [], start: this.now,
    });
    this.at(u.end, () => this.ordered(c, u.end));
  }

  private ordered(c: Customer, t: number): void {
    if (c.state !== 'barking' || !this.inPlay) return;
    c.state = 'waiting';
    c.readyAt = t;
    c.patience = c.patienceMax;
    this.drinksOrdered += c.orders.length - c.served;
    this.lastBarkEnd = { cid: c.id, t };
    this.emit({ type: 'order', cid: c.id, recipe: this.currentRecipe(c) ?? '' });
    const f = c.arrival.flags?.ordered;
    if (f) this.setFlag(f, true);
  }

  private drainRate(c: Customer): number {
    if (!this.inPlay || !this.isWaiting(c)) return 0;
    const d = this.tuning.drain;
    let m = 1;
    if (d.wavePhases.includes(this.phase)) m *= d.waveUnserved;
    // A hold on a quiet channel costs the time it takes and nothing more.
    if (this.listen && (!this.tuning.listen?.drainOnSpeech || this.heldSpeech())) m *= d.listen;
    else if (this.build && this.build.cid === c.id && this.build.steps.length > 0) m *= d.building;
    return m;
  }

  /** The held channel has speech: a line is playing, or one ended less than the settle time ago. */
  private heldSpeech(): boolean {
    const ch = this.listen?.channel;
    const L = this.tuning.listen;
    if (!ch || !L) return false;
    for (const u of this.utterances) {
      if (u.channel !== ch || u.start > this.now + EPS) continue;
      const last = u.words[u.words.length - 1];
      if (last && this.now < last.end + L.settleAfter - EPS) return true;
    }
    return false;
  }

  private patienceZero(c: Customer): void {
    if (c.arrival.atZero === 'lalo_serves') {
      c.laloServing = true;
      this.loseTarget(c);
      this.at(this.now + this.tuning.helpers.laloServes, () => {
        if (c.state === 'gone' || c.state === 'leaving') return;
        this.emit({ type: 'lalo_serves', cid: c.id });
        this.helperLine(this.night.helpers.laloServes, null);
        while (c.served < c.orders.length) this.serve(c, 'good', true, 1);
        c.laloServing = false;
      });
      return;
    }
    // Walkout.
    c.walkedOut = true;
    this.walkouts++;
    this.score += this.tuning.score.walkout;
    this.emit({ type: 'walkout', cid: c.id });
    this.loseTarget(c);
    this.leave(c, 'walkout', this.tuning.helpers.walkOff);
    if (!this.firstWalkoutDone) {
      this.firstWalkoutDone = true;
      this.helperLine(this.night.helpers.firstWalkout, null);
    }
  }

  /** A build whose target is gone: the glass goes back, or Lalo dumps a started build. */
  private loseTarget(c: Customer): void {
    const b = this.build;
    if (!b || b.cid !== c.id) return;
    if (this.pour) this.cancelPour();
    if (this.shake) this.abandonShake();
    if (b.steps.length > 0) {
      b.wrong = true;
      this.dump(this.now);
    } else {
      this.build = null;
      this.zoneFreeAt = this.now;
      this.zoneDelay = this.tuning.helpers.wiliSet;
    }
  }

  private scheduleLeave(c: Customer): void {
    if (c.state !== 'staying') return;
    const a = c.arrival;
    if (a.stayToClose) {
      // On the stool until the lights come up: the house's close walks them out.
      c.leaveAt = null;
      return;
    }
    let t = (c.lastServeAt ?? this.now) + a.dwell;
    if (a.stayUntil !== undefined) t = Math.max(t, a.stayUntil);
    if (a.stayAfterReply !== undefined && c.replyEndAt !== null) t = Math.max(t, c.replyEndAt + a.stayAfterReply);
    c.leaveAt = t;
    const token = ++this.token;
    (c as Customer & { leaveToken?: number }).leaveToken = token;
    this.at(Math.max(t, this.now), () => {
      if ((c as Customer & { leaveToken?: number }).leaveToken !== token || c.state !== 'staying') return;
      if (this.customerBusy(c)) {
        this.at(this.now + 0.5, () => this.scheduleLeave(c));
        return;
      }
      this.leave(c, 'dwell', this.tuning.helpers.walkOff);
    });
  }

  /** A customer with a line, a cue or an option strip still to come stays. */
  private customerBusy(c: Customer): boolean {
    if (this.options?.cid === c.id) return true;
    if (this.utterances.some((u) => u.cid === c.id && u.end > this.now)) return true;
    return this.cueRuns.some((r) => (r.state === 'armed' || r.state === 'playing') && this.cueChannelCid(r.cue) === c.id);
  }

  private leave(c: Customer, reason: 'dwell' | 'walkout' | 'close' | 'cue', walk: number): void {
    if (c.state === 'leaving' || c.state === 'gone') return;
    if (c.state === 'queued') {
      c.state = 'gone';
      this.queue = this.queue.filter((q) => q !== c);
      return;
    }
    this.loseTarget(c);
    c.state = 'leaving';
    c.leftAt = this.now;
    this.emit({ type: 'leave', cid: c.id, reason });
    // The neighbour mark sits under a station and leaves with whoever sits there (the valets, 3:40).
    if (c.seat === this.neighbourAt && this.chalk.neighbour.on) this.chalkOff('neighbour', false);
    if (c.seat && this.settled[c.seat]) this.unsettle(c.seat);
    this.at(this.now + walk, () => {
      c.state = 'gone';
      this.emit({ type: 'gone', cid: c.id });
      const next = this.queue.shift();
      if (next && this.inPlay) this.arrive(next);
    });
  }

  // --------------------------------------------------------------------- Wili

  private oldestUnbuilt(): Customer | null {
    let best: Customer | null = null;
    for (const c of this.customers) {
      if (!this.isWaiting(c)) continue;
      if (this.flight?.cid === c.id) continue;
      if (!best || c.readyAt < best.readyAt) best = c;
    }
    return best;
  }

  private evaluateWili(): void {
    if (this.build || this.wiliPending || !this.inPlay) return;
    const c = this.oldestUnbuilt();
    if (!c) return;
    const t = Math.max(c.readyAt + this.tuning.helpers.wiliSet, this.zoneFreeAt + this.zoneDelay, this.now);
    this.wiliPending = true;
    this.at(t, () => {
      this.wiliPending = false;
      if (this.build || !this.inPlay) return;
      const target = this.oldestUnbuilt();
      if (!target) return;
      const recipeId = this.currentRecipe(target) as string;
      const recipe = this.bundle.rail.recipes[recipeId] as Recipe;
      this.build = {
        cid: target.id, recipeId, recipe, vessel: recipe.vessel, setAt: this.now, steps: [],
        done: recipe.steps.map(() => false), wrong: false, methodReady: false, dumping: false, straining: false, poured: [],
      };
      this.emit({ type: 'vessel_set', vessel: recipe.vessel, cid: target.id });
      if (!this.firstGlassDone) {
        this.firstGlassDone = true;
        this.at(this.now + this.tuning.chalk.bottleDelay, () => {
          if (this.inPlay) this.chalkOn('bottle');
        });
      }
    });
  }

  // -------------------------------------------------------------------- pours

  private bandFor(tier: string): number {
    const t = this.tuning.tiers[tier] ?? this.tuning.tiers['well'];
    return (t?.perfect ?? 0.2) * this.bandMult;
  }

  private pourStart(slot: number, t: number): void {
    if (!this.inPlay) return; // refused silently (before the glass, at close)
    if (this.listen) {
      this.emit({ type: 'refused', reason: 'listen', slot });
      this.ragPress();
      this.handsBusy();
      return;
    }
    if (this.pour || this.shake) return; // the first hold holds
    const b = this.build;
    const bottle = this.bottleAt(slot);
    if (!b || b.dumping || b.straining || b.wrong || !bottle) {
      this.emit({ type: 'refused', reason: 'no_glass', slot });
      return;
    }
    const steps = b.recipe.steps;
    let stepIndex: number | null = null;
    let wrong = false;
    const idx = steps.findIndex((s, i) => 'pour' in s && s.pour === bottle.id && !b.done[i]);
    if (idx < 0 || b.methodReady) wrong = true;
    else {
      const s = steps[idx] as { pour: string; counts?: number; fill?: boolean };
      const spiritsLeft = steps.some((o, j) => 'pour' in o && !o.fill && !b.done[j]);
      if (s.fill && spiritsLeft) wrong = true; // a fill before the spirit
      else stepIndex = idx;
    }
    const p = this.tuning.pour;
    let spec: PourSpec;
    const band = this.bandFor(b.recipe.tier);
    if (stepIndex !== null) {
      const s = steps[stepIndex] as { counts?: number; fill?: boolean };
      spec = s.fill ? { counts: p.fillCounts, perfectHalf: band, fill: true } : { counts: s.counts ?? 5, perfectHalf: band };
    } else {
      spec = bottle.kind === 'mixer' ? { counts: p.fillCounts, perfectHalf: band, fill: true } : { counts: 5, perfectHalf: band };
    }
    const half = spec.perfectHalf * (spec.fill ? p.fillBandMult : 1);
    const target = spec.counts * p.countSec;
    const token = ++this.token;
    const autoAt = t + target + 2 * half + p.autoReleaseExtra;
    this.pour = { slot, t0: t, stepIndex, spec, wrong, autoAt, token };
    this.emit({ type: 'pour_start', slot, t });
    this.at(autoAt, () => {
      if (this.pour?.token === token) this.finishPour(autoAt, true);
    });
    // Lalo's garnish drops 0.3 s before the last pour's target.
    const lastPour = stepIndex !== null && !steps.some((o, j) => j !== stepIndex && 'pour' in o && !b.done[j]) && !steps.some((o) => 'method' in o);
    if (lastPour && b.recipe.garnish) {
      this.at(t + target - this.tuning.helpers.garnishLead, () => {
        if (this.pour?.token === token) {
          this.lastGarnish = { at: this.now };
          this.emit({ type: 'garnish', cid: b.cid });
        }
      });
    }
  }

  private cancelPour(): void {
    this.pour = null;
  }

  private finishPour(t: number, auto: boolean): void {
    const pr = this.pour;
    const b = this.build;
    if (!pr) return;
    this.pour = null;
    const held = Math.max(0, t - pr.t0);
    const res = judgePour({ ...pr.spec, perfectHalf: pr.spec.perfectHalf * (pr.spec.fill ? this.tuning.pour.fillBandMult / 2 : 1) }, held);
    const grade: StepGrade = auto ? 'miss' : res.grade;
    this.emit({ type: 'pour_end', slot: pr.slot, grade, held, auto, spill: auto && !!pr.spec.fill, wrong: pr.wrong, t });
    this.judgeFlash = { grade, at: t };
    if (grade !== 'miss') this.chalkOff('bottle', true);
    if (!b) return;
    if (grade !== 'miss' && !pr.wrong && pr.stepIndex !== null) this.goodPour = true;
    b.poured.push({ slot: pr.slot, counts: Math.min(held / this.tuning.pour.countSec, pr.spec.counts * 1.4) });
    b.steps.push({ stepIndex: pr.stepIndex, slot: pr.slot, grade, method: false });
    if (pr.wrong || pr.stepIndex === null) {
      b.wrong = true;
      this.dump(t);
      return;
    }
    b.done[pr.stepIndex] = true;
    if (b.steps.filter((s) => s.grade === 'miss').length >= 3) {
      b.wrong = true;
      this.dump(t);
      return;
    }
    const pending = b.recipe.steps.findIndex((s, i) => !b.done[i]);
    if (pending < 0) {
      this.complete(t, 'highball');
      return;
    }
    const s = b.recipe.steps[pending];
    if (s && 'method' in s && b.recipe.steps.every((o, i) => b.done[i] || 'method' in o)) {
      b.methodReady = true;
      this.emit({ type: 'method_ready', t });
      if (this.taught.has('shaker')) return;
      this.chalkOn('shaker');
    }
  }

  private methodStart(t: number): void {
    if (!this.inPlay) return;
    if (this.listen) {
      if (this.build?.methodReady) {
        this.emit({ type: 'refused', reason: 'listen', slot: null });
        this.ragPress();
        this.handsBusy();
      }
      return;
    }
    const b = this.build;
    if (!b || !b.methodReady || this.shake || this.pour || b.dumping || b.straining) return; // outside the method step: nothing
    const m = this.tuning.methods['shake'];
    if (!m) return;
    const half = m.perfect * this.bandMult;
    const token = ++this.token;
    const autoAt = t + m.targetSec + 2 * half + this.tuning.pour.autoReleaseExtra;
    this.shake = { t0: t, token, autoAt };
    this.emit({ type: 'shake_start', t });
    this.at(autoAt, () => {
      if (this.shake?.token === token) this.finishShake(autoAt, true);
    });
  }

  private abandonShake(): void {
    if (!this.shake) return;
    this.shake = null;
    this.emit({ type: 'shake_abandon' });
  }

  private finishShake(t: number, auto: boolean): void {
    const sh = this.shake;
    const b = this.build;
    if (!sh || !b) return;
    this.shake = null;
    const m = this.tuning.methods['shake'] as { perfect: number; targetSec: number };
    const held = Math.max(0, t - sh.t0);
    const res = judgePour({ counts: m.targetSec / this.tuning.pour.countSec, perfectHalf: m.perfect * this.bandMult }, held);
    const grade: StepGrade = auto ? 'miss' : res.grade;
    this.emit({ type: 'shake_end', grade, held, auto, t });
    this.judgeFlash = { grade, at: t };
    if (grade !== 'miss') this.chalkOff('shaker', true);
    const mi = b.recipe.steps.findIndex((s) => 'method' in s);
    b.steps.push({ stepIndex: mi, slot: null, grade, method: true });
    b.done[mi] = true;
    b.methodReady = false;
    if (b.steps.filter((s) => s.grade === 'miss').length >= 3) {
      b.wrong = true;
      this.dump(t);
      return;
    }
    // It strains into the coupe by itself, at any quality.
    b.straining = true;
    this.emit({ type: 'strain', t });
    this.complete(t, 'coupe', this.tuning.helpers.strain);
  }

  /** The last step landed: the drink leaves the zone and is served after the slide. */
  private complete(t: number, vessel: 'highball' | 'coupe', strain = 0): void {
    const b = this.build as Build;
    const c = this.customer(b.cid) as Customer;
    const quality = drinkQuality(b.steps.map((s) => s.grade), !b.wrong);
    const frac = c.patience / c.patienceMax;
    c.inFlight = true;
    const serveAt = t + strain + this.tuning.helpers.slide;
    this.flight = { cid: c.id, vessel, at: t + strain, serveAt, recipeId: b.recipeId };
    const recipeId = b.recipeId;
    const clearBuild = () => {
      if (this.build === b) this.build = null;
      this.zoneFreeAt = serveAt;
      this.zoneDelay = this.tuning.helpers.wiliSet;
      this.emit({ type: 'slide', cid: c.id });
    };
    if (strain > 0) this.at(t + strain, clearBuild);
    else clearBuild();
    this.at(serveAt, () => {
      if (this.flight?.cid === c.id) this.flight = null;
      c.inFlight = false;
      if (c.state === 'gone' || c.state === 'leaving' || !this.inPlay) return;
      this.serve(c, quality, false, frac, recipeId);
    });
  }

  private dump(t: number): void {
    this.goodPour = false;
    const b = this.build;
    if (!b || b.dumping) return;
    b.dumping = true;
    if (this.chalk.shaker.on) this.chalkOff('shaker', false);
    const at = Math.max(t + this.tuning.helpers.laloDump, this.now);
    this.at(at, () => {
      if (this.build !== b) return;
      this.build = null;
      this.lastDump = { at: this.now };
      this.zoneFreeAt = this.now;
      this.zoneDelay = this.tuning.helpers.wiliReset;
      this.emit({ type: 'dump', cid: b.cid });
      if (this.inPlay) this.helperLine(this.night.helpers.dump, null);
    });
  }

  private serve(c: Customer, quality: DrinkQuality, byLalo: boolean, frac: number, recipeId?: string): void {
    const tn = this.tuning;
    const rid = recipeId ?? this.currentRecipe(c) ?? '';
    const recipe = this.bundle.rail.recipes[rid];
    const orderIndex = c.served;
    c.served++;
    c.lastServeAt = this.now;
    let mood: Mood = frac >= tn.mood.warm ? 'warm' : frac >= tn.mood.neutral ? 'neutral' : 'cold';
    const order: Mood[] = ['cold', 'neutral', 'warm'];
    if (quality === 'perfect') mood = order[Math.min(2, order.indexOf(mood) + 1)] as Mood;
    if (quality === 'sloppy') mood = order[Math.max(0, order.indexOf(mood) - 1)] as Mood;
    let tip = 0;
    if (!byLalo && recipe) {
      const base = (tn.tiers[recipe.tier]?.tipBase ?? 0) * (recipe.tipMult ?? 1);
      tip = base * tn.tips.quality[quality] * tn.tips.mood[mood] * tn.tips.type[c.arrival.type];
      tip = Math.round(tip * 100) / 100;
      this.score += tn.score[quality];
      c.servedByPlayer++;
      if (c.servedByPlayer === 1) this.heads += c.arrival.npc === 'valet_pair' ? 2 : 1;
    }
    c.tips += tip;
    this.tipsTotal += tip;
    c.lastMood = mood;
    this.emit({ type: 'serve', cid: c.id, quality, mood, tip, byLalo });
    if (!byLalo) {
      this.servedGrade[c.id] = quality;
      // The first drink served that holds a pour judged Good or better.
      const mark = this.night.marks?.firstGood;
      if (mark && this.goodPour && this.flags[mark] !== true) this.setFlag(mark, true);
      this.goodPour = false;
    }
    const f = c.arrival.flags;
    if (c.served >= c.orders.length) {
      if (f?.served) this.setFlag(f.served, true);
      if (f?.quality) this.setFlag(f.quality, quality);
    }
    // The stake.
    const st = this.stake;
    if (st && st.cid === c.id && st.orderIndex === orderIndex && st.reordered === null) {
      st.reordered = !byLalo && (quality === 'perfect' || quality === 'good') && this.now < st.T + st.windowS;
      if (st.reordered) {
        this.at(this.now + tn.helpers.reorderDelay, () => this.reorder(c, rid));
      }
    }
    if (c.served >= c.orders.length) {
      c.state = 'staying';
      this.scheduleLeave(c);
    }
  }

  /** One more for the road: a served customer still on the stool orders again, with a free bark. */
  private oneMore(c: Customer, recipeId: string, bark: string): void {
    if (c.state !== 'staying' || !this.inPlay || !c.seat) return;
    c.state = 'barking';
    c.leaveAt = null;
    c.orders.push(recipeId);
    const u = this.say({
      channel: c.seat, speaker: c.id, cid: c.id, text: bark,
      knot: `bark.${c.id}.more`, lineId: null, cue: null, free: true, bark: true, anchors: [], start: this.now,
    });
    this.at(u.end, () => this.ordered(c, u.end));
  }

  private reorder(c: Customer, recipeId: string): void {
    if (c.state !== 'staying' || !this.inPlay) return;
    c.state = 'barking';
    c.orders.push(recipeId);
    const u = this.helperLine(this.night.helpers.stakeReorder, c);
    const end = u?.end ?? this.now;
    this.at(end, () => this.ordered(c, end));
  }

  // ------------------------------------------------------------------- Listen

  private listenStart(channel: Channel | null, t: number): void {
    if (!this.inPlay) return;
    if (this.listen) {
      if (this.listen.channel === channel) return;
      this.closeHold(t);
    } else {
      // The hands take the rag. The wipe starts once it is in hand.
      this.rag = { from: t, to: null, wipeFrom: t + this.ragParams.take, phase: 0, pressAt: null };
    }
    if (this.pour) this.finishPour(Math.max(t, this.pour.t0), false);
    if (this.shake) this.abandonShake();
    if (this.customers.some((c) => this.isWaiting(c)) || this.build) this.handsBusy();
    this.listen = { channel, from: t };
    if (channel) this.holds[channel].push({ from: t, to: null });
    this.emit({ type: 'listen', on: true, channel, t });
    // A hold on a station that has gone quiet is answered at once.
    this.quiet = null;
    if (channel && channel !== 'staff' && this.settled[channel]) {
      const who = this.customers.find((c) => c.seat === channel && (c.state === 'waiting' || c.state === 'staying'));
      this.quiet = { channel, cid: who?.id ?? null, at: t };
      this.emit({ type: 'quiet', channel, cid: who?.id ?? null, t });
    }
  }

  /** A pour refused while listening: the wiping hand stops and presses flat. */
  private ragPress(): void {
    const r = this.rag;
    if (!r || r.to !== null) return;
    r.phase = ragPhase(r, this.now, this.ragParams);
    r.wipeFrom = this.now + this.ragParams.press;
    r.pressAt = this.now;
  }

  private settle(ch: StationId, lastEnd: number): void {
    if (!this.inPlay || this.settled[ch]) return;
    if (this.lastWordEnd[ch] > lastEnd + EPS) return; // the station has spoken since
    if (!this.channelSpeakerPresent(ch)) return;
    this.settled[ch] = { since: this.now };
    this.emit({ type: 'settled', channel: ch, on: true });
    // A chalk mark never invites a hold on silent men. It returns with the next unheard word.
    if (this.chalk.neighbour.on && this.neighbourAt === ch) this.chalkOff('neighbour', false);
  }

  private unsettle(ch: StationId): void {
    if (!this.settled[ch]) return;
    this.settled[ch] = null;
    this.unsettledAt[ch] = this.now;
    if (this.quiet?.channel === ch) this.quiet = null;
    this.emit({ type: 'settled', channel: ch, on: false });
  }

  private closeHold(t: number): void {
    const ch = this.listen?.channel;
    if (ch) {
      const h = this.holds[ch][this.holds[ch].length - 1];
      if (h && h.to === null) h.to = t;
    }
  }

  private listenEnd(t: number): void {
    if (!this.listen) return;
    this.closeHold(t);
    const ch = this.listen.channel;
    this.listen = null;
    this.quiet = null;
    if (this.rag && this.rag.to === null) {
      // The rag goes down where the hand is. A pour pressed on this frame is taken: nothing waits for the pose.
      this.rag.phase = ragPhase(this.rag, t, this.ragParams);
      this.rag.wipeFrom = Infinity;
      this.rag.to = t;
    }
    this.emit({ type: 'listen', on: false, channel: ch, t });
  }

  private handsBusy(): void {
    if (this.taught.has('hands_busy')) return;
    this.chalkOn('hands_busy');
    this.teach('hands_busy');
    this.at(this.now + this.tuning.chalk.handsBusySec, () => this.chalkOff('hands_busy', true));
  }

  // -------------------------------------------------------------------- chalk

  private chalkOn(id: ChalkId): void {
    if (this.taught.has(id) && id !== 'hands_busy') return;
    if (this.chalk[id].on) return;
    this.chalk[id] = { on: true, at: this.now };
    this.emit({ type: 'chalk', id, on: true });
  }

  private chalkOff(id: ChalkId, taught: boolean): void {
    if (taught) this.teach(id);
    if (!this.chalk[id].on) return;
    this.chalk[id] = { on: false, at: this.now };
    this.emit({ type: 'chalk', id, on: false });
  }

  private teach(id: ChalkId): void {
    if (this.taught.has(id)) return;
    this.taught.add(id);
    this.emit({ type: 'taught', id });
  }

  // ------------------------------------------------------------- speech, cues

  private resolveChannel(ch: string): Channel | null {
    if (ch === 'staff' || (STATIONS as readonly string[]).includes(ch)) return ch as Channel;
    return this.customer(ch)?.seat ?? null;
  }

  private cueChannelCid(cue: Cue): string | null {
    return this.night.arrivals.some((a) => a.id === cue.channel) ? cue.channel : null;
  }

  private resolve = (path: string): Value => {
    if (path.startsWith('flag.')) return this.flags[path.slice(5)] ?? false;
    if (path === 'shift.front') return this.frontStation() ?? '';
    if (path === 'shift.unstarted') return this.unstarted();
    // An order is waiting or a drink is being built: the hands have somewhere to be.
    if (path === 'shift.busy') return !!this.build || this.customers.some((c) => this.isWaiting(c));
    if (path === 'shift.phase' || path === 'phase') return this.phase;
    if (path === 'shift.t') return this.now;
    if (path === 'background') return this.background ?? 'none';
    if (path === 'player.f') return this.gender === 'f';
    if (path === 'name') return this.playerName;
    if (path === 'date') return this.night.date ?? '';
    if (path.startsWith('served.')) return this.servedGrade[path.slice(7)] ?? 'none';
    if (path.startsWith('report.') && path.endsWith('.who')) return this.report[path.slice(7, -4)]?.who ?? 'none';
    return false;
  };

  private say(o: {
    channel: Channel; speaker: string; cid: string | null; text: string; knot: string; lineId: string | null;
    cue: string | null; free: boolean; bark: boolean; anchors: NonNullable<Line['anchors']>; start: number; crumb?: string; talk?: boolean;
  }): Utterance {
    const text = resolveMarkup(o.text, this.gender);
    const words = timeLine(text, o.start, 1, this.speech);
    const u: Utterance = {
      id: ++this.uttSeq, cue: o.cue, knot: o.knot, lineId: o.lineId, channel: o.channel, speaker: o.speaker, cid: o.cid,
      text, words, free: o.free, bark: o.bark, talk: !!o.talk, anchors: o.anchors, captured: words.map(() => null), clear: words.map(() => null),
      start: o.start, end: lineEnd(words, this.speech),
    };
    this.utterances.push(u);
    const L = this.tuning.listen;
    const last = words[words.length - 1];
    if (L && last) {
      // An overheard cue's station settles a beat after its last word. (Every line gets the timer: Listen's drain turns there.)
      const ch = o.channel;
      const overheard = o.cue !== null && !o.free && ch !== 'staff';
      this.at(last.end + L.settleAfter, () => {
        if (overheard) this.settle(ch as StationId, last.end);
      });
      // Bar talk keeps clear of an authored overheard line: it looks again when the gap has passed.
      if (overheard && !o.talk) this.at(u.end + L.talkGap, () => undefined);
    }
    this.at(u.start, () => this.emit({ type: 'line_start', utt: u.id }));
    words.forEach((w, i) => {
      this.at(w.start, () => this.wordStart(u, i));
      this.at(w.mid, () => this.wordMid(u, i));
    });
    this.at(u.end, () => this.emit({ type: 'line_end', utt: u.id }));
    const crumb = o.crumb;
    if (crumb) {
      this.at(u.end, () => {
        if (this.crumbs.includes(crumb)) return;
        this.crumbs.push(crumb);
        this.emit({ type: 'crumb', id: crumb });
      });
    }
    return u;
  }

  private isFree(u: Utterance): boolean {
    return u.free || u.channel === 'staff' || u.channel === this.frontStation();
  }

  private wordStart(u: Utterance, i: number): void {
    const free = this.isFree(u);
    const clear = free || this.listen?.channel === u.channel;
    u.clear[i] = clear;
    const w = u.words[i] as TimedWord;
    this.lastWordEnd[u.channel] = Math.max(this.lastWordEnd[u.channel], w.end);
    if (u.channel !== 'staff' && this.settled[u.channel]) this.unsettle(u.channel);
    this.emit({ type: 'word_start', utt: u.id, index: i, clear });
    if (!clear && this.inPlay) {
      // The mark sits under whoever is speaking unheard.
      if (u.channel !== 'staff') this.neighbourAt = u.channel;
      this.chalkOn('neighbour');
    }
  }

  private wordMid(u: Utterance, i: number): void {
    const w = u.words[i] as TimedWord;
    const free = this.isFree(u);
    const viaListen = !free && u.channel !== 'staff' && isCaptured(w, this.holds[u.channel]);
    const captured = free || viaListen;
    u.captured[i] = captured;
    this.emit({ type: 'word', utt: u.id, index: i, captured, viaListen });
    if (viaListen) this.chalkOff('neighbour', true);
    if (captured) {
      const bare = w.text.replace(/[^\p{L}\p{N}'’-]/gu, '');
      for (const an of u.anchors) {
        if (an.word !== bare) continue;
        if (!this.heardAnchors.has(an.id)) this.heardAnchors.set(an.id, `${u.knot}.${u.lineId ?? ''}`);
        if (an.kind === 'who' && u.lineId) this.heardAnchors.set(an.id, `${u.knot}.${u.lineId}`);
        if (an.sets && this.flags[an.sets] !== true) this.setFlag(an.sets, true);
      }
    }
  }

  private knotLines(k: Knot): Line[] {
    if (k.variants) {
      for (const v of k.variants) if (!v.when || truthy(evalExpr(parseExpr(v.when), this.resolve))) return v.lines;
      return [];
    }
    return k.lines ?? [];
  }

  /** Play a knot on a channel; returns the last utterance. */
  private playKnot(knotId: string, channel: Channel, start: number, cue: string | null, self: Customer | null): Utterance | null {
    const k = this.night.knots[knotId];
    if (!k) return null;
    let t = start;
    let last: Utterance | null = null;
    for (const line of this.knotLines(k)) {
      const speaker = line.who === 'self' ? (self?.id ?? 'self') : line.who;
      const cid = self?.id ?? (this.customer(speaker) ? speaker : null);
      last = this.say({
        channel, speaker, cid, text: line.text, knot: knotId, lineId: line.id ?? null, cue,
        free: !!k.free || !!k.bark, bark: !!k.bark, talk: !!k.ambience, anchors: line.anchors ?? [], start: t,
        ...(line.crumb ? { crumb: line.crumb } : {}),
      });
      t = last.end + this.speech.lineGap;
    }
    return last;
  }

  private helperLine(knotId: string, self: Customer | null): Utterance | null {
    const ch: Channel = self?.seat ?? 'staff';
    // Staff lines queue behind a line already playing on the staff channel.
    const busyUntil = Math.max(this.now, ...this.utterances.filter((u) => u.channel === ch && u.end > this.now).map((u) => u.end + this.speech.lineGap));
    return this.playKnot(knotId, ch, busyUntil, null, self);
  }

  private evaluate(): void {
    this.evaluateWili();
    this.evaluateCues();
  }

  private evaluateCues(): void {
    if (!this.inPlay) return;
    for (const r of this.cueRuns) this.tryCue(r, false);
  }

  /** Start a pending cue if its moment has come. `last` is the end of its window: it no longer waits for `prefer`. */
  private tryCue(r: CueRun, last: boolean): void {
    if (r.state !== 'pending') return;
    const c = r.cue;
    if (this.now < c.at - EPS) return;
    if (c.until !== undefined && this.now > c.until + EPS) {
      this.skipCue(r);
      return;
    }
    if (c.after) {
      const o = this.cueRuns.find((x) => x.cue.id === c.after?.cue);
      const ok = o && (o.state === 'skipped' || (o.state === 'done' && o.endAt !== null && this.now >= o.endAt + c.after.gap - EPS));
      if (!ok) return;
    }
    const ch = this.resolveChannel(c.channel);
    if (!ch) return;
    if (ch !== 'staff' && this.cueChannelCid(c) === null && !this.channelSpeakerPresent(ch)) return;
    if (this.utterances.some((u) => u.channel === ch && u.end > this.now + EPS && !u.bark)) return;
    if (r.when && !truthy(evalExpr(r.when, this.resolve))) return;
    if (r.talk && !this.talkClear(r)) return;
    if (r.prefer && !last && !truthy(evalExpr(r.prefer, this.resolve))) return;
    if (c.delay) {
      r.state = 'armed';
      this.at(this.now + c.delay, () => this.startCue(r));
    } else this.startCue(r);
  }

  /** An overheard cue: a station's, and neither free nor a bark. */
  private overheardCue(r: CueRun): boolean {
    const k = this.night.knots[r.cue.knot];
    return r.cue.channel !== 'staff' && !!k && !k.free && !k.bark;
  }

  /**
   * Bar talk waits for its speaker to be served and not the front (the front is heard for free),
   * plays one line at a time, and keeps clear of the authored overheard cues.
   */
  private talkClear(r: CueRun): boolean {
    const c = this.customer(r.cue.channel);
    if (!c || c.state !== 'staying' || this.front() === c) return false;
    const gap = this.tuning.listen?.talkGap ?? 0;
    for (const u of this.utterances) {
      if (u.cue === null || u.free || u.channel === 'staff') continue;
      if (u.end > this.now + EPS) return false;
      if (!u.talk && this.now < u.end + gap - EPS) return false;
    }
    for (const o of this.cueRuns) {
      if (o === r || o.talk || !this.overheardCue(o)) continue;
      if (o.state === 'armed' || o.state === 'playing') return false;
      // An authored cue whose window is open may start at any moment.
      if (o.state === 'pending' && o.cue.until !== undefined && this.now >= o.cue.at - EPS) return false;
    }
    return true;
  }

  private channelSpeakerPresent(ch: Channel): boolean {
    return this.customers.some((c) => c.seat === ch && (c.state === 'waiting' || c.state === 'staying' || c.state === 'barking'));
  }

  private skipCue(r: CueRun): void {
    r.state = 'skipped';
    this.emit({ type: 'cue', cue: r.cue.id, state: 'skip' });
    if (r.cue.onSkip) {
      const c = this.customer(r.cue.onSkip.leave);
      if (c) this.leave(c, 'cue', this.tuning.helpers.walkOff);
    }
  }

  private startCue(r: CueRun): void {
    if (!this.inPlay) {
      r.state = 'skipped';
      return;
    }
    const ch = this.resolveChannel(r.cue.channel);
    if (!ch) {
      r.state = 'skipped';
      return;
    }
    r.state = 'playing';
    r.startAt = this.now;
    this.emit({ type: 'cue', cue: r.cue.id, state: 'start' });
    const chCid = this.cueChannelCid(r.cue);
    const self = chCid ? (this.customer(chCid) ?? null) : null;
    if (r.cue.stake) this.setStake(r, ch);
    const last = this.playKnot(r.cue.knot, ch, this.now, r.cue.id, self);
    const end = last?.end ?? this.now;
    this.at(end, () => {
      r.state = 'done';
      r.endAt = end;
      this.emit({ type: 'cue', cue: r.cue.id, state: 'end' });
      const k = this.night.knots[r.cue.knot];
      if (k?.options) this.showOptions(r, ch, self, k.options);
      if (r.cue.onEnd) {
        const c = this.customer(r.cue.onEnd.leave);
        if (c) this.leave(c, 'cue', this.tuning.helpers.walkOff);
      }
    });
  }

  private setStake(r: CueRun, ch: Channel): void {
    const excluded = new Set(this.customers.filter((c) => c.seat === ch).map((c) => c.id));
    let stake: Customer | null = null;
    const lb = this.lastBarkEnd;
    if (lb && Math.abs(lb.t - this.now) < 1e-6 && !excluded.has(lb.cid)) stake = this.customer(lb.cid) ?? null;
    if (!stake) {
      for (const c of this.customers) {
        if (!this.isWaiting(c) || excluded.has(c.id)) continue;
        if (this.build && this.build.cid === c.id && this.build.steps.length > 0) continue;
        if (!stake || c.readyAt < stake.readyAt) stake = c;
      }
    }
    if (stake) this.stake = { cid: stake.id, orderIndex: stake.served, T: this.now, windowS: r.cue.stake?.windowS ?? 0, reordered: null };
  }

  // ------------------------------------------------------------------ options

  private showOptions(r: CueRun, ch: Channel, self: Customer | null, o: NonNullable<Knot['options']>): void {
    if (!this.inPlay) return;
    this.options = { cue: r.cue.id, cid: self?.id ?? null, channel: ch, shownAt: this.now, until: this.now + o.timeout, choices: o.choices, silence: o.silence };
    this.emit({ type: 'options', on: true });
    const strip = this.options;
    this.at(strip.until, () => {
      if (this.options === strip) this.pickOption(o.choices.length);
    });
  }

  private pickOption(index: number): void {
    const o = this.options;
    if (!o || index < 0 || index > o.choices.length) return;
    this.options = null;
    this.optionPicked = { index, at: this.now };
    this.emit({ type: 'options', on: false });
    this.emit({ type: 'option_pick', index });
    const choice = o.choices[index];
    this.setFlag(`${this.night.id}.${o.cue}`, choice ? choice.key : o.silence.key);
    const c = o.cid ? this.customer(o.cid) : null;
    const replyAt = this.now + this.tuning.helpers.replyDelay;
    if (choice?.reply) {
      const u = this.say({
        channel: o.channel, speaker: c?.id ?? 'self', cid: c?.id ?? null, text: choice.reply, knot: `${o.cue}.reply`,
        lineId: null, cue: o.cue, free: true, bark: false, anchors: [], start: replyAt,
      });
      if (c) c.replyEndAt = u.end;
      this.at(u.end, () => this.afterReply(c));
    } else {
      if (c) c.replyEndAt = replyAt;
      this.at(replyAt, () => this.afterReply(c));
    }
  }

  private afterReply(c: Customer | null | undefined): void {
    if (!c) return;
    if (c.state === 'staying') this.scheduleLeave(c);
  }

  // -------------------------------------------------------------------- close

  private startClose(): void {
    const tc = this.tuning.close;
    this.setPhase('close');
    if (this.listen) this.listenEnd(this.now);
    if (this.pour) this.cancelPour();
    if (this.shake) this.abandonShake();
    if (this.build) {
      // A live build at 5:00 is abandoned and Lalo dumps it.
      const b = this.build;
      this.build = null;
      this.lastDump = { at: this.now };
      this.emit({ type: 'dump', cid: b.cid });
    }
    this.options = null;
    for (const c of this.customers) if (c.state !== 'gone') this.leave(c, 'close', tc.leave);
    for (const c of this.queue) c.state = 'gone';
    this.queue = [];
    for (const r of this.cueRuns) if (r.state === 'pending' || r.state === 'armed') r.state = 'skipped';
    for (const id of ['bottle', 'neighbour', 'shaker'] as const) if (this.chalk[id].on) this.chalkOff(id, false);
    this.close = { at: this.now, step: 'house', stepAt: this.now, tapePrinted: false, tapeTorn: false, pick: null, slipText: null, done: false };
    const c0 = this.now;
    this.at(c0 + tc.vidalEnter, () => this.closeStep('vidal'));
    this.at(c0 + tc.vidalLine, () => {
      const u = this.playKnot(this.night.close.vidal, 'staff', this.now, null, null);
      this.at(u?.end ?? this.now, () => {
        this.closeStep('register');
        this.chalkOn('register');
      });
    });
  }

  private closeStep(step: CloseStep): void {
    if (!this.close) return;
    this.close.step = step;
    this.close.stepAt = this.now;
    this.emit({ type: 'close', step });
  }

  private closeTap(target: CloseTarget): void {
    const cs = this.close;
    if (!cs) return;
    const tc = this.tuning.close;
    if (target === 'register' && cs.step === 'register') {
      this.chalkOff('register', true);
      this.closeStep('ringing');
      this.at(this.now + tc.ring, () => {
        this.closeStep('printing');
        this.at(this.now + tc.print, () => {
          cs.tapePrinted = true;
          this.closeStep('jar');
          this.chalkOn('jar');
        });
      });
    } else if (target === 'tip_jar' && cs.step === 'jar') {
      this.chalkOff('jar', true);
      this.closeStep('counting');
      this.at(this.now + tc.count, () => {
        this.closeStep('counted');
        this.at(this.now + tc.napkinDelay, () => {
          this.closeStep('napkin');
          this.chalkOn('napkin_slot');
        });
      });
    } else if (target === 'napkin_slot' && cs.step === 'napkin') {
      this.chalkOff('napkin_slot', true);
      this.closeStep('list');
    } else if (target === 'tape' && cs.tapePrinted && !cs.tapeTorn && this.tapeLive()) {
      cs.tapeTorn = true;
      this.emit({ type: 'tape_torn' });
      this.setFlag('noticed_register', true);
      this.notes.push({ id: this.night.close.tapeNote.id, anchors: [...this.night.close.tapeNote.anchors] });
    }
  }

  tapeLive(): boolean {
    const cs = this.close;
    if (!cs || !cs.tapePrinted || cs.tapeTorn) return false;
    return ['jar', 'counting', 'counted', 'napkin', 'list', 'folding'].includes(cs.step);
  }

  private pickCandidate(index: number): void {
    const cs = this.close;
    if (!cs || cs.step !== 'list') return;
    const cands = this.candidates();
    const pick = cands[index];
    if (!pick) return;
    cs.pick = pick.anchor ?? 'blank';
    this.setFlag(this.night.napkin.flag, cs.pick);
    // The pick is the thread's filed Who, and the season's own flag for it.
    const nap = this.night.napkin;
    if (nap.thread) this.report[nap.thread] = { who: pick.anchor ?? 'none' };
    const also = pick.anchor ? nap.sets?.[pick.anchor] : undefined;
    if (also) this.setFlag(also, true);
    this.closeStep('folding');
    const tc = this.tuning.close;
    this.at(this.now + tc.fold + tc.slipDelay, () => {
      cs.slipText = this.slipText();
      this.closeStep('slip');
      const at = this.now;
      this.at(at + tc.slipShow, () => {
        if (cs.step === 'slip' && cs.stepAt === at) this.slipGone();
      });
    });
  }

  private slipGone(): void {
    const cs = this.close;
    if (!cs || cs.step !== 'slip') return;
    this.closeStep('lalo');
    const u = this.playKnot(this.night.close.lalo, 'staff', this.now, null, null);
    const tc = this.tuning.close;
    this.at((u?.end ?? this.now) + tc.fadeDelay, () => {
      this.closeStep('fade');
      this.at(this.now + tc.fade, () => {
        this.closeStep('card');
        cs.done = true;
      });
    });
  }
}
