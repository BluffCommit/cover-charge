// Content build for the night-one format (nights/, recipes.yaml, strings.yaml, tuning.yaml):
// read the private content source, validate, write content-dist/.
// Usage: npm run content:build      (source from CC_CONTENT_SRC, default ../studio/content)
//        npm run content:check:n1   (the same with --check: validate only, write nothing)
// The compiled bundle is committed; CI validates it without the source.
// The season format (ink/ and data/) is checked by tools/content/check.ts: npm run content:check.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { compile } from '../../src/content-runtime/compile.ts';

const src = resolve(process.env['CC_CONTENT_SRC'] ?? join('..', 'studio', 'content'));
const outDir = resolve('content-dist');
const checkOnly = process.argv.includes('--check');

if (!existsSync(src)) {
  console.error(`content: source folder not found (${relative(process.cwd(), src) || src}). Set CC_CONTENT_SRC.`);
  console.error('content: the committed content-dist/ is unchanged.');
  process.exit(1);
}

const files: Record<string, string> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.ya?ml$/.test(name)) files[relative(src, full).split(sep).join('/')] = readFileSync(full, 'utf8');
  }
};
walk(src);

const { bundle, errors } = compile(files);
if (!bundle) {
  console.error(`content: ${errors.length} error(s)\n  ` + errors.join('\n  '));
  process.exit(1);
}
const words = Object.entries(bundle.words)
  .map(([k, n]) => `${k} ${n} words`)
  .join(', ');
if (checkOnly) {
  console.log(`content: ok (${Object.keys(files).length} files; ${words}; hash ${bundle.hash})`);
  process.exit(0);
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'bundle.json'), JSON.stringify(bundle, null, 1) + '\n');
console.log(`content: wrote content-dist/bundle.json (${Object.keys(files).length} files; ${words}; hash ${bundle.hash})`);
