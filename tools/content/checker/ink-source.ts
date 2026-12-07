// A line scanner for ink source. The ink compiler checks syntax; this reads the parts the
// content rules need, with exact line and column: knots and their header tags, spoken lines,
// choices grouped into choice points, tag-only lines, diverts and the conditions in test("…").
// It understands the ink the format uses (knots, stitches, choices, gathers, multi-line
// conditionals, logic lines), not every corner of the language.
import { closeBrace } from './markup.ts';

export interface InkTag {
  name: string;
  value: string | null;
  raw: string;
  /** Column of the "#". */
  col: number;
  /** Column of the value's first character (or of the name, when there is no value). */
  valueCol: number;
}

export interface InkKnot {
  name: string;
  file: string;
  line: number;
  col: number;
  isFunction: boolean;
  header: Array<InkTag & { line: number }>;
  stitches: string[];
}

export interface InkLine {
  file: string;
  line: number;
  knot: string | null;
  speaker: string | null;
  /** Column where the line starts (the speaker, or the text if there is none). */
  col: number;
  text: string;
  textCol: number;
  tags: InkTag[];
  /** Tags from tag-only lines just above, which ink attaches to this line. */
  pending: Array<InkTag & { line: number }>;
  bareBeat: boolean;
  problem: string | null;
}

export interface InkChoice {
  file: string;
  line: number;
  col: number;
  knot: string | null;
  depth: number;
  /** Choice point id, unique within the file. */
  point: number;
  /** What the option shows: start content plus the bracketed part. */
  display: string;
  displayCol: number;
  /** `afterBracket`: written after "]", where ink gives the tag to the line after the pick. */
  tags: Array<InkTag & { afterBracket: boolean }>;
}

export interface InkTagLine {
  file: string;
  line: number;
  knot: string | null;
  tags: InkTag[];
}

export interface InkCondition {
  file: string;
  line: number;
  /** Column of the condition's first character. */
  col: number;
  src: string;
}

export interface InkSpot {
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface InkDivert {
  file: string;
  line: number;
  col: number;
  target: string;
  from: string | null;
}

export interface InkFile {
  path: string;
  knots: InkKnot[];
  lines: InkLine[];
  choices: InkChoice[];
  tagLines: InkTagLine[];
  conditions: InkCondition[];
  badTests: InkSpot[];
  diverts: InkDivert[];
  vars: InkSpot[];
  authorLines: InkSpot[];
}

/** Replace comments with spaces, keeping every line and column. */
export function stripComments(text: string): string {
  let out = '';
  let i = 0;
  let quote = false;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === '\n') quote = false;
    if (c === '"') quote = !quote;
    if (!quote && text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (!quote && text.startsWith('//', i)) {
      let stop = text.indexOf('\n', i);
      if (stop < 0) stop = text.length;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Index of the first "#" that starts a tag: not escaped, not inside { } or [[ ]]. */
function tagStart(s: string, from: number, stopAtBracket = false): number {
  let i = from;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '{') {
      const close = closeBrace(s, i);
      i = close < 0 ? s.length : close + 1;
      continue;
    }
    if (s.startsWith('[[', i)) {
      const close = s.indexOf(']]', i + 2);
      i = close < 0 ? s.length : close + 2;
      continue;
    }
    if (stopAtBracket && c === ']') return -1;
    if (c === '#') return i;
    i++;
  }
  return -1;
}

/** Split "#a:b #c" (from index `from`, up to `to`) into tags. Columns are 1-based. */
function parseTags(s: string, from: number, to = s.length): InkTag[] {
  const out: InkTag[] = [];
  let i = from;
  while (i < to) {
    if (s[i] !== '#') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < to && s[j] !== '#') j++;
    const body = s.slice(i + 1, j);
    const t = body.trim();
    const colon = body.indexOf(':');
    let v = colon < 0 ? i + 1 : i + 2 + colon;
    while (v < j && /[ \t]/.test(s[v] ?? '')) v++;
    out.push({
      name: colon < 0 ? t : body.slice(0, colon).trim(),
      value: colon < 0 ? null : body.slice(colon + 1).trim(),
      raw: t,
      col: i + 1,
      valueCol: v + 1,
    });
    i = j;
  }
  return out;
}

const KNOT = /^(={2,})\s*(function\s+)?([A-Za-z_]\w*)\s*(\([^)]*\))?\s*=*\s*$/;
const STITCH = /^=\s*([A-Za-z_]\w*)\s*(\([^)]*\))?\s*$/;
const DIVERT = /->\s*([A-Za-z_][\w.]*)/g;

export function scanInk(path: string, source: string): InkFile {
  const f: InkFile = { path, knots: [], lines: [], choices: [], tagLines: [], conditions: [], badTests: [], diverts: [], vars: [], authorLines: [] };
  const rows = stripComments(source).split(/\r?\n/);
  let knot: InkKnot | null = null;
  let headerOpen = false;
  let blockDepth = 0;
  let pointSeq = 0;
  const points = new Map<number, number>();
  let pending: Array<InkTag & { line: number }> = [];

  const findTests = (s: string, from: number, to: number, line: number) => {
    const seg = s.slice(from, to);
    for (const m of seg.matchAll(/\btest\s*\(/g)) {
      const at = from + (m.index ?? 0);
      const q = /^test\s*\(\s*"([^"]*)"\s*\)/.exec(s.slice(at));
      if (!q) {
        f.badTests.push({ file: path, line, col: at + 1, message: 'test() takes one double-quoted condition: test("…")' });
        continue;
      }
      const inner = s.indexOf('"', at) + 1;
      f.conditions.push({ file: path, line, col: inner + 1, src: q[1] as string });
    }
  };
  const findDiverts = (s: string, from: number, to: number, line: number) => {
    for (const m of s.slice(from, to).matchAll(DIVERT)) {
      const target = m[1] as string;
      if (target === 'END' || target === 'DONE') continue;
      f.diverts.push({ file: path, line, col: from + (m.index ?? 0) + 1, target, from: knot?.name ?? null });
    }
  };
  const closePoints = (fromDepth: number) => {
    for (const d of [...points.keys()]) if (d >= fromDepth) points.delete(d);
  };

  // A spoken line from index `start` of row `s`: "speaker: text #tags [-> divert]".
  const content = (s: string, start: number, line: number) => {
    let end = s.length;
    const div = divertStart(s, start);
    if (div >= 0) {
      findDiverts(s, div, s.length, line);
      end = div;
    }
    const ts = tagStart(s, start);
    const tags = ts >= 0 && ts < end ? parseTags(s, ts, end) : [];
    let textEnd = ts >= 0 && ts < end ? ts : end;
    findTests(s, start, textEnd, line);
    let body = s.slice(start, textEnd);
    body = body.replace(/<>\s*$/, '');
    textEnd = start + body.trimEnd().length;
    const lead = body.length - body.trimStart().length;
    const text0 = start + lead;
    const raw = s.slice(text0, textEnd);
    const l: InkLine = {
      file: path,
      line,
      knot: knot?.name ?? null,
      speaker: null,
      col: text0 + 1,
      text: raw,
      textCol: text0 + 1,
      tags,
      pending,
      bareBeat: false,
      problem: null,
    };
    pending = [];
    if (raw === '' && tags.length === 0) return;
    if (raw === '[beat]') l.bareBeat = true;
    else {
      const sp = /^([A-Za-z_][\w]*):(\s+|$)/.exec(raw);
      if (!sp) l.problem = 'expected "speaker: text"';
      else {
        l.speaker = sp[1] as string;
        l.text = raw.slice(sp[0].length);
        l.textCol = text0 + sp[0].length + 1;
        if (!/^[a-z][a-z0-9_]*$/.test(l.speaker)) l.problem = `speaker "${l.speaker}" is not a lower_snake id`;
        else if (!l.text) l.problem = 'no text after the speaker';
      }
    }
    f.lines.push(l);
  };

  rows.forEach((s, idx) => {
    const line = idx + 1;
    const t = s.trim();
    if (!t) return;
    const lead = s.length - s.trimStart().length;
    const col = lead + 1;

    const km = KNOT.exec(t);
    if (km) {
      knot = { name: km[3] as string, file: path, line, col, isFunction: !!km[2], header: [], stitches: [] };
      f.knots.push(knot);
      headerOpen = !km[2];
      blockDepth = 0;
      points.clear();
      pending = [];
      return;
    }
    const sm = STITCH.exec(t);
    if (sm) {
      knot?.stitches.push(sm[1] as string);
      headerOpen = false;
      points.clear();
      pending = [];
      return;
    }
    if (/^(VAR|CONST|INCLUDE|EXTERNAL|LIST)\b/.test(t)) {
      if (t.startsWith('VAR')) f.vars.push({ file: path, line, col, message: 'VAR' });
      return;
    }
    if (/^TODO\b/.test(t)) {
      f.authorLines.push({ file: path, line, col, message: t });
      return;
    }
    if (t.startsWith('#')) {
      const tags = parseTags(s, lead);
      if (headerOpen && knot) {
        knot.header.push(...tags.map((tg) => ({ ...tg, line })));
      } else {
        f.tagLines.push({ file: path, line, knot: knot?.name ?? null, tags });
        pending.push(...tags.map((tg) => ({ ...tg, line })));
      }
      return;
    }
    headerOpen = false;
    if (t.startsWith('~')) {
      findTests(s, lead, s.length, line);
      findDiverts(s, lead, s.length, line);
      return;
    }
    if (t.startsWith('->') || t.startsWith('<-')) {
      // Tags waiting above a divert attach to the target's first line, outside this scan.
      pending = [];
      findDiverts(s.replace('<-', '->'), lead, s.length, line);
      return;
    }
    if (t.startsWith('{')) {
      const balance = braceBalance(t);
      if (balance > 0) {
        pending = [];
        blockDepth += balance;
        findTests(s, lead, s.length, line);
        return;
      }
    }
    if (t.startsWith('}')) {
      pending = [];
      blockDepth = Math.max(0, blockDepth + braceBalance(t));
      return;
    }
    if (blockDepth > 0 && t.startsWith('-') && !t.startsWith('->')) {
      // A branch of a multi-line conditional: "- condition:" or "- else:".
      pending = [];
      const colon = branchColon(s, lead + 1);
      if (colon < 0) {
        content(s, lead + 1, line);
        return;
      }
      findTests(s, lead + 1, colon, line);
      if (s.slice(colon + 1).trim()) {
        const rest = colon + 1;
        if (s.slice(rest).trim().startsWith('->')) findDiverts(s, rest, s.length, line);
        else content(s, rest, line);
      }
      return;
    }
    const cm = /^((?:[*+]\s*)+)/.exec(t);
    if (cm) {
      choice(s, lead, cm[1] as string, line);
      return;
    }
    const gm = /^((?:-(?!>)\s*)+)/.exec(t);
    if (gm) {
      const depth = (gm[1] as string).replace(/\s/g, '').length;
      closePoints(depth);
      pending = [];
      let rest = lead + (gm[1] as string).length;
      const label = /^\(\s*\w+\s*\)\s*/.exec(s.slice(rest));
      if (label) rest += label[0].length;
      if (s.slice(rest).trim().startsWith('->')) findDiverts(s, rest, s.length, line);
      else if (s.slice(rest).trim()) content(s, rest, line);
      return;
    }
    content(s, lead, line);
  });

  function choice(s: string, lead: number, bullets: string, line: number) {
    const depth = bullets.replace(/\s/g, '').length;
    for (const d of [...points.keys()]) if (d > depth) points.delete(d);
    let point = points.get(depth);
    if (point === undefined) {
      point = ++pointSeq;
      points.set(depth, point);
    }
    pending = [];
    let i = lead + bullets.length;
    const label = /^\(\s*\w+\s*\)\s*/.exec(s.slice(i));
    if (label) i += label[0].length;
    while (s[i] === '{') {
      const close = closeBrace(s, i);
      if (close < 0) break;
      findTests(s, i, close + 1, line);
      i = close + 1;
      while (s[i] === ' ' || s[i] === '\t') i++;
    }
    const tags: InkChoice['tags'] = [];
    let display = '';
    let displayCol = i + 1;
    // Start content: up to "[" or a tag.
    let j = i;
    while (j < s.length && s[j] !== '[' && s[j] !== '#' && !s.startsWith('->', j)) j++;
    display += s.slice(i, j);
    let afterStart = j;
    if (s[j] === '#') {
      // Tags in the start content run up to "[" or the end.
      let k = j;
      while (k < s.length && s[k] !== '[' && !s.startsWith('->', k)) k++;
      tags.push(...parseTags(s, j, k).map((tg) => ({ ...tg, afterBracket: false })));
      j = k;
      afterStart = k;
    }
    const bracketed = s[j] === '[';
    if (bracketed) {
      const close = s.indexOf(']', j + 1);
      const inner = close < 0 ? s.length : close;
      const ts = tagStart(s, j + 1, false);
      const textEnd = ts >= 0 && ts < inner ? ts : inner;
      if (!display.trim()) displayCol = j + 2;
      display += s.slice(j + 1, textEnd);
      if (ts >= 0 && ts < inner) tags.push(...parseTags(s, ts, inner).map((tg) => ({ ...tg, afterBracket: false })));
      afterStart = close < 0 ? s.length : close + 1;
    }
    // After the bracket: spoken content, tags, a divert.
    const div = divertStart(s, afterStart);
    const end = div >= 0 ? div : s.length;
    if (div >= 0) findDiverts(s, div, s.length, line);
    const ts = tagStart(s, afterStart);
    const textEnd = ts >= 0 && ts < end ? ts : end;
    if (ts >= 0 && ts < end) tags.push(...parseTags(s, ts, end).map((tg) => ({ ...tg, afterBracket: bracketed })));
    f.choices.push({ file: path, line, col: lead + 1, knot: knot?.name ?? null, depth, point, display: display.trim(), displayCol, tags });
    if (s.slice(afterStart, textEnd).trim()) content(s.slice(0, textEnd), afterStart, line);
  }

  return f;
}

function braceBalance(t: string): number {
  let b = 0;
  let quote = false;
  for (const c of t) {
    if (c === '"') quote = !quote;
    else if (!quote && c === '{') b++;
    else if (!quote && c === '}') b--;
  }
  return b;
}

/** The ":" ending a branch condition, outside quotes and parentheses. */
function branchColon(s: string, from: number): number {
  let quote = false;
  let paren = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '"') quote = !quote;
    else if (quote) continue;
    else if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (c === ':' && paren === 0) return i;
  }
  return -1;
}

/** Start of a trailing divert ("->") outside { } and [[ ]], or -1. */
function divertStart(s: string, from: number): number {
  let i = from;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '{') {
      const close = closeBrace(s, i);
      i = close < 0 ? s.length : close + 1;
      continue;
    }
    if (s.startsWith('[[', i)) {
      const close = s.indexOf(']]', i + 2);
      i = close < 0 ? s.length : close + 2;
      continue;
    }
    if (s.startsWith('->', i)) return i;
    i++;
  }
  return -1;
}
