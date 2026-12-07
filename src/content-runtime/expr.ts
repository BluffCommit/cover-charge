// Content conditions, the subset night one uses:
//   flag.x   shift.front   shift.unstarted   "strings"   numbers   true false
//   == != >= <= > <   and   or   not   ( )
// Parsed once at load; evaluated against a resolver. Headless.
// The full grammar (every path, dates, source positions, typing) is in expr-full.ts.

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
      if (!/^(flag|shift)\./.test(t.v)) throw new Error(`unknown name "${t.v}" in "${src}"`);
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
          return Number(a) >= Number(b);
        case '<=':
          return Number(a) <= Number(b);
        case '>':
          return Number(a) > Number(b);
        case '<':
          return Number(a) < Number(b);
      }
    }
  }
}

export function truthy(v: Value): boolean {
  return v !== false && v !== 0 && v !== '';
}
