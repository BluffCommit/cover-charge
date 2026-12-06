// Screenshot matrix for review: desktop, phone portrait, phone landscape (rotate
// card), post on/off. Writes to out/shots/ (ignored by git).
// Usage: node tools/shots/shots.ts [baseUrl]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/cover-charge/';
const out = 'out/shots';
mkdirSync(out, { recursive: true });

interface Shot {
  name: string;
  w: number;
  h: number;
  query: string;
  dpr: number;
  touch: boolean;
}

const shots: Shot[] = [
  { name: 'desktop-1080p', w: 1920, h: 950, query: '', dpr: 1, touch: false },
  { name: 'desktop-1080p-raw', w: 1920, h: 950, query: '?fx=0', dpr: 1, touch: false },
  { name: 'desktop-1080p-lite', w: 1920, h: 950, query: '?tier=lite', dpr: 1, touch: false },
  { name: 'desktop-1080p-presetB', w: 1920, h: 950, query: '?preset=b', dpr: 1, touch: false },
  { name: 'phone-390x664', w: 390, h: 664, query: '', dpr: 3, touch: true },
  { name: 'phone-390x844', w: 390, h: 844, query: '', dpr: 3, touch: true },
  { name: 'phone-landscape', w: 844, h: 390, query: '', dpr: 3, touch: true },
];

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
for (const s of shots) {
  const ctx = await browser.newContext({
    viewport: { width: s.w, height: s.h },
    deviceScaleFactor: s.dpr,
    hasTouch: s.touch,
    isMobile: s.touch,
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base + s.query);
  await page
    .waitForFunction(() => (window as unknown as { __cc?: { ready: boolean } }).__cc?.ready === true, null, {
      timeout: 20000,
    })
    .catch(() => errors.push('never ready'));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${s.name}.png` });
  const fitInfo = await page.evaluate(() => {
    const cc = (window as unknown as { __cc?: { fit: () => unknown } }).__cc;
    return cc ? cc.fit() : null;
  });
  console.log(s.name, JSON.stringify(fitInfo), errors.length ? errors : 'ok');
  if (errors.length) failed = true;
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
