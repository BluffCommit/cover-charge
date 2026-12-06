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

/** Lay out a line on the speech timeline starting at `t0` (sim seconds). */
export function timeLine(line: string, t0: number, speed = 1): TimedWord[] {
  const words = line.split(/\s+/).filter(Boolean);
  const out: TimedWord[] = [];
  let t = t0;
  for (const text of words) {
    const dur = WORD_SEC / speed;
    out.push({ text, start: t, end: t + dur, mid: t + dur / 2 });
    t += dur;
    if (/[,;:—]$/.test(text)) t += COMMA_PAUSE / speed;
    else if (/[.!?…]["'”]?$/.test(text)) t += STOP_PAUSE / speed;
  }
  return out;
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

/** Same-width blank that keeps trailing punctuation, so sentence shape survives. */
export function blankFor(word: string): string {
  const m = /^(.*?)([,.;:!?…"'”]*)$/.exec(word);
  const core = m?.[1] ?? word;
  const tail = m?.[2] ?? '';
  return '_'.repeat(Math.max(1, [...core].length)) + tail;
}
