// Listening: speech plays word by word. A word is captured if Listen was held
// for at least LEAD seconds before the word's midpoint and is still held at it.
// Missed words render as same-width blanks.

export const WORD_SEC = 0.38;
export const COMMA_PAUSE = 0.15;
export const STOP_PAUSE = 0.35;
export const LEAD = 0.12;

export interface TimedWord {
  text: string;
  start: number;
  end: number;
  mid: number;
}

export interface SpeechParams {
  wordSec: number;
  commaPause: number;
  stopPause: number;
}
export const DEFAULT_SPEECH: SpeechParams = { wordSec: WORD_SEC, commaPause: COMMA_PAUSE, stopPause: STOP_PAUSE };

/** Lay out a line on the speech timeline starting at `t0` (sim seconds). */
export function timeLine(line: string, t0: number, speed = 1, p: SpeechParams = DEFAULT_SPEECH): TimedWord[] {
  const words = line.split(/\s+/).filter(Boolean);
  const out: TimedWord[] = [];
  let t = t0;
  for (const text of words) {
    const dur = p.wordSec / speed;
    out.push({ text, start: t, end: t + dur, mid: t + dur / 2 });
    t += dur;
    t += pauseAfter(text, p) / speed;
  }
  return out;
}

/** The pause a word's trailing punctuation adds. */
export function pauseAfter(word: string, p: SpeechParams = DEFAULT_SPEECH): number {
  if (/[,;:—]$/.test(word)) return p.commaPause;
  if (/[.!?…\]]["'”]?$/.test(word)) return p.stopPause;
  return 0;
}

/** When a line ends, trailing pause included (a line's length on the speech clock). */
export function lineEnd(words: readonly TimedWord[], p: SpeechParams = DEFAULT_SPEECH): number {
  const last = words[words.length - 1];
  return last ? last.end + pauseAfter(last.text, p) : 0;
}

/** A closed or open interval during which Listen was held on this channel. */
export interface Hold {
  from: number;
  to: number | null;
}

export function isCaptured(word: TimedWord, holds: readonly Hold[]): boolean {
  return holds.some(
    (h) => h.from <= word.mid - LEAD && (h.to === null || h.to >= word.mid),
  );
}

/** Render a line as the player keeps it: captured words, blanks for the rest. */
export function renderCaptured(words: readonly TimedWord[], holds: readonly Hold[]): string {
  return words
    .map((w) => (isCaptured(w, holds) ? w.text : blankFor(w.text)))
    .join(' ');
}

// The rag: while Listen is held the hands take the bar rag and wipe the rail.
// It is a pose and nothing more: it never delays a capture or a pour.

export interface RagParams {
  /** Seconds to take the rag up, and to put it down. */
  take: number;
  /** Seconds for one pass along the rail. */
  pass: number;
  /** Seconds the hand presses flat after a refused pour. */
  press: number;
}
export const DEFAULT_RAG: RagParams = { take: 0.12, pass: 1.2, press: 0.3 };

export interface Rag {
  /** Listen pressed. */
  from: number;
  /** Listen released (null while held). */
  to: number | null;
  /** The wipe runs from here, starting at `phase` (in passes there and back). */
  wipeFrom: number;
  phase: number;
  /** The last refused pour during this hold. */
  pressAt: number | null;
}

export interface RagPose {
  /** 0..1: the rag in hand (rises as it is taken up, falls as it is put down). */
  k: number;
  /** Where the hand is along its stretch of rail, -1..1. */
  x: number;
  /** The hand is stopped and pressed flat. */
  pressed: boolean;
}

export function ragPhase(rag: Rag, now: number, p: RagParams = DEFAULT_RAG): number {
  return rag.phase + Math.max(0, now - rag.wipeFrom) / (2 * p.pass);
}

/** The hands at `now`, or null when they hold no rag. */
export function ragPose(rag: Rag | null, now: number, p: RagParams = DEFAULT_RAG): RagPose | null {
  if (!rag || now < rag.from) return null;
  const up = p.take > 0 ? Math.min(1, (now - rag.from) / p.take) : 1;
  const down = rag.to === null ? 1 : p.take > 0 ? 1 - (now - rag.to) / p.take : 0;
  const k = Math.min(up, down);
  if (k <= 0) return null;
  const pressed = rag.to === null && rag.pressAt !== null && now < rag.pressAt + p.press;
  return { k, x: -Math.cos(2 * Math.PI * ragPhase(rag, now, p)), pressed };
}

/** Same-width blank that keeps trailing punctuation, so sentence shape survives. */
export function blankFor(word: string): string {
  const m = /^(.*?)([,.;:!?…"'”]*)$/.exec(word);
  const core = m?.[1] ?? word;
  const tail = m?.[2] ?? '';
  return '_'.repeat(Math.max(1, [...core].length)) + tail;
}
