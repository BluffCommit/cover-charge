// Ink conventions shared by the content build, the checker and the runtime. Pure, headless.
//
// Markup protection. The game's inline markup ([[kind:display|id]], {m:form|f:form},
// {name}, {sig}) is not ink: ink reads "|" as an alternative separator and { } as logic.
// Before ink compiles a source, the markup's own brackets, braces and pipes are swapped for
// private-use characters of the same width, so every line and column stays where it was;
// restoreMarkup() puts them back in compiled text and tags.
//
// Header tags. A knot opens with header tags (kind, once, accept_bump). Ink delivers them as
// tags of the knot's first line, merged with any tag-only lines that ran before a divert into
// it, so the runtime splits a delivered tag list with splitTags().

const SWAP: Record<string, string> = { '[': '\uE000', ']': '\uE001', '{': '\uE002', '}': '\uE003', '|': '\uE004' };
const UNSWAP: Record<string, string> = Object.fromEntries(Object.entries(SWAP).map(([k, v]) => [v, k]));
const PROTECT = /\[\[[^\]\n]*\]\]|\{m:[^{}|\n]*\|f:[^{}|\n]*\}|\{name\}|\{sig\}/g;

/** Swap markup delimiters for same-width placeholders. `count` is the number of spans. */
export function protectMarkup(source: string): { text: string; count: number } {
  let count = 0;
  const text = source.replace(PROTECT, (span) => {
    count++;
    return span.replace(/[[\]{}|]/g, (c) => SWAP[c] ?? c);
  });
  return { text, count };
}

/** Undo protectMarkup() in compiled text or tags. */
export function restoreMarkup(s: string): string {
  return s.replace(/[\uE000-\uE004]/g, (c) => UNSWAP[c] ?? c);
}

/** The condition function every story calls; the build declares it for each compiled chunk. */
export const TEST_FUNCTION_DECL = 'EXTERNAL test(condition)';

/** Tags that belong only in a knot header, never on a line or a choice. */
export const HEADER_TAG_NAMES = ['kind', 'once', 'accept_bump'] as const;

const tagName = (tag: string): string => (tag.split(':')[0] ?? '').trim();

export function isHeaderTag(tag: string): boolean {
  return (HEADER_TAG_NAMES as readonly string[]).includes(tagName(tag));
}

/** Split a tag list as ink delivers it into the knot's header tags and the line's own tags. */
export function splitTags(tags: readonly string[]): { header: string[]; line: string[] } {
  const header: string[] = [];
  const line: string[] = [];
  for (const t of tags) (isHeaderTag(t) ? header : line).push(t);
  return { header, line };
}
