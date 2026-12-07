// The game's inline markup inside a line of text (ink lines, glosses, bark text):
//   [[kind:display|id]]   an anchor; the id may be left out when display names one value
//   [[!kind:display|id]]  the one false anchor of an embellished line
//   [[neg:display]]       a hedge
//   {m:form|f:form}       gendered forms
//   {name} {sig}          filled in at run time
//   [beat]                a pause
// Any other { } is ink logic and is left to the ink compiler.
import { ANCHOR_KINDS, ID_RE } from './schemas.ts';

export interface AnchorMark {
  kind: string;
  display: string;
  id: string | null;
  isFalse: boolean;
  /** Offset of "[[" in the text. */
  offset: number;
}

export interface HedgeMark {
  display: string;
  offset: number;
}

export interface MarkupIssue {
  message: string;
  offset: number;
}

export interface Markup {
  anchors: AnchorMark[];
  hedges: HedgeMark[];
  issues: MarkupIssue[];
  /** The text as shown, masculine forms, markup replaced by its display text, ink logic blanked. */
  shownM: string;
  /** As shownM, feminine forms. */
  shownF: string;
  /** Spans of ink logic: { } that is not game markup. */
  inkLogic: Array<{ offset: number; text: string }>;
  beats: number;
}

const GENDER = /^\{m:([^{}|\n]*)\|f:([^{}|\n]*)\}$/;
const VARS = new Set(['{name}', '{sig}']);

/** Index of the "}" closing the "{" at `open`, or -1. */
export function closeBrace(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '"') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseMarkup(text: string): Markup {
  const out: Markup = { anchors: [], hedges: [], issues: [], shownM: '', shownF: '', inkLogic: [], beats: 0 };
  const show = (m: string, f = m) => {
    out.shownM += m;
    out.shownF += f;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === '\\' && i + 1 < text.length) {
      show(text[i + 1] as string);
      i += 2;
      continue;
    }
    if (text.startsWith('[[', i)) {
      const end = text.indexOf(']]', i + 2);
      if (end < 0) {
        out.issues.push({ message: 'unclosed "[["', offset: i });
        show(text.slice(i + 2));
        break;
      }
      show(parseDouble(text.slice(i + 2, end), i, out));
      i = end + 2;
      continue;
    }
    if (c === '{') {
      const close = closeBrace(text, i);
      if (close < 0) {
        out.issues.push({ message: 'unclosed "{"', offset: i });
        break;
      }
      const span = text.slice(i, close + 1);
      const g = GENDER.exec(span);
      if (g) show(g[1] as string, g[2] as string);
      else if (VARS.has(span)) show(span.slice(1, -1));
      else if (/^\{\s*[mf]\s*:/.test(span)) {
        out.issues.push({ message: `gendered markup must be {m:form|f:form}, both forms: ${span}`, offset: i });
        show(' ');
      } else if (/^\{\s*[a-z_]+\s*\}$/.test(span)) {
        out.issues.push({ message: `unknown placeholder ${span} (only {name} and {sig})`, offset: i });
        show(' ');
      } else {
        out.inkLogic.push({ offset: i, text: span });
        show(' ');
      }
      i = close + 1;
      continue;
    }
    if (text.startsWith('[beat]', i)) {
      out.beats++;
      show(' ');
      i += 6;
      continue;
    }
    show(c);
    i++;
  }
  return out;
}

function parseDouble(inner: string, offset: number, out: Markup): string {
  const isFalse = inner.startsWith('!');
  const body = isFalse ? inner.slice(1) : inner;
  const colon = body.indexOf(':');
  if (colon < 0) {
    out.issues.push({ message: `"[[${inner}]]" needs kind:display`, offset });
    return body;
  }
  const kind = body.slice(0, colon).trim();
  const rest = body.slice(colon + 1);
  if (kind === 'neg') {
    if (isFalse) out.issues.push({ message: 'a hedge cannot be the false anchor', offset });
    if (rest.includes('|')) out.issues.push({ message: 'a hedge takes no id: [[neg:display]]', offset });
    const display = rest.split('|')[0] ?? '';
    if (!display.trim()) out.issues.push({ message: 'empty hedge', offset });
    out.hedges.push({ display, offset });
    return display;
  }
  const pipe = rest.indexOf('|');
  const display = pipe < 0 ? rest : rest.slice(0, pipe);
  const id = pipe < 0 ? null : rest.slice(pipe + 1).trim();
  if (!(ANCHOR_KINDS as readonly string[]).includes(kind)) {
    out.issues.push({ message: `unknown markup kind "${kind}" (${ANCHOR_KINDS.join(', ')}, neg)`, offset });
    return display;
  }
  if (!display.trim()) out.issues.push({ message: 'anchor with no display text', offset });
  if (id !== null && !ID_RE.test(id)) out.issues.push({ message: `anchor id "${id}" is not a lower_snake id`, offset });
  out.anchors.push({ kind, display, id, isFalse, offset });
  return display;
}

/** Words as shown, the longer of the two gendered forms. */
export function shownWords(m: Markup): number {
  const count = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(count(m.shownM), count(m.shownF));
}

// Markup protection for the ink compiler lives with the runtime ink conventions, so the
// checker and the content build share one implementation.
export { protectMarkup, restoreMarkup } from '../../../src/content-runtime/ink-format.ts';
