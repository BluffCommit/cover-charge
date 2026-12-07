// Compile ink with inkjs (pinned in package.json), one story per chunk, and map the
// compiler's messages to findings. Node-side only: the game page never loads inkjs.
//
// A chunk is one top-level folder under ink/ (ink/act1/…), or one .ink file directly
// under ink/. Diverts must stay inside their chunk.
// Before compiling, the game's inline markup is protected (see protectMarkup) and the
// condition function every story calls, test("…"), is declared EXTERNAL.
import { Compiler, CompilerOptions, type Story } from 'inkjs/full';
import type { Finding } from './findings.ts';
import { protectMarkup, TEST_FUNCTION_DECL } from '../../../src/content-runtime/ink-format.ts';

export { TEST_FUNCTION_DECL };

/** Group ink files (paths relative to the content root) into chunks. */
export function inkChunks(paths: string[]): Map<string, string[]> {
  const chunks = new Map<string, string[]>();
  for (const p of [...paths].sort()) {
    const parts = p.split('/');
    const name = parts.length > 2 ? `ink/${parts[1]}` : p;
    const list = chunks.get(name) ?? [];
    list.push(p);
    chunks.set(name, list);
  }
  return chunks;
}

export interface ChunkResult {
  story: Story | null;
  findings: Finding[];
  /** How many markup spans were protected before compiling. */
  protectedSpans: number;
}

/** Compile the given files (relative path -> source) as one story. */
export function compileChunk(files: Record<string, string>): ChunkResult {
  const prepared: Record<string, string> = {};
  let protectedSpans = 0;
  for (const [p, src] of Object.entries(files)) {
    const r = protectMarkup(src);
    prepared[p] = r.text;
    protectedSpans += r.count;
  }
  const root = [TEST_FUNCTION_DECL, ...Object.keys(prepared).map((p) => `INCLUDE ${p}`)].join('\n') + '\n';
  const messages: Array<{ text: string; warning: boolean }> = [];
  const fileHandler = {
    ResolveInkFilename: (name: string) => name,
    LoadInkFileContents: (name: string) => prepared[name] ?? '',
  };
  const options = new CompilerOptions(
    null,
    [],
    false,
    (message: string, type: number) => {
      // ErrorType: 0 author note (TODO lines; the scanner reports those), 1 warning, 2 error.
      if (type !== 0) messages.push({ text: message, warning: type === 1 });
    },
    fileHandler,
  );
  let story: Story | null = null;
  try {
    story = new Compiler(root, options).Compile();
  } catch {
    story = null;
  }
  const findings = messages.map((m) => toFinding(m.text, m.warning, files)).filter((f): f is Finding => f !== null);
  if (!story && !findings.some((f) => f.code === 'E-INK')) {
    const first = Object.keys(files)[0] ?? 'ink';
    findings.push({ path: first, line: 1, col: 1, code: 'E-INK', message: 'the chunk did not compile (no message from inkjs)' });
  }
  return { story: findings.some((f) => f.code === 'E-INK') ? null : story, findings, protectedSpans };
}

const MESSAGE = /^(ERROR|WARNING):\s*(?:'([^']*)'\s*)?line (\d+):\s*(.*)$/s;

function toFinding(text: string, warning: boolean, files: Record<string, string>): Finding | null {
  const m = MESSAGE.exec(text);
  const message = (m?.[4] ?? text).replace(/[-]/g, (c) => '[]{}|'[c.charCodeAt(0) - 0xe000] ?? c);
  // Duplicate knot names are reported by the checker itself, across chunks.
  if (/^Knot '[^']*': name has already been used/.test(message)) return null;
  const path = m?.[2] ?? Object.keys(files)[0] ?? 'ink';
  const line = Number(m?.[3] ?? 1);
  let col = 1;
  const src = files[path]?.split(/\r?\n/)[line - 1];
  const quoted = /'([^']+)'/.exec(message)?.[1];
  if (src !== undefined && quoted) {
    const at = src.indexOf(quoted.trim());
    if (at >= 0) col = at + 1;
  }
  if (src !== undefined && col === 1) col = src.length - src.trimStart().length + 1;
  return { path, line, col, code: warning ? 'W-INK' : 'E-INK', message };
}
