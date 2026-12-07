// Line text helpers shared by the content build and the sim.

/** Resolve {m:A|f:B} gender markup. */
export function resolveMarkup(text: string, gender: 'm' | 'f' = 'm'): string {
  return text.replace(/\{m:([^|}]*)\|f:([^}]*)\}/g, (_, m: string, f: string) => (gender === 'm' ? m : f));
}

export function countWords(text: string): number {
  return resolveMarkup(text).split(/\s+/).filter(Boolean).length;
}
