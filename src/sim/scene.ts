// A scene: one ink knot played on a clock, away from the bar. The prologue is the first.
// Headless and deterministic, like the shift: step(dt, intents) returns the events of that
// span, and every timer fires at its exact time whatever the step size.
//
// What a scene plays:
//   lines      `speaker: text`, a word at a time on the speech clock; "[beat]" inside a line
//              is a short pause, a line that is only "[beat]" is a longer one with its tags
//   tags       #act #tell #expr #sfx #voice go out as events for the renderer and the audio;
//              #set #clear #event #crumb change the state; #wait:hold:<object> stops the
//              scene until the player has held that object; #wait:dwell:<s> waits
//   choices    a strip of up to three lines and a silence cell, timed; four lines make the
//              four-cell strip (no silence cell, no timer drawn, a long timeout); a single
//              line that carries #act is a thing to do, done by holding it
// The story reads state only through test("<condition>").
import type { Bundle, InkChunk, Tuning } from '../content-runtime/schema.ts';
import { testExpr, type Value } from '../content-runtime/expr.ts';
import { InkRunner, silenceIndex, tagValue, type InkChoice, type InkLine } from '../content-runtime/ink-runner.ts';
import { fillNames, shownText, splitBeats } from '../content-runtime/text.ts';
import { pauseAfter, timeLine, type SpeechParams, type TimedWord } from './listen.ts';

export type SceneIntent =
  /** A cell of the strip, in the order shown. */
  | { type: 'option'; index: number; t: number }
  /** Press and hold: 'option' is the act cell, anything else an object (#wait:hold). */
  | { type: 'hold_start'; target: string; t: number }
  | { type: 'hold_end'; t: number }
  /** The name and the salutation written on the letter. */
  | { type: 'identity'; name: string; f: boolean; t: number };

export type SceneEventBody =
  | { type: 'card'; on: boolean }
  | { type: 'line_start'; utt: number }
  | { type: 'word'; utt: number; index: number }
  | { type: 'line_end'; utt: number }
  | { type: 'act'; who: string; id: string }
  | { type: 'tell'; who: string; id: string }
  | { type: 'expr'; who: string; id: string }
  | { type: 'sfx'; id: string }
  | { type: 'voice'; id: string }
  | { type: 'story_event'; id: string }
  | { type: 'crumb'; id: string }
  | { type: 'flag'; name: string; value: boolean }
  | { type: 'options'; on: boolean }
  | { type: 'option_pick'; cell: number | null; silence: boolean; stance: string | null }
  | { type: 'wait'; on: boolean; target: string }
  | { type: 'hold'; on: boolean; target: string }
  | { type: 'refused'; reason: 'no_name' }
  | { type: 'background'; id: string }
  | { type: 'signed'; name: string; f: boolean }
  | { type: 'end' };
export type SceneEvent = SceneEventBody & { t: number };

export interface SceneUtterance {
  id: number;
  speaker: string;
  /** Text as shown; empty for a line that is only a pause. */
  text: string;
  words: TimedWord[];
  start: number;
  end: number;
}

export interface SceneCell {
  /** The ink choice this cell picks. */
  ink: number;
  key: string;
  text: string;
  stance: string | null;
  act: string | null;
  silence: boolean;
}

export interface SceneOptions {
  cells: SceneCell[];
  /** The ink choice taken at the timeout. */
  silenceInk: number;
  shownAt: number;
  until: number;
  /** False on the four-cell strip: no timer is drawn. */
  timer: boolean;
  /** True when the one line is a thing to do: hold the cell. */
  hold: boolean;
  /** True when the picked stance sets the background. */
  bag: boolean;
}

export interface SceneResult {
  knot: string;
  name: string;
  f: boolean;
  background: string | null;
  flags: Record<string, boolean>;
  events: string[];
  crumbs: string[];
}

export interface SceneOpts {
  /** State the story can read before it starts. */
  flags?: Record<string, boolean>;
  background?: string | null;
  name?: string;
  f?: boolean;
}

export const CELL_KEYS = ['J', 'K', 'L', ';'] as const;

type State = 'card' | 'play' | 'options' | 'wait' | 'ending' | 'done';

export class Scene {
  readonly tuning: Tuning;
  readonly knot: string;
  now: number;
  state: State = 'card';
  utterances: SceneUtterance[] = [];
  options: SceneOptions | null = null;
  /** The object the scene is waiting for the player to hold. */
  wait: { target: string; since: number } | null = null;
  hold: { target: string; from: number; until: number } | null = null;
  /** Every #act played, in order, for the renderer. */
  acts: Array<{ who: string; id: string; t: number }> = [];
  /** Every #tell played, in order. */
  tells: Array<{ who: string; id: string; t: number }> = [];
  /** When the scene's last line is over and the room starts to go dark. */
  endFrom: number | null = null;
  /** When the letter was signed. */
  signedAt: number | null = null;
  faces: Record<string, string> = {};
  flags: Record<string, boolean>;
  events: string[] = [];
  crumbs: string[] = [];
  background: string | null;
  name: string;
  f: boolean;
  signed = false;
  done = false;

  private readonly runner: InkRunner;
  private readonly speech: SpeechParams;
  private readonly p: Tuning['prologue'];
  private readonly replyDelay: number;
  private queue: Array<{ t: number; e: SceneEventBody }> = [];
  /** When the scene next moves by itself (a line ends, a strip times out, the card lifts). */
  private nextAt: number;
  private uttSeq = 0;

  constructor(bundle: Bundle, chunk: InkChunk, knot: string, opts: SceneOpts = {}) {
    this.tuning = bundle.tuning;
    this.p = bundle.tuning.prologue;
    this.speech = { wordSec: bundle.tuning.speech.wordSec, commaPause: bundle.tuning.speech.commaPause, stopPause: bundle.tuning.speech.stopPause };
    this.replyDelay = bundle.tuning.helpers.replyDelay;
    this.knot = knot;
    this.flags = { ...(opts.flags ?? {}) };
    this.background = opts.background ?? null;
    this.name = opts.name ?? '';
    this.f = opts.f ?? false;
    this.runner = new InkRunner(chunk.story, (c) => testExpr(c, (path) => this.resolve(path)));
    this.runner.start(knot);
    this.now = -(this.p.card + this.p.fade);
    this.nextAt = 0;
    this.queue.push({ t: this.now, e: { type: 'card', on: true } }, { t: 0, e: { type: 'card', on: false } });
  }

  /** The line being spoken, if any. */
  get speaking(): SceneUtterance | null {
    for (let i = this.utterances.length - 1; i >= 0; i--) {
      const u = this.utterances[i] as SceneUtterance;
      if (u.start <= this.now && this.now < u.end) return u;
      if (u.end <= this.now) break;
    }
    return null;
  }

  /** The last line with words that has started, for the caption. */
  get caption(): SceneUtterance | null {
    for (let i = this.utterances.length - 1; i >= 0; i--) {
      const u = this.utterances[i] as SceneUtterance;
      if (u.start <= this.now && u.words.length) return u;
    }
    return null;
  }

  /** Has this act been played yet? */
  did(id: string): number | null {
    const a = this.acts.find((x) => x.id === id);
    return a ? a.t : null;
  }

  /** 0..1 through the current hold. */
  holdProgress(): number {
    const h = this.hold;
    return h ? Math.min(1, Math.max(0, (this.now - h.from) / (h.until - h.from))) : 0;
  }

  result(): SceneResult {
    return { knot: this.knot, name: this.name, f: this.f, background: this.background, flags: { ...this.flags }, events: [...this.events], crumbs: [...this.crumbs] };
  }

  // ------------------------------------------------------------------- clock

  step(dt: number, intents: readonly SceneIntent[] = []): SceneEvent[] {
    const out: SceneEvent[] = [];
    const tEnd = this.now + dt;
    const pending = [...intents].sort((a, b) => a.t - b.t);
    for (;;) {
      const qt = this.queue.length ? (this.queue[0] as { t: number }).t : Infinity;
      const it = pending.length ? Math.max(this.now, (pending[0] as SceneIntent).t) : Infinity;
      const ht = this.hold ? this.hold.until : Infinity;
      const st = this.state === 'done' ? Infinity : this.nextAt;
      const next = Math.min(qt, it, ht, st);
      if (next > tEnd + 1e-9) break;
      this.now = Math.max(this.now, next);
      if (qt <= next) {
        const q = this.queue.shift() as { t: number; e: SceneEventBody };
        out.push({ ...q.e, t: q.t });
      } else if (it <= next) this.apply(pending.shift() as SceneIntent);
      else if (ht <= next) this.holdDone();
      else this.advance();
      this.flush(out);
    }
    this.now = tEnd;
    return out;
  }

  private flush(out: SceneEvent[]): void {
    this.queue.sort((a, b) => a.t - b.t);
    while (this.queue.length && (this.queue[0] as { t: number }).t <= this.now + 1e-9) {
      const q = this.queue.shift() as { t: number; e: SceneEventBody };
      out.push({ ...q.e, t: q.t });
    }
  }

  private emit(e: SceneEventBody, t = this.now): void {
    this.queue.push({ t, e });
  }

  // ------------------------------------------------------------------- story

  /** The scene moves by itself: the card lifts, a line has ended, a strip has timed out. */
  private advance(): void {
    if (this.state === 'options') {
      this.pick(null);
      return;
    }
    if (this.state === 'wait') {
      // Nothing moves until the hold is done.
      this.nextAt = Infinity;
      return;
    }
    if (this.state === 'ending') {
      this.state = 'done';
      this.done = true;
      this.nextAt = Infinity;
      this.emit({ type: 'end' });
      return;
    }
    this.state = 'play';
    const s = this.runner.next();
    if (s.kind === 'end') {
      this.state = 'ending';
      this.endFrom = this.now;
      this.nextAt = this.now + this.p.endHold;
      return;
    }
    if (s.kind === 'choices') {
      this.showOptions(s.choices);
      return;
    }
    this.playLine(s.line);
  }

  private playLine(l: InkLine): void {
    const who = l.speaker ?? 'you';
    let waitTarget: string | null = null;
    let extra = 0;
    for (const t of l.tags) {
      const v = t.value ?? '';
      switch (t.name) {
        case 'act':
          this.acts.push({ who, id: v, t: this.now });
          this.emit({ type: 'act', who, id: v });
          break;
        case 'tell':
          this.tells.push({ who, id: v.split('@')[0] as string, t: this.now });
          this.emit({ type: 'tell', who, id: v.split('@')[0] as string });
          break;
        case 'expr':
          this.faces[who] = v;
          this.emit({ type: 'expr', who, id: v });
          break;
        case 'sfx':
          this.emit({ type: 'sfx', id: v });
          break;
        case 'voice':
          this.emit({ type: 'voice', id: v });
          break;
        case 'set':
        case 'clear':
          this.flags[v] = t.name === 'set';
          this.emit({ type: 'flag', name: v, value: t.name === 'set' });
          break;
        case 'event':
          this.events.push(v);
          this.emit({ type: 'story_event', id: v });
          break;
        case 'crumb':
          if (!this.crumbs.includes(v)) this.crumbs.push(v);
          this.emit({ type: 'crumb', id: v });
          break;
        case 'pause':
          extra += Number(v) || 0;
          break;
        case 'wait': {
          const hold = /^hold:(.+)$/.exec(v)?.[1];
          const dwell = /^dwell:(.+)$/.exec(v)?.[1];
          if (hold) waitTarget = hold;
          else if (dwell) extra += Number(dwell) || 0;
          break;
        }
      }
    }
    // Speech: runs of words on the speech clock, pauses between them.
    const parts = splitBeats(fillNames(l.text, { name: this.name }));
    const words: TimedWord[] = [];
    let cursor = this.now;
    const spoken = parts.some((p) => 'words' in p);
    for (const part of parts) {
      if ('beat' in part) cursor += spoken ? this.p.beat : this.p.bareBeat;
      else {
        const run = timeLine(shownText(part.words, this.f ? 'f' : 'm'), cursor, 1, this.speech);
        words.push(...run);
        const last = run[run.length - 1];
        if (last) cursor = last.end + pauseAfter(last.text, this.speech);
      }
    }
    cursor += extra;
    const u: SceneUtterance = { id: ++this.uttSeq, speaker: who, text: words.map((w) => w.text).join(' '), words, start: this.now, end: cursor };
    this.utterances.push(u);
    this.emit({ type: 'line_start', utt: u.id });
    words.forEach((w, i) => this.emit({ type: 'word', utt: u.id, index: i }, w.start));
    this.emit({ type: 'line_end', utt: u.id }, cursor);
    if (waitTarget) {
      this.state = 'wait';
      this.wait = { target: waitTarget, since: cursor };
      this.emit({ type: 'wait', on: true, target: waitTarget }, cursor);
      this.nextAt = Infinity;
      return;
    }
    this.nextAt = cursor + (spoken ? this.p.lineGap : 0);
  }

  private showOptions(choices: InkChoice[]): void {
    const si = silenceIndex(choices);
    const spoken = choices.filter((_, i) => i !== si);
    const four = spoken.length >= 4;
    const first = spoken[0];
    const hold = spoken.length === 1 && !!first && tagValue(first.tags, 'act') !== null && tagValue(first.tags, 'stance') === null;
    const cells: SceneCell[] = spoken.slice(0, 4).map((c, i) => ({
      ink: c.index,
      key: CELL_KEYS[i] as string,
      text: shownText(fillNames(c.text, { name: this.name }), this.f ? 'f' : 'm'),
      stance: tagValue(c.tags, 'stance'),
      act: tagValue(c.tags, 'act'),
      silence: false,
    }));
    // Every strip but the four-cell one draws its silence as the last cell.
    if (!four && !hold && si >= 0) cells.push({ ink: (choices[si] as InkChoice).index, key: CELL_KEYS[3], text: '', stance: 'silence', act: null, silence: true });
    const timeout = four ? this.p.bagTimeout : this.p.stripTimeout;
    this.options = {
      cells,
      silenceInk: si >= 0 ? (choices[si] as InkChoice).index : (choices[choices.length - 1] as InkChoice).index,
      shownAt: this.now,
      until: this.now + timeout,
      timer: !four,
      hold,
      bag: four && (first?.path ?? '').startsWith(this.p.bag.path),
    };
    this.state = 'options';
    this.nextAt = this.options.until;
    this.emit({ type: 'options', on: true });
  }

  /** Take a cell, or (null) let the strip time out into silence. */
  private pick(cell: number | null): void {
    const o = this.options;
    if (!o) return;
    const c = cell === null ? null : (o.cells[cell] ?? null);
    if (cell !== null && !c) return;
    const silence = !c || c.silence;
    const stance = c ? c.stance : 'silence';
    this.options = null;
    this.hold = null;
    this.emit({ type: 'options', on: false });
    this.emit({ type: 'option_pick', cell, silence, stance });
    if (o.bag) {
      const bg = this.p.bag.background[stance ?? 'silence'] ?? this.p.bag.background['silence'];
      if (bg) {
        this.background = bg;
        this.emit({ type: 'background', id: bg });
      }
    }
    if (c?.act) {
      this.acts.push({ who: 'you', id: c.act, t: this.now });
      this.emit({ type: 'act', who: 'you', id: c.act });
    }
    this.runner.choose(c ? c.ink : o.silenceInk);
    this.state = 'play';
    this.nextAt = this.now + (silence ? 0 : this.replyDelay);
  }

  // ----------------------------------------------------------------- intents

  private apply(i: SceneIntent): void {
    switch (i.type) {
      case 'identity': {
        if (this.signed) return;
        this.name = [...i.name.replace(/\s+/g, ' ').trim()].slice(0, this.p.nameMax).join('');
        this.f = i.f;
        return;
      }
      case 'option': {
        const o = this.options;
        // A thing to do is held, not tapped.
        if (!o || o.hold) return;
        this.pick(i.index);
        return;
      }
      case 'hold_start': {
        if (this.hold) return;
        if (i.target === 'option') {
          if (!this.options?.hold) return;
        } else if (this.state !== 'wait' || this.wait?.target !== i.target) return;
        else if (!this.name) {
          this.emit({ type: 'refused', reason: 'no_name' });
          return;
        }
        this.hold = { target: i.target, from: this.now, until: this.now + this.p.holdSec };
        this.emit({ type: 'hold', on: true, target: i.target });
        return;
      }
      case 'hold_end': {
        if (!this.hold) return;
        this.emit({ type: 'hold', on: false, target: this.hold.target });
        this.hold = null;
        return;
      }
    }
  }

  private holdDone(): void {
    const h = this.hold;
    if (!h) return;
    this.hold = null;
    this.emit({ type: 'hold', on: false, target: h.target });
    if (h.target === 'option') {
      this.pick(0);
      return;
    }
    const w = this.wait;
    if (!w) return;
    this.wait = null;
    this.signed = true;
    this.signedAt = this.now;
    this.emit({ type: 'wait', on: false, target: w.target });
    this.emit({ type: 'signed', name: this.name, f: this.f });
    this.state = 'play';
    this.nextAt = this.now + this.p.lineGap;
  }

  // -------------------------------------------------------------- conditions

  private resolve(path: string): Value {
    if (path.startsWith('flag.')) return this.flags[path.slice(5)] === true;
    if (path === 'background') return this.background ?? 'none';
    if (path === 'player.f') return this.f;
    if (path === 'name') return this.name;
    if (path.startsWith('seen.')) return this.runner.visits(path.slice(5)) > 0;
    return false;
  }
}
