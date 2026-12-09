// Line text helpers shared by the content build and the sim.

/** Resolve {m:A|f:B} gender markup. */
export function resolveMarkup(text: string, gender: 'm' | 'f' = 'm'): string {
  return text.replace(/\{m:([^|}]*)\|f:([^}]*)\}/g, (_, m: string, f: string) => (gender === 'm' ? m : f));
}

export function countWords(text: string): number {
  return resolveMarkup(text).split(/\s+/).filter(Boolean).length;
}

/** A line as it is shown: pauses dropped, anchors and hedges as their display text, gender resolved. */
export function shownText(text: string, gender: 'm' | 'f' = 'm'): string {
  return resolveMarkup(text, gender)
    .replace(/\[beat\]/g, ' ')
    .replace(/\[\[!?[a-z_]+:([^\]|]*)(?:\|[^\]]*)?\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** On-screen words of a line: the longer gendered form; a token counts if it holds a letter or digit. */
export function shownWords(text: string): number {
  const count = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(count(shownText(text, 'm')), count(shownText(text, 'f')));
}

/**
 * Split a line into runs of speech and pauses: "[beat]" inside a line is a pause, and a line
 * that is only "[beat]" has no words at all.
 */
export function splitBeats(text: string): Array<{ words: string } | { beat: true }> {
  const out: Array<{ words: string } | { beat: true }> = [];
  for (const part of text.split(/(\[beat\])/)) {
    if (part === '[beat]') out.push({ beat: true });
    else if (part.trim()) out.push({ words: part.trim() });
  }
  return out;
}

/** Fill {name} and {sig} at run time. */
export function fillNames(text: string, v: { name?: string; sig?: string }): string {
  return text.replace(/\{name\}/g, v.name ?? '').replace(/\{sig\}/g, v.sig ?? '');
}
