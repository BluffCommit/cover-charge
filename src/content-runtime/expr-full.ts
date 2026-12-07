// Content conditions, the full grammar (expr.ts keeps night one's smaller evaluator):
//   expr := or ; or := and ('or' and)* ; and := not ('and' not)* ; not := 'not' not | cmp
//   cmp  := term (('==' | '!=' | '<' | '<=' | '>' | '>=') term)?
//   term := number | date | "string" | 'string' | true | false | path | '(' expr ')'
// A date is YYYY-MM-DD. Paths are the table PATHS below.
// parseCondition() builds a positioned AST and never evaluates anything. checkCondition()
// types the tree against PATHS and lists the ids it names, so the caller can resolve them
// against its own tables. Headless: no DOM, no Node.

/** Offsets into the condition's source string, end exclusive. */
export interface Span {
  start: number;
  end: number;
}

export type CmpOp = '==' | '!=' | '<' | '<=' | '>' | '>=';

export type Cond =
  | { k: 'num'; v: number; at: Span }
  | { k: 'str'; v: string; at: Span }
  | { k: 'date'; v: string; at: Span }
  | { k: 'bool'; v: boolean; at: Span }
  | { k: 'path'; path: string; at: Span }
  | { k: 'not'; e: Cond; at: Span }
  | { k: 'and' | 'or'; a: Cond; b: Cond; at: Span }
  | { k: 'cmp'; op: CmpOp; a: Cond; b: Cond; at: Span };

export type CondType = 'bool' | 'num' | 'str' | 'date' | 'any';

/** Id families a path can name. The caller decides which it can resolve. */
export type IdKind =
  | 'flag'
  | 'label'
  | 'npc'
  | 'recipe'
  | 'knot'
  | 'booking'
  | 'thread'
  | 'file'
  | 'ask'
  | 'assist'
  | 'night_type'
  | 'cue';

export interface CondIssue {
  kind: 'syntax' | 'path' | 'type' | 'value';
  message: string;
  at: Span;
}

export interface CondRef {
  kind: IdKind;
  id: string;
  at: Span;
}

type Seg = string | { id: IdKind; stitch?: true } | { oneOf: readonly string[] } | { int: true };

interface PathDef {
  segs: Seg[];
  type: CondType;
  /** The only string values the path takes. */
  values?: readonly string[];
  /** A date path that reads 0 until it is set. */
  orZero?: true;
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Every path a condition may read. Where the format does not give a type, the path is 'any'. */
export const PATHS: readonly PathDef[] = [
  { segs: ['flag', { id: 'flag' }], type: 'bool' },
  { segs: ['label', { id: 'label' }], type: 'bool' },
  { segs: ['rapport', { id: 'npc' }], type: 'num' },
  // The grade of the last drink served to this customer tonight ('none' before the first).
  { segs: ['served', { id: 'npc' }], type: 'str', values: ['perfect', 'good', 'sloppy', 'wrong', 'none'] },
  { segs: ['skill', { oneOf: ['hands', 'mouth', 'eyes'] }], type: 'num' },
  { segs: ['mastery', { id: 'recipe' }], type: 'any' },
  { segs: ['heat'], type: 'num' },
  { segs: ['pressure'], type: 'num' },
  { segs: ['standing'], type: 'num' },
  { segs: ['tier'], type: 'num' },
  { segs: ['name'], type: 'str' },
  { segs: ['stake', { oneOf: ['honest', 'house'] }], type: 'num' },
  { segs: ['week'], type: 'num' },
  { segs: ['day'], type: 'str', values: DAYS },
  { segs: ['date'], type: 'date' },
  { segs: ['phase'], type: 'str' },
  { segs: ['background'], type: 'str' },
  { segs: ['seen', { id: 'knot', stitch: true }], type: 'bool' },
  { segs: ['decision', { int: true }], type: 'any' },
  { segs: ['booking', { id: 'booking' }], type: 'any' },
  { segs: ['thread', { id: 'thread' }, 'hits'], type: 'num' },
  // Interventions on the thread that have played out on screen (a raid that has happened, not one that is pending).
  { segs: ['thread', { id: 'thread' }, 'landed'], type: 'num' },
  { segs: ['file', 'total'], type: 'num' },
  { segs: ['file', { id: 'file' }], type: 'num' },
  { segs: ['report', { id: 'thread' }, 'stamp'], type: 'str', values: ['raw', 'weak', 'sure'] },
  { segs: ['report', { id: 'thread' }, 'slots'], type: 'num' },
  { segs: ['report', { id: 'thread' }, 'true_slots'], type: 'num' },
  { segs: ['report', { id: 'thread' }, 'to'], type: 'str' },
  // The anchor value filed in the card's Who slot, or 'none' when the slot was left empty.
  { segs: ['report', { id: 'thread' }, 'who'], type: 'str' },
  { segs: ['report', { id: 'thread' }, 'acted'], type: 'date', orZero: true },
  { segs: ['report', { id: 'thread' }, 'hit'], type: 'bool' },
  { segs: ['report', { id: 'thread' }, 'week'], type: 'num' },
  { segs: ['route'], type: 'str', values: ['creek', 'lot'] },
  { segs: ['book', 'count'], type: 'num' },
  { segs: ['nye', 'heat_1240'], type: 'num' },
  { segs: ['mastery_share', { id: 'night_type' }], type: 'num' },
  { segs: ['ask', { id: 'ask' }, 'met'], type: 'bool' },
  { segs: ['normandy'], type: 'any' },
  { segs: ['assist', { id: 'assist' }], type: 'any' },
  { segs: ['player', 'f'], type: 'bool' },
  { segs: ['shift', 't'], type: 'num' },
  { segs: ['shift', 'front'], type: 'str', values: ['s1', 's2', 's3', 'well', 'none'] },
  { segs: ['shift', 'unstarted'], type: 'num' },
  { segs: ['shift', 'busy'], type: 'bool' },
  { segs: ['cue', { id: 'cue' }], type: 'bool' },
  { segs: ['night', 'slip'], type: 'str', values: ['fine', 'good', 'see_me'] },
];

const ID_SEG = /^[a-z][a-z0-9_]*$/;

interface PathMatch {
  def: PathDef;
  refs: CondRef[];
}

/** Match a dotted path against PATHS. Segment spans are computed from the path's own span. */
export function matchPath(path: string, at: Span): PathMatch | null {
  const segs = path.split('.');
  const offs: number[] = [];
  let o = at.start;
  for (const s of segs) {
    offs.push(o);
    o += s.length + 1;
  }
  for (const def of PATHS) {
    const refs: CondRef[] = [];
    let i = 0;
    let ok = true;
    for (const want of def.segs) {
      const got = segs[i];
      const start = offs[i] ?? at.start;
      if (got === undefined) {
        ok = false;
        break;
      }
      if (typeof want === 'string') {
        if (got !== want) ok = false;
        i++;
      } else if ('oneOf' in want) {
        if (!want.oneOf.includes(got)) ok = false;
        i++;
      } else if ('int' in want) {
        if (!/^\d+$/.test(got)) ok = false;
        i++;
      } else {
        if (!ID_SEG.test(got)) {
          ok = false;
          break;
        }
        let id = got;
        i++;
        const next = segs[i];
        if (want.stitch && next !== undefined && ID_SEG.test(next)) {
          id += '.' + next;
          i++;
        }
        refs.push({ kind: want.id, id, at: { start, end: start + id.length } });
      }
      if (!ok) break;
    }
    if (ok && i === segs.length) return { def, refs };
  }
  return null;
}

type Tok =
  | { t: 'num'; v: number; at: Span }
  | { t: 'date'; v: string; at: Span }
  | { t: 'str'; v: string; at: Span }
  | { t: 'word'; v: string; at: Span }
  | { t: 'op'; v: string; at: Span };

class CondSyntaxError extends Error {
  readonly at: Span;
  constructor(message: string, at: Span) {
    super(message);
    this.at = at;
  }
}

function validDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new CondSyntaxError(`unterminated string`, { start: i, end: src.length });
      out.push({ t: 'str', v: src.slice(i + 1, end), at: { start: i, end: end + 1 } });
      i = end + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<=' || two === '>=') {
      out.push({ t: 'op', v: two, at: { start: i, end: i + 2 } });
      i += 2;
      continue;
    }
    if ('<>()'.includes(c)) {
      out.push({ t: 'op', v: c, at: { start: i, end: i + 1 } });
      i++;
      continue;
    }
    const rest = src.slice(i);
    const date = /^\d{4}-\d{2}-\d{2}(?![\w.-])/.exec(rest);
    if (date) {
      const at = { start: i, end: i + date[0].length };
      if (!validDate(date[0])) throw new CondSyntaxError(`"${date[0]}" is not a calendar date`, at);
      out.push({ t: 'date', v: date[0], at });
      i += date[0].length;
      continue;
    }
    const num = /^-?\d+(\.\d+)?(?![\w.])/.exec(rest);
    if (num) {
      out.push({ t: 'num', v: Number(num[0]), at: { start: i, end: i + num[0].length } });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*/.exec(rest);
    if (word) {
      out.push({ t: 'word', v: word[0], at: { start: i, end: i + word[0].length } });
      i += word[0].length;
      continue;
    }
    if (c === '=') throw new CondSyntaxError(`"=" is not an operator; use "=="`, { start: i, end: i + 1 });
    throw new CondSyntaxError(`unexpected "${c}"`, { start: i, end: i + 1 });
  }
  return out;
}

export interface ParseResult {
  ast: Cond | null;
  issues: CondIssue[];
}

/** Parse a condition. Never throws: a syntax error comes back as one issue. */
export function parseCondition(src: string): ParseResult {
  try {
    return { ast: parse(src), issues: [] };
  } catch (x) {
    if (x instanceof CondSyntaxError) return { ast: null, issues: [{ kind: 'syntax', message: x.message, at: x.at }] };
    throw x;
  }
}

const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false']);
const CMP = new Set(['==', '!=', '<', '<=', '>', '>=']);

function parse(src: string): Cond {
  const toks = lex(src);
  let p = 0;
  const endSpan = { start: src.length, end: src.length };
  const peek = () => toks[p];
  const isWord = (w: string) => {
    const t = peek();
    return t?.t === 'word' && t.v === w;
  };
  const span = (a: Cond, b: Cond): Span => ({ start: a.at.start, end: b.at.end });
  const orE = (): Cond => {
    let a = andE();
    while (isWord('or')) {
      p++;
      const b = andE();
      a = { k: 'or', a, b, at: span(a, b) };
    }
    return a;
  };
  const andE = (): Cond => {
    let a = notE();
    while (isWord('and')) {
      p++;
      const b = notE();
      a = { k: 'and', a, b, at: span(a, b) };
    }
    return a;
  };
  const notE = (): Cond => {
    const t = peek();
    if (t?.t === 'word' && t.v === 'not') {
      p++;
      const e = notE();
      return { k: 'not', e, at: { start: t.at.start, end: e.at.end } };
    }
    return cmp();
  };
  const cmp = (): Cond => {
    const a = term();
    const t = peek();
    if (t?.t === 'op' && CMP.has(t.v)) {
      p++;
      const b = term();
      return { k: 'cmp', op: t.v as CmpOp, a, b, at: span(a, b) };
    }
    return a;
  };
  const term = (): Cond => {
    const t = toks[p++];
    if (!t) throw new CondSyntaxError(src.trim() ? 'unexpected end of condition' : 'empty condition', endSpan);
    if (t.t === 'num') return { k: 'num', v: t.v, at: t.at };
    if (t.t === 'str') return { k: 'str', v: t.v, at: t.at };
    if (t.t === 'date') return { k: 'date', v: t.v, at: t.at };
    if (t.t === 'op' && t.v === '(') {
      const e = orE();
      const close = toks[p++];
      if (close?.t !== 'op' || close.v !== ')') throw new CondSyntaxError('missing ")"', close?.at ?? endSpan);
      return { ...e, at: { start: t.at.start, end: close.at.end } };
    }
    if (t.t === 'word') {
      if (t.v === 'true' || t.v === 'false') return { k: 'bool', v: t.v === 'true', at: t.at };
      if (KEYWORDS.has(t.v)) throw new CondSyntaxError(`"${t.v}" where a value was expected`, t.at);
      return { k: 'path', path: t.v, at: t.at };
    }
    throw new CondSyntaxError(`unexpected "${t.v}"`, t.at);
  };
  const e = orE();
  const extra = toks[p];
  if (extra) throw new CondSyntaxError(`unexpected "${extra.v}" after a complete condition`, extra.at);
  return e;
}

export interface CheckResult {
  issues: CondIssue[];
  refs: CondRef[];
}

const TYPE_NAME: Record<CondType, string> = { bool: 'a condition', num: 'a number', str: 'a string', date: 'a date', any: 'a value' };

/** Type the tree: unknown paths, mismatched operands, string values outside a path's set. */
export function checkCondition(ast: Cond): CheckResult {
  const issues: CondIssue[] = [];
  const refs: CondRef[] = [];
  const info = new Map<Cond, PathDef>();

  const typeOf = (e: Cond): CondType => {
    switch (e.k) {
      case 'num':
      case 'str':
      case 'date':
      case 'bool':
        return e.k;
      case 'path': {
        const m = matchPath(e.path, e.at);
        if (!m) {
          issues.push({ kind: 'path', message: `unknown path "${e.path}"`, at: e.at });
          return 'any';
        }
        refs.push(...m.refs);
        info.set(e, m.def);
        return m.def.type;
      }
      case 'not':
        wantBool(e.e);
        return 'bool';
      case 'and':
      case 'or':
        wantBool(e.a);
        wantBool(e.b);
        return 'bool';
      case 'cmp': {
        const ta = typeOf(e.a);
        const tb = typeOf(e.b);
        compare(e, ta, tb);
        return 'bool';
      }
    }
  };
  const describe = (e: Cond) => (e.k === 'path' ? `"${e.path}"` : 'this term');
  const wantBool = (e: Cond) => {
    const t = typeOf(e);
    if (t !== 'bool' && t !== 'any') issues.push({ kind: 'type', message: `${describe(e)} is ${TYPE_NAME[t]}, not a condition`, at: e.at });
  };
  const zeroOk = (p: Cond, lit: Cond) => p.k === 'path' && info.get(p)?.orZero === true && lit.k === 'num' && lit.v === 0;
  const compare = (e: Extract<Cond, { k: 'cmp' }>, ta: CondType, tb: CondType) => {
    if (ta !== 'any' && tb !== 'any') {
      const ordered = e.op !== '==' && e.op !== '!=';
      const same = ta === tb || zeroOk(e.a, e.b) || zeroOk(e.b, e.a);
      if (!same) {
        issues.push({ kind: 'type', message: `compares ${TYPE_NAME[ta]} with ${TYPE_NAME[tb]}`, at: e.at });
        return;
      }
      if (ordered && ta !== 'num' && ta !== 'date' && !(zeroOk(e.a, e.b) || zeroOk(e.b, e.a))) {
        issues.push({ kind: 'type', message: `"${e.op}" needs numbers or dates, not ${TYPE_NAME[ta]}s`, at: e.at });
        return;
      }
    }
    for (const [p, lit] of [
      [e.a, e.b],
      [e.b, e.a],
    ] as const) {
      const values = p.k === 'path' ? info.get(p)?.values : undefined;
      if (values && lit.k === 'str' && !values.includes(lit.v)) {
        issues.push({ kind: 'value', message: `"${lit.v}" is not a value of ${(p as { path: string }).path} (${values.join(', ')})`, at: lit.at });
      }
    }
  };
  wantBool(ast);
  return { issues, refs };
}
