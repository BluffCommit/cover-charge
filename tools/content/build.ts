// Content build: read the two private content sources, check them, write content-dist/.
// Usage: npm run content:build      build and write content-dist/
//        npm run content:check:n1   the same with --check: validate only, write nothing
//
// Where the sources are (never written into this repository):
//   night        the night-one format            CC_CONTENT_SRC   default ../studio/content
//   season       the season format (ink, data)   CC_SEASON_SRC    default ../studio/writing/season/content
//   flags        the flag registry               CC_FLAGS         default <season>/../../continuity/flags_seed.yaml
//   expressions  the expressions registry        CC_EXPRESSIONS   default <season>/../../expressions.yaml
//   external     ids a partial tree borrows      CC_EXTERNAL      default <season>/../external.yaml
// A content.local.json beside package.json (untracked) may set the same keys:
//   { "night": "...", "season": "...", "flags": "...", "expressions": "...", "external": "..." }
// The environment wins over the file; the file wins over the defaults.
//
// Findings print as `source:path:line:col  CODE  message`. Any error stops the build and
// leaves the committed content-dist/ as it was. The compiled files are committed; CI checks
// them without the source (npm run content:verify).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BUILD_CODES, buildContent, formatBuildFinding } from './builder.ts';

const checkOnly = process.argv.includes('--check');
const local: Record<string, string> = existsSync('content.local.json') ? (JSON.parse(readFileSync('content.local.json', 'utf8')) as Record<string, string>) : {};
const pick = (env: string, key: string, fallback: string): string => resolve(process.env[env] ?? local[key] ?? fallback);
const shown = (p: string) => relative(process.cwd(), p).split(sep).join('/') || '.';

const night = pick('CC_CONTENT_SRC', 'night', join('..', 'studio', 'content'));
const season = pick('CC_SEASON_SRC', 'season', join('..', 'studio', 'writing', 'season', 'content'));
const flags = pick('CC_FLAGS', 'flags', join(season, '..', '..', 'continuity', 'flags_seed.yaml'));
const expressions = pick('CC_EXPRESSIONS', 'expressions', join(season, '..', '..', 'expressions.yaml'));
const external = pick('CC_EXTERNAL', 'external', join(season, '..', 'external.yaml'));
const outDir = resolve('content-dist');

for (const [what, dir] of [['night', night], ['season', season]] as const) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`content: ${what} source folder not found (${shown(dir)}). Set it in the environment or content.local.json.`);
    console.error('content: the committed content-dist/ is unchanged.');
    process.exit(1);
  }
}

function read(root: string, ext: RegExp): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (ext.test(name)) files[relative(root, full).split(sep).join('/')] = readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return files;
}
const extra = (full: string): { path: string; text: string } | undefined => {
  if (!existsSync(full)) return undefined;
  const rel = relative(season, full);
  return { path: (isAbsolute(rel) ? full : rel).split(sep).join('/'), text: readFileSync(full, 'utf8') };
};
const f = extra(flags);
const x = extra(expressions);
const e = extra(external);

const out = buildContent({
  night: read(night, /\.ya?ml$/),
  season: read(season, /\.(ya?ml|ink)$/),
  ...(f ? { flags: f } : {}),
  ...(x ? { expressions: x } : {}),
  ...(e ? { external: e } : {}),
  sha256: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
});

const errors = out.findings.filter((fd) => !fd.code.startsWith('W-'));
for (const fd of errors) console.error(formatBuildFinding(fd));
for (const line of out.summary) console.log(`content: ${line}`);
if (out.warnings) console.log(`content: ${out.warnings} warning(s) from the season check (npm run content:check lists them)`);
if (out.errors) {
  const codes = [...new Set(errors.map((fd) => fd.code))].filter((c): c is keyof typeof BUILD_CODES => c in BUILD_CODES);
  for (const c of codes) console.error(`  ${c}: ${BUILD_CODES[c]}`);
  console.error(`content: ${out.errors} error(s). content-dist/ is unchanged.`);
  process.exit(1);
}
if (checkOnly) {
  console.log(`content: ok (${Object.keys(out.files).length} files would be written)`);
  process.exit(0);
}
// Replace the folder's JSON so a chunk that no longer ships does not linger.
const old = existsSync(outDir) ? Object.keys(read(outDir, /\.json$/)) : [];
for (const p of old) if (!(p in out.files)) rmSync(join(outDir, p));
for (const [p, text] of Object.entries(out.files)) {
  mkdirSync(dirname(join(outDir, p)), { recursive: true });
  writeFileSync(join(outDir, p), text);
}
console.log(`content: wrote content-dist/ (${Object.keys(out.files).sort().join(', ')})`);
