// YAML with source positions: parse once, then answer "where is this path?" in line:col.
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Document, type Node } from 'yaml';

export type YamlPath = ReadonlyArray<string | number>;

export interface Pos {
  line: number;
  col: number;
}

export class YamlSource {
  readonly path: string;
  readonly text: string;
  readonly doc: Document;
  readonly data: unknown;
  readonly errors: Array<{ pos: Pos; message: string }> = [];
  private readonly lc = new LineCounter();

  constructor(path: string, text: string) {
    this.path = path;
    this.text = text;
    this.doc = parseDocument(text, { lineCounter: this.lc, prettyErrors: false, uniqueKeys: true });
    for (const e of this.doc.errors) this.errors.push({ pos: this.pos(e.pos[0]), message: e.message.split('\n')[0] ?? e.message });
    this.data = this.errors.length ? undefined : this.doc.toJS();
  }

  pos(offset: number): Pos {
    const p = this.lc.linePos(offset);
    return { line: p.line, col: p.col };
  }

  /** The deepest node on the path that exists. */
  node(path: YamlPath): Node | null {
    let cur: unknown = this.doc.contents;
    for (const seg of path) {
      let next: unknown = undefined;
      if (isMap(cur)) next = cur.get(seg, true);
      else if (isSeq(cur) && typeof seg === 'number') next = cur.get(seg, true);
      if (next === undefined || next === null) break;
      cur = next;
    }
    return (cur as Node | null) ?? null;
  }

  /** Position of the node at path (or of its nearest existing parent). */
  at(path: YamlPath): Pos {
    const n = this.node(path);
    return this.pos(n?.range?.[0] ?? 0);
  }

  /** Position of a key inside the map at path. */
  keyAt(path: YamlPath, key: string): Pos {
    const n = this.node(path);
    if (isMap(n)) {
      for (const pair of n.items) {
        const k = pair.key;
        if (isScalar(k) && k.value === key && k.range) return this.pos(k.range[0]);
      }
    }
    return this.at(path);
  }

  /**
   * Position of character `index` of the string value at path, mapped through quoting and
   * escapes so a column points inside the string. Falls back to the scalar's start.
   */
  charAt(path: YamlPath, index: number): Pos {
    const n = this.node(path);
    if (!isScalar(n) || !n.range) return this.at(path);
    const start = n.range[0];
    const src = this.text.slice(start, n.range[1]);
    const off = decodedOffset(src, n.type, index);
    return this.pos(off === null ? start : start + off);
  }
}

/** Offset in the scalar's source of decoded character `index`, or null if it can't be mapped. */
function decodedOffset(src: string, type: string | undefined, index: number): number | null {
  if (type === 'PLAIN') return src.includes('\n') ? null : Math.min(index, src.length);
  if (type !== 'QUOTE_DOUBLE' && type !== 'QUOTE_SINGLE') return null;
  let i = 1;
  let n = 0;
  while (i < src.length) {
    if (n === index) return i;
    const c = src[i];
    if (c === '\n') return null;
    if (type === 'QUOTE_SINGLE') {
      if (c === "'") {
        if (src[i + 1] === "'") i += 2;
        else return n === index ? i : null;
      } else i++;
    } else {
      if (c === '"') return n === index ? i : null;
      if (c === '\\') {
        const e = src[i + 1];
        i += e === 'x' ? 4 : e === 'u' ? 6 : e === 'U' ? 10 : 2;
      } else i++;
    }
    n++;
  }
  return n === index ? i : null;
}
