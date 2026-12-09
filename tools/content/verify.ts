// content:verify: check the committed content-dist/ alone, with no content source at hand.
// Usage: npm run content:verify
// Schema parse, manifest hashes, references, compiled-data rules (word budgets, choice
// points, scene tags) and the validator version. The rules are in
// src/content-runtime/verify.ts; CI runs this as part of npm run verify.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { verifyContent } from '../../src/content-runtime/verify.ts';

const root = resolve('content-dist');
if (!existsSync(root)) {
  console.error('content:verify: content-dist/ not found');
  process.exit(1);
}
const files: Record<string, string> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files[relative(root, full).split(sep).join('/')] = readFileSync(full, 'utf8');
  }
};
walk(root);

const out = verifyContent(files, (text) => createHash('sha256').update(text, 'utf8').digest('hex'));
if (out.problems.length) {
  for (const p of out.problems) console.error(`content-dist/${p}`);
  console.error(`content:verify: ${out.problems.length} problem(s)`);
  process.exit(1);
}
const b = out.bundle;
const words = b ? Object.entries(b.words).map(([k, n]) => `${k} ${n}`) : [];
const scene = b?.prologue ? `, prologue ${out.chunks[b.prologue.chunk]?.words[b.prologue.knot]}` : '';
console.log(`content:verify: ok (${Object.keys(files).length} files; words: ${words.join(', ')}${scene}; bundle ${b?.hash})`);
