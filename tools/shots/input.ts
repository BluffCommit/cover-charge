// Real-device input check: a keyboard, a mouse and a touchscreen each play
// the prologue (hold the photo, answer the strip, fill in and sign the
// letter) and then pour and serve night one's first drink (Cuba Libre: rum
// 5 counts, cola to fill) through the browser's own events, not the sim's
// API. It fails if any input stays queued (stamped ahead of the sim), if the
// prologue does not hand its bartender to the night, if no drink is served,
// or on any console error.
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
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface CcScene {
  t: number;
  cells: string[] | null;
  hold: boolean;
  wait: string | null;
  signed: boolean;
  form: boolean;
  layout: { photo: Box; sign: Box; cells: Box[] } | null;
}
interface Cc {
  ready: boolean;
  fit(): { W: number; H: number; scale: number; x: number; y: number };
  stage(): 'title' | 'scene' | 'night';
  scene(): CcScene | null;
  save(): { player: { name: string; f: boolean; background: string | null } } | null;
  state(): (CcState & { background: string | null; gender: string }) | null;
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
  await p.goto(base + '?fresh=1&from=n1');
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

/**
 * The prologue through real events: hold to turn the photo, the third cell of the bag strip,
 * the first cell of the next strip, a refused signature, the salutation and the name, the
 * signature. Then the night must start with that bartender, and a reload must skip the scene.
 */
async function prologue(kind: Kind, ctx: BrowserContext): Promise<string | null> {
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
  const centre = (b: Box): [number, number] => [f.x + (b.x + b.w / 2) * f.scale, f.y + (b.y + b.h / 2) * f.scale];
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
  const scene = () => p.evaluate(() => (window as unknown as { __cc: Cc }).__cc.scene());
  // Polled from here: the page's content security policy allows no evaluated code.
  const waitScene = async (pred: (s: CcScene | null) => boolean, what: string): Promise<void> => {
    const until = Date.now() + 120_000;
    while (!pred(await scene())) {
      if (Date.now() > until) throw new Error(`${kind}: the prologue never reached: ${what}`);
      await p.waitForTimeout(30);
    }
  };

  try {
    if (kind === 'keyboard') await p.keyboard.press('Enter');
    else {
      await press([f.x + (f.W / 2) * f.scale, f.y + (f.H / 2) * f.scale]);
      await release();
    }
    if ((await p.evaluate(() => (window as unknown as { __cc: Cc }).__cc.stage())) !== 'scene') return `${kind}: the gate did not open the prologue`;

    // The photo: a hold, on the thing itself (or J).
    await waitScene((s) => !!s && s.hold, 'the photo');
    const L = (await scene())?.layout;
    if (!L) return `${kind}: no scene layout`;
    if (kind === 'keyboard') await p.keyboard.down('KeyJ');
    else await press(centre(L.photo));
    await waitScene((s) => !!s && !s.hold && !!s.cells && s.cells.length === 4, 'the bag strip');
    if (kind === 'keyboard') await p.keyboard.up('KeyJ');
    else await release();

    // The bag strip: the third cell (L).
    if (kind === 'keyboard') await p.keyboard.press('KeyL');
    else {
      await press(centre(L.cells[2] as Box));
      await release();
    }
    await waitScene((s) => !!s && !!s.cells && s.cells.length === 2, 'the next strip');
    if (kind === 'keyboard') await p.keyboard.press('KeyJ');
    else {
      await press(centre(L.cells[0] as Box));
      await release();
    }

    // The letter: a signature with no name is refused; then Ms., a name, and a hold.
    await waitScene((s) => !!s && s.wait === 'letter' && s.form, 'the letter');
    const sign = async (down: boolean) => {
      if (kind === 'keyboard') await (down ? p.keyboard.down('Space') : p.keyboard.up('Space'));
      else await (down ? press(centre(L.sign)) : release());
    };
    await sign(true);
    await p.waitForTimeout(300);
    await sign(false);
    const refused = await p.evaluate(() => (window as unknown as { __cc: Cc }).__cc.events().includes('scene.refused'));
    if (!refused) return `${kind}: an unsigned letter with no name was not refused`;
    if (kind === 'touch') await p.tap('#letter button:nth-of-type(2)');
    else await p.click('#letter button:nth-of-type(2)');
    if (kind === 'touch') await p.tap('#letter input');
    else await p.click('#letter input');
    await p.keyboard.type('Ana');
    await p.keyboard.press('Enter');
    await sign(true);
    await p.waitForFunction(() => (window as unknown as { __cc: Cc }).__cc.stage() === 'night', null, { timeout: 120_000 }).catch(() => {
      throw new Error(`${kind}: the signature did not start the night`);
    });
    await sign(false);

    const after = await p.evaluate(() => {
      const c = (window as unknown as { __cc: Cc }).__cc;
      return { state: c.state(), save: c.save(), stored: localStorage.getItem('cover-charge.save') };
    });
    console.log(`${kind.padEnd(8)} prologue -> night as ${JSON.stringify(after.save?.player)}`);
    if (after.save?.player.name !== 'Ana' || after.save.player.f !== true) return `${kind}: the letter's name and salutation did not reach the save`;
    if (after.save.player.background !== 'watcher' || after.state?.background !== 'watcher') return `${kind}: the third cell did not make the watcher`;
    if (after.state.gender !== 'f') return `${kind}: the salutation did not reach the night`;
    if (!after.stored) return `${kind}: nothing was saved`;

    // A second visit goes straight back in.
    await p.goto(base);
    await p.waitForFunction(() => (window as unknown as { __cc?: Cc }).__cc?.ready === true);
    if (kind === 'keyboard') await p.keyboard.press('Enter');
    else {
      await press([f.x + (f.W / 2) * f.scale, f.y + (f.H / 2) * f.scale]);
      await release();
    }
    const again = await p.evaluate(() => {
      const c = (window as unknown as { __cc: Cc }).__cc;
      return { stage: c.stage(), bg: c.state()?.background ?? null };
    });
    if (again.stage !== 'night' || again.bg !== 'watcher') return `${kind}: a second visit did not go back in as the same bartender (${JSON.stringify(again)})`;
    if (errs.length) return `${kind}: console errors in the prologue: ${errs.join(' | ')}`;
    return null;
  } catch (x) {
    return (x as Error).message;
  } finally {
    await p.close();
  }
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const failures: string[] = [];
for (const kind of ['keyboard', 'mouse', 'touch'] as const) {
  const ctx =
    kind === 'touch'
      ? await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
      : await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const before = await prologue(kind, ctx);
  if (before) failures.push(before);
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
