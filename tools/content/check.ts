// Content check for the season format: ink under ink/ and the YAML tables under data/ and
// tuning.yaml, read from a private content tree. Validates only; writes nothing.
// Usage: npm run content:check -- --src <dir> [--flags <file>] [--expressions <file>]
//                            [--external <file>]
//   --src          the content root (default: CC_CONTENT_SRC, else ../studio/content)
//   --flags        a flag registry, a YAML list of { id, ... } rows (data/flags.yaml is read too)
//   --expressions  the expressions registry (faces, tells and acts per speaker); its checks warn
//   --external     for a partial tree: { resolves: { knots: [ids], anchors, threads, barks,
//                  echoes, crumbs, flags }, entered: [knot ids] }. Ids under resolves are
//                  defined outside the tree and listed in the notes; entered knots are
//                  played from outside it.
// Prints `path:line:col  CODE  message` per finding, paths relative to the content root,
// then counts, notes and the rules not checked yet. Exit 1 on any error.
// The night-one format (nights/, recipes.yaml, strings.yaml) has its own check:
//   npm run content:check:n1   (tools/content/build.ts --check)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { checkContent } from './checker/check.ts';
import { formatFinding } from './checker/findings.ts';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith('--')) {
    console.error(`content:check: ${name} needs a value`);
    process.exit(2);
  }
  return v;
};
for (const a of args) {
  if (a.startsWith('--') && !['--src', '--flags', '--expressions', '--external'].includes(a)) {
    console.error(`content:check: unknown option ${a}`);
    process.exit(2);
  }
}

const src = resolve(opt('--src') ?? process.env['CC_CONTENT_SRC'] ?? join('..', 'studio', 'content'));
const shown = (p: string) => relative(process.cwd(), p).split(sep).join('/') || '.';
if (!existsSync(src) || !statSync(src).isDirectory()) {
  console.error(`content:check: source folder not found (${shown(src)}). Pass --src <dir> or set CC_CONTENT_SRC.`);
  process.exit(2);
}

const files: Record<string, string> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(ya?ml|ink)$/.test(name)) files[relative(src, full).split(sep).join('/')] = readFileSync(full, 'utf8');
  }
};
walk(src);

const extra = (name: string): { path: string; text: string } | undefined => {
  const p = opt(name);
  if (p === undefined) return undefined;
  const full = resolve(p);
  if (!existsSync(full)) {
    console.error(`content:check: ${name} file not found (${shown(full)})`);
    process.exit(2);
  }
  // Printed relative to the content root, like every other path (as given, if on another drive).
  const rel = relative(src, full);
  return { path: (isAbsolute(rel) ? p : rel).split(sep).join('/'), text: readFileSync(full, 'utf8') };
};
const flags = extra('--flags');
const expressions = extra('--expressions');
const external = extra('--external');

const out = checkContent({ files, ...(flags ? { flags } : {}), ...(expressions ? { expressions } : {}), ...(external ? { external } : {}) });
for (const f of out.findings) console.log(formatFinding(f));
const s = out.stats;
console.log('');
console.log(
  `content:check: ${out.errors} error(s), ${out.warnings} warning(s) ` +
    `(${s.yaml} YAML, ${s.ink} ink in ${s.chunks} chunk(s); ${s.knots} knots, ${s.lines} lines, ${s.choices} options, ${s.conditions} conditions)`,
);
if (out.notes.length) console.log('notes:\n  ' + out.notes.join('\n  '));
console.log('not checked yet:\n  ' + out.deferred.join('\n  '));
process.exit(out.errors ? 1 : 0);
