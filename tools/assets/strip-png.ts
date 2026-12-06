// Copies PNGs keeping only the chunks needed to render them (IHDR, PLTE, tRNS,
// IDAT, IEND, plus colour info), so no text, EXIF or tool metadata ships.
// Usage: node tools/assets/strip-png.ts <in.png> <out.png> [<in> <out> ...]
import { readFileSync, writeFileSync } from 'node:fs';

const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'gAMA', 'sRGB', 'cHRM']);
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function stripPng(buf: Buffer): Buffer {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG');
  const out: Buffer[] = [SIG];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const total = 12 + len;
    if (KEEP.has(type)) out.push(buf.subarray(off, off + total));
    off += total;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

const args = process.argv.slice(2);
for (let i = 0; i + 1 < args.length; i += 2) {
  const src = args[i] as string;
  const dst = args[i + 1] as string;
  const before = readFileSync(src);
  const after = stripPng(before);
  writeFileSync(dst, after);
  console.log(`${dst}: ${before.length} -> ${after.length} bytes`);
}
