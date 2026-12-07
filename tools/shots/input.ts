// Real-device input check: a keyboard, a mouse and a touchscreen each pour
// and serve night one's first drink (Cuba Libre: rum 5 counts, cola to fill)
// through the browser's own events, not the sim's API. It fails if any input
// stays queued (stamped ahead of the sim), if no drink is served, or on any
// console error.
//
// The holds follow the sim clock the player sees (the pour meter) rather than
// fixed wall times, because software-rendered browsers run the night slower
// than real time. Touch runs at 1x density for the same reason.
// Usage: node tools/shots/input.ts [baseUrl]   (serve the build first: npm run serve)
import { chromium, devices, type BrowserContext, type Page } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/cover-charge/';
const RUM_SEC = 1.5; // 5 counts at 0.30 s
const FILL_SEC = 3.6; // 12 counts

interface CcState {
  t: number;
  served: number;
  score: number;
}
interface Cc {
  ready: boolean;
  fit(): { W: number; H: number; scale: number; x: number; y: number };
  state(): CcState | null;
  queued(): string[];
  events(): string[];
}

async function simNow(p: Page): Promise<number> {
  return p.evaluate(() => (window as unknown as { __cc: Cc }).__cc.state()?.t ?? 0);
}

/** Hold until the sim has advanced `sec`, so the hold matches what the meter showed. */
async function holdFor(p: Page, sec: number, down: () => Promise<void>, up: () => Promise<void>): Promise<string[]> {
  await down();
  // An intent may wait up to a frame for the sim to reach its stamp; one stamped
  // well ahead of the sim (the night-starts-below-zero bug was 2 s) never lands on time.
  const queued = await p.evaluate(() => {
    const c = (window as unknown as { __cc: Cc }).__cc;
    const now = c.state()?.t ?? 0;
    return c.queued().filter((q) => Number(q.split('@')[1]) > now + 0.25);
  });
  const t0 = await simNow(p);
  while ((await simNow(p)) - t0 < sec - 0.02) await p.waitForTimeout(10);
  await up();
  return queued;
}

type Kind = 'keyboard' | 'mouse' | 'touch';

async function run(kind: Kind, ctx: BrowserContext): Promise<string | null> {
  const p = await ctx.newPage();
  const errs: string[] = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await p.goto(base + '?fresh=1');
  await p.waitForFunction(() => (window as unknown as { __cc?: Cc }).__cc?.ready === true);
  const f = await p.evaluate(() => (window as unknown as { __cc: Cc }).__cc.fit());
  const cdp = kind === 'touch' ? await ctx.newCDPSession(p) : null;
  const at = (nx: number, ny: number): [number, number] => [f.x + nx * f.scale, f.y + ny * f.scale];
  const phone = f.W === 360;
  const slot = (i: number): [number, number] => {
    if (!phone) return at(86 + 50 * (i - 1) + 25, 298 + 31);
    const e = Math.max(0, f.H - 640);
    const top = Math.round(436 + 0.1 * e);
    const h = Math.round(68 + 0.2 * e);
    return at(45 * (i - 1) + 22, top + h / 2);
  };
  const press = async ([x, y]: [number, number]) => {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    else {
      await p.mouse.move(x, y);
      await p.mouse.down();
    }
  };
  const release = async () => {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await p.mouse.up();
  };
  const pour = (n: number, sec: number) =>
    kind === 'keyboard'
      ? holdFor(p, sec, () => p.keyboard.down(`Digit${n}`), () => p.keyboard.up(`Digit${n}`))
      : holdFor(p, sec, () => press(slot(n)), release);

  // Start gate, then wait for Wili to set the first glass.
  if (kind === 'keyboard') await p.keyboard.press('Enter');
  else {
    await press(at(f.W / 2, f.H / 2));
    await release();
  }
  await p.waitForFunction(() => ((window as unknown as { __cc: Cc }).__cc.state()?.t ?? 0) > 13.6, null, { timeout: 60_000 });
  const q1 = await pour(1, RUM_SEC);
  await p.waitForTimeout(250);
  const q2 = await pour(6, FILL_SEC);
  const t1 = await simNow(p);
  await p.waitForFunction((until) => ((window as unknown as { __cc: Cc }).__cc.state()?.t ?? 0) > until, t1 + 1.2, { timeout: 30_000 });
  const s = await p.evaluate(() => {
    const c = (window as unknown as { __cc: Cc }).__cc;
    return { state: c.state(), events: c.events().filter((e) => e.startsWith('pour_end') || e === 'serve') };
  });
  await p.close();
  const line = `${kind.padEnd(8)} served ${s.state?.served ?? 0} score ${s.state?.score ?? 0}  ${s.events.join(' ')}`;
  console.log(line);
  if (q1.length || q2.length) return `${kind}: input was stamped ahead of the sim (${[...q1, ...q2].join(', ')})`;
  if (!s.state || s.state.served < 1) return `${kind}: no drink served`;
  if (s.events.some((e) => e.startsWith('pour_end:miss'))) return `${kind}: a pour graded miss`;
  if (errs.length) return `${kind}: console errors: ${errs.join(' | ')}`;
  return null;
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const failures: string[] = [];
for (const kind of ['keyboard', 'mouse', 'touch'] as const) {
  const ctx =
    kind === 'touch'
      ? await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
      : await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const fail = await run(kind, ctx);
  if (fail) failures.push(fail);
  await ctx.close();
}
await browser.close();
if (failures.length) {
  console.error('\nINPUT CHECK FAILED\n' + failures.map((f) => '  ' + f).join('\n'));
  process.exit(1);
}
console.log('\ninput check: ok');
