// Screenshot matrix for review: desktop, phone portrait at two heights, phone
// landscape (rotate card), post on/off, and night-one states reached with the
// ?debug=<seconds>&bot=<plan> jump (a scripted player, then the frame freezes).
// Writes to out/shots/ (ignored by git). Fails on any console error.
// Usage: node tools/shots/shots.ts [baseUrl]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/cover-charge/';
const out = 'out/shots';
mkdirSync(out, { recursive: true });

interface Device {
  name: string;
  w: number;
  h: number;
  dpr: number;
  touch: boolean;
}

const DESKTOP: Device = { name: 'desktop-1080p', w: 1920, h: 950, dpr: 1, touch: false };
const PHONE_S: Device = { name: 'phone-390x664', w: 390, h: 664, dpr: 3, touch: true };
const PHONE_L: Device = { name: 'phone-390x844', w: 390, h: 844, dpr: 3, touch: true };
const LANDSCAPE: Device = { name: 'phone-landscape', w: 844, h: 390, dpr: 3, touch: true };

interface Shot {
  device: Device;
  state: string;
  query: string;
  /** Click to pass the start gate and wait this long (ms). */
  play?: number;
}

const states: Array<[string, string]> = [
  ['c1-pour', '?debug=14.6'],
  ['hook-garble', '?debug=62.5'],
  ['exchange-listen', '?debug=74.2&bot=listen'],
  ['daiquiri-shake', '?debug=146.4'],
  ['options', '?debug=154.0'],
  ['close-register', '?debug=309.5'],
  ['close-napkin', '?debug=314.8&bot=listen'],
  ['close-candidates', '?debug=315.5&bot=listen'],
  ['close-slip', '?debug=318.0'],
];

const shots: Shot[] = [
  { device: DESKTOP, state: 'gate', query: '' },
  { device: DESKTOP, state: 'open-live', query: '?fresh=1', play: 2600 },
  { device: DESKTOP, state: 'raw', query: '?fx=0&debug=14.6' },
  { device: DESKTOP, state: 'lite', query: '?tier=lite&debug=14.6' },
  { device: PHONE_S, state: 'gate', query: '' },
  { device: PHONE_S, state: 'open-live', query: '?fresh=1', play: 2600 },
  { device: LANDSCAPE, state: 'rotate', query: '' },
  ...[DESKTOP, PHONE_S, PHONE_L].flatMap((device) => states.map(([state, query]) => ({ device, state, query }))),
];

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
for (const s of shots) {
  const d = s.device;
  const ctx = await browser.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, hasTouch: d.touch, isMobile: d.touch });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base + s.query);
  await page
    .waitForFunction(() => (window as unknown as { __cc?: { ready: boolean } }).__cc?.ready === true, null, { timeout: 30000 })
    .catch(() => errors.push('never ready'));
  if (s.play) {
    if (d.touch) await page.touchscreen.tap(d.w / 2, d.h / 2);
    else await page.mouse.click(d.w / 2, d.h / 2);
    await page.waitForTimeout(s.play);
  } else await page.waitForTimeout(900);
  const name = `${d.name}-${s.state}`;
  await page.screenshot({ path: `${out}/${name}.png` });
  const info = await page.evaluate(() => {
    const cc = (window as unknown as { __cc?: { fit: () => { mode: string; W: number; H: number }; state: () => unknown } }).__cc;
    return cc ? { fit: cc.fit(), state: cc.state() } : null;
  });
  console.log(name.padEnd(36), JSON.stringify(info), errors.length ? errors : 'ok');
  if (errors.length) failed = true;
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
