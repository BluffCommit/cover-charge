// Public-repo hygiene check. Runs in CI and before every push.
// Fails if a tracked file looks like design material, leaks a machine path,
// carries an email that isn't a noreply address, holds a key, or is too large.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_MD = new Set(['README.md', 'CREDITS.md']);
const TEXT_EXT = /\.(ts|js|mjs|cjs|json|ya?ml|html|css|glsl|txt|md|ink|svg|webmanifest)$/i;

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .map((f) => f.trim())
  .filter(Boolean);

const problems: string[] = [];
const fail = (file: string, why: string) => problems.push(`${file}: ${why}`);

const absPath = /(?<![A-Za-z])[A-Za-z]:[\\/](?![\\/])|\/Users\/|\/home\//;
const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const keyLike = /(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

for (const file of files) {
  const base = file.split('/').pop() ?? file;
  if (/(^|\/)(docs|studio)(\/|$)/i.test(file)) fail(file, 'design or studio path');
  if (/\.md$/i.test(file) && !(ALLOWED_MD.has(file))) fail(file, 'markdown other than README/CREDITS');
  if (/^\.env/.test(base)) fail(file, 'env file');

  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    continue; // deleted in the working tree
  }
  if (size > MAX_BYTES) fail(file, `over 20 MB (${size} bytes)`);

  // This file and the test fixtures contain the patterns on purpose.
  if (file === 'tools/hygiene/check-public.ts' || file.startsWith('test/fixtures/hygiene/')) continue;

  if (TEXT_EXT.test(file)) {
    const text = readFileSync(file, 'utf8');
    if (absPath.test(text)) fail(file, 'absolute machine path');
    if (keyLike.test(text)) fail(file, 'key-shaped string');
    // Code explains itself; it does not cite private design documents by section.
    if (/\.(ts|js|mjs|cjs|html|css|glsl)$/i.test(file) && /§|\bstoryboard\b/i.test(text)) {
      fail(file, 'citation of a private design document (§ or "storyboard")');
    }
    // Font licences must keep their authors' contact lines verbatim.
    if (!file.startsWith('LICENSES/')) {
      for (const m of text.matchAll(email)) {
        const addr = m[0].toLowerCase();
        if (!addr.endsWith('noreply.github.com') && addr !== 'noreply@anthropic.com') {
          fail(file, `email address (${addr})`);
        }
      }
    }
  }

  if (/\.png$/i.test(file)) {
    const buf = readFileSync(file);
    for (const chunk of ['tEXt', 'iTXt', 'zTXt', 'eXIf']) {
      if (buf.includes(Buffer.from(chunk, 'latin1'))) fail(file, `PNG ${chunk} metadata chunk`);
    }
  }
}

if (problems.length) {
  console.error(`Hygiene check failed (${problems.length}):\n  ` + problems.join('\n  '));
  process.exit(1);
}
console.log(`Hygiene check passed (${files.length} files).`);
