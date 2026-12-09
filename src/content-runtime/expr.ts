// Content conditions, the run-time evaluator:
//   paths (flag.x, shift.front, background, player.f, served.c6, report.t.who, date, ...)
//   "strings"   numbers   dates (YYYY-MM-DD)   true false
//   == != >= <= > <   and   or   not   ( )
// Parsed once; evaluated against a resolver that answers each path. Headless.
// The build types every condition against the full path table (expr-full.ts); here a
// path only has to start with a known root.

export type Value = string | number | boolean;
export type Resolver = (path: string) => Value;

export type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'ref'; path: string }
  | { k: 'not'; e: Expr }
  | { k: 'and' | 'or'; a: Expr; b: Expr }
  | { k: 'cmp'; op: '==' | '!=' | '>=' | '<=' | '>' | '<'; a: Expr; b: Expr };

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string };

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
      if (end < 0) throw new Error(`unterminated string in "${src}"`);
      out.push({ t: 'str', v: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '>=', '<='].includes(two)) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('<>()'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    // A date compares as its text: YYYY-MM-DD sorts in calendar order.
    const date = /^\d{4}-\d{2}-\d{2}(?![\w.-])/.exec(src.slice(i));
    if (date) {
      out.push({ t: 'str', v: date[0] });
      i += date[0].length;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (word) {
      out.push({ t: 'id', v: word[0] });
      i += word[0].length;
      continue;
    }
    throw new Error(`unexpected "${c}" in "${src}"`);
  }
  return out;
}

/** First segments of the paths the runtime can answer today (the full table is in expr-full.ts). */
const ROOTS = new Set(['flag', 'shift', 'background', 'player', 'served', 'report', 'seen', 'date', 'phase', 'name']);

export function parseExpr(src: string): Expr {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const isWord = (w: string) => {
    const t = peek();
    return t?.t === 'id' && t.v === w;
  };
  const orE = (): Expr => {
    let a = andE();
    while (isWord('or')) {
      p++;
      a = { k: 'or', a, b: andE() };
    }
    return a;
  };
  const andE = (): Expr => {
    let a = notE();
    while (isWord('and')) {
      p++;
      a = { k: 'and', a, b: notE() };
    }
    return a;
  };
  const notE = (): Expr => {
    if (isWord('not')) {
      p++;
      return { k: 'not', e: notE() };
    }
    return cmp();
  };
  const cmp = (): Expr => {
    const a = prim();
    const t = peek();
    if (t?.t === 'op' && ['==', '!=', '>=', '<=', '>', '<'].includes(t.v)) {
      p++;
      return { k: 'cmp', op: t.v as '==', a, b: prim() };
    }
    return a;
  };
  const prim = (): Expr => {
    const t = toks[p++];
    if (!t) throw new Error(`unexpected end of "${src}"`);
    if (t.t === 'num' || t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'op' && t.v === '(') {
      const e = orE();
      const close = toks[p++];
      if (close?.t !== 'op' || close.v !== ')') throw new Error(`missing ) in "${src}"`);
      return e;
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' };
      if (!ROOTS.has(t.v.split('.')[0] as string)) throw new Error(`unknown name "${t.v}" in "${src}"`);
      return { k: 'ref', path: t.v };
    }
    throw new Error(`unexpected "${t.v}" in "${src}"`);
  };
  const e = orE();
  if (p !== toks.length) throw new Error(`trailing tokens in "${src}"`);
  return e;
}

export function evalExpr(e: Expr, r: Resolver): Value {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'ref':
      return r(e.path);
    case 'not':
      return !truthy(evalExpr(e.e, r));
    case 'and':
      return truthy(evalExpr(e.a, r)) && truthy(evalExpr(e.b, r));
    case 'or':
      return truthy(evalExpr(e.a, r)) || truthy(evalExpr(e.b, r));
    case 'cmp': {
      const a = evalExpr(e.a, r);
      const b = evalExpr(e.b, r);
      switch (e.op) {
        case '==':
          return a === b;
        case '!=':
          return a !== b;
        case '>=':
          return order(a, b) >= 0;
        case '<=':
          return order(a, b) <= 0;
        case '>':
          return order(a, b) > 0;
        case '<':
          return order(a, b) < 0;
      }
    }
  }
}

/** Order two values: strings (dates) by text, everything else as numbers. */
function order(a: Value, b: Value): number {
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return Number(a) - Number(b);
}

const cache = new Map<string, Expr>();
/** Evaluate a condition's source against a resolver (parsed once per distinct source). */
export function testExpr(src: string, r: Resolver): boolean {
  let e = cache.get(src);
  if (!e) {
    e = parseExpr(src);
    cache.set(src, e);
  }
  return truthy(evalExpr(e, r));
}

export function truthy(v: Value): boolean {
  return v !== false && v !== 0 && v !== '';
}
