// Screenshot matrix for review: desktop, phone portrait at two heights, phone
// landscape (rotate card), post on/off, prologue states reached with the
// ?scene=<seconds> jump and night-one states reached with ?debug=<seconds>&bot=<plan>
// (scripted players, then the frame freezes), and ?run=1: the prologue and the whole
// night played by the scripted players from the compiled bundle, which must end on
// the night's card on every layout.
// Writes to out/shots/ (ignored by git). Fails on any console error.
// Usage: node tools/shots/shots.ts [baseUrl]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/cover-charge/';
/** An optional second argument keeps only the frames whose name contains it (a comma list). */
const only = (process.argv[3] ?? '').split(',').filter(Boolean);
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
  /** The scripted run must have finished the night as this bartender. */
  expectRun?: { background: string };
  /** What the frozen frame must show of the listening rules. */
  expectListen?: { rag?: boolean; settled?: string[]; quiet?: string | null; chalk?: string[]; noChalk?: string[]; talking?: string[] };
  /** Click to pass the start gate and wait this long (ms). */
  play?: number;
}

/** The listening rules each frozen frame must show. */
const LISTEN: Record<string, NonNullable<Shot['expectListen']>> = {
  // The hook is going by unheard: the mark is under the valets, nobody has settled, the hands are free.
  'hook-garble': { rag: false, settled: [], chalk: ['neighbour'], talking: ['s3'] },
  // Listen held on the exchange: the rag is out.
  'exchange-listen': { rag: true, settled: [], quiet: null },
  // The valets have settled: faces to their glasses, and no mark invites a hold.
  'valets-settled': { rag: false, settled: ['s3'], noChalk: ['neighbour'], talking: [] },
  // A hold on the settled valets: the rag is out and the nearer face answers.
  'quiet-hold': { rag: true, settled: ['s3'], quiet: 's3', noChalk: ['neighbour'] },
  // Bar talk going by unheard at S1: the mark has moved under the speaker.
  'talk-garble': { rag: false, settled: [], chalk: ['neighbour'], talking: ['s1'] },
  // The same line held: the rag is out, and the mark was learned on the valets.
  'talk-listen': { rag: true, settled: [], noChalk: ['neighbour'], talking: ['s1'] },
  // The speaker has gone back to his glass: S1 settled, the mark hidden.
  'talk-settled': { rag: false, settled: ['s1'], noChalk: ['neighbour'], talking: [] },
  // Bar talk late in the night, at S3 (C10), with the learned player: the indicator alone shows it.
  'talk-late': { settled: ['s2'], noChalk: ['neighbour'], talking: ['s3'] },
};

const states: Array<[string, string]> = [
  ['prologue-card', '?scene=-1.6'],
  ['prologue-photo-hold', '?scene=5.5'],
  ['prologue-bag-strip', '?scene=8.0'],
  ['prologue-answer', '?scene=10.6'],
  ['prologue-notebook', '?scene=14.6'],
  ['prologue-strip', '?scene=23.5'],
  ['prologue-letter', '?scene=29.9'],
  ['prologue-signed', '?scene=31.2'],
  ['n1-card', '?debug=-1.2&diag=1'],
  ['pro-bark', '?debug=20.6&bg=pro'],
  ['c1-pour', '?debug=14.6'],
  ['hook-garble', '?debug=62.5'],
  ['exchange-listen', '?debug=74.2&bot=listen'],
  ['valets-settled', '?debug=84.5'],
  ['quiet-hold', '?debug=85.6&bot=probe'],
  ['talk-garble', '?debug=228.8'],
  ['talk-listen', '?debug=229.2&bot=ears'],
  ['talk-settled', '?debug=233'],
  ['talk-late', '?debug=261.2&bot=listen'],
  ['daiquiri-shake', '?debug=146.4'],
  ['options', '?debug=154.0'],
  ['close-register', '?debug=309.5'],
  ['close-napkin', '?debug=314.8&bot=listen'],
  ['close-candidates', '?debug=315.5&bot=listen'],
  ['close-slip', '?debug=318.0'],
];

const shots: Shot[] = [
  { device: DESKTOP, state: 'gate', query: '' },
  { device: DESKTOP, state: 'prologue-live', query: '?fresh=1', play: 1500 },
  { device: DESKTOP, state: 'open-live', query: '?fresh=1&from=n1', play: 2600 },
  { device: DESKTOP, state: 'raw', query: '?fx=0&debug=14.6' },
  { device: DESKTOP, state: 'lite', query: '?tier=lite&debug=14.6' },
  { device: PHONE_S, state: 'gate', query: '' },
  { device: PHONE_S, state: 'prologue-live', query: '?fresh=1', play: 1500 },
  { device: PHONE_S, state: 'open-live', query: '?fresh=1&from=n1', play: 2600 },
  { device: LANDSCAPE, state: 'rotate', query: '' },
  ...[DESKTOP, PHONE_S, PHONE_L].flatMap((device) => states.map(([state, query]) => ({ device, state, query }))),
  // Start to finish from the bundle, on each layout.
  ...[DESKTOP, PHONE_S, PHONE_L].flatMap((device): Shot[] => [
    { device, state: 'run-end', query: '?run=1', expectRun: { background: 'pro' } },
    { device, state: 'run-end-silent', query: '?run=1&act=0&answer=none&opt=none&f=1&bot=listen', expectRun: { background: 'watcher' } },
  ]),
];

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
for (const s of shots) {
  if (only.length && !only.some((o) => `${s.device.name}-${s.state}`.includes(o))) continue;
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
    const cc = (
      window as unknown as {
        __cc?: {
          fit: () => { mode: string; W: number; H: number };
          stage: () => string;
          scene: () => { t: number; state: string; wait: string | null; background: string | null } | null;
          state: () => { t: number; phase: string; close: string | null; done: boolean; served: number; background: string | null; crumbs: string[]; report: Record<string, { who: string }>; rag: boolean; settled: string[]; quiet: string | null; chalk: string[]; talking: string[] } | null;
        };
      }
    ).__cc;
    if (!cc) return null;
    const sc = cc.scene();
    const st = cc.state();
    return {
      fit: cc.fit(),
      stage: cc.stage(),
      scene: sc ? { t: Number(sc.t.toFixed(2)), state: sc.state, wait: sc.wait, background: sc.background } : null,
      state: st ? { t: Number(st.t.toFixed(2)), phase: st.phase, close: st.close, done: st.done, served: st.served, background: st.background, crumbs: st.crumbs, report: st.report } : null,
      listen: st ? { rag: st.rag, settled: st.settled, quiet: st.quiet, chalk: st.chalk, talking: st.talking } : null,
    };
  });
  const want = s.expectListen ?? LISTEN[s.state];
  if (want) {
    const l = info?.listen;
    if (!l) errors.push('no night state to check the listening rules on');
    else {
      if (want.rag !== undefined && l.rag !== want.rag) errors.push(`the rag is ${l.rag ? 'out' : 'down'}`);
      if (want.settled && want.settled.join() !== l.settled.join()) errors.push(`settled stations: ${l.settled.join() || 'none'}`);
      if (want.quiet !== undefined && l.quiet !== want.quiet) errors.push(`the quiet answer is on ${String(l.quiet)}`);
      for (const id of want.chalk ?? []) if (!l.chalk.includes(id)) errors.push(`the ${id} mark is missing`);
      for (const id of want.noChalk ?? []) if (l.chalk.includes(id)) errors.push(`the ${id} mark is showing`);
      if (want.talking && want.talking.join() !== l.talking.join()) errors.push(`talking stations: ${l.talking.join() || 'none'}`);
    }
  }
  if (s.expectRun) {
    const st = info?.state;
    if (!st || !st.done) errors.push('the scripted run did not reach the end of the night');
    else {
      if (st.background !== s.expectRun.background) errors.push(`the run ended as ${String(st.background)}, not ${s.expectRun.background}`);
      if (st.served < 10) errors.push(`only ${st.served} drinks served`);
      if (st.crumbs.length !== 1) errors.push('the close filed no crumb');
      if (Object.keys(st.report).length !== 1) errors.push('the napkin filed no Who');
    }
  }
  console.log(name.padEnd(40), JSON.stringify(info), errors.length ? errors : 'ok');
  if (errors.length) failed = true;
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
