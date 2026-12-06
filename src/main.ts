// Boot: capabilities, layout, renderer, the M0 render scene.
import 'pixi.js/unsafe-eval'; // shader sync without eval, so the CSP needs no 'unsafe-eval'
import { Application, Assets, Container, Graphics, Rectangle, RenderTexture, Sprite, Text, Texture } from 'pixi.js';
import { fit, PHONE_STOPS, PHONE_W, PHONE_WINDOW_ROWS, BAR_COLOR, type Fit } from './layout/fit';
import { PostChain, PRESET_SPIKE, type Tier } from './render/post';

const params = new URLSearchParams(location.search);
const FX = params.get('fx') !== '0';
const TIER: Tier = params.get('tier') === 'lite' ? 'lite' : 'full';
const PRESET = params.get('preset') === 'b' ? { ...PRESET_SPIKE, satCrush: 0.55 } : PRESET_SPIKE;

const BASE = import.meta.env.BASE_URL;
const COUNTER_Y = 283; // desktop y of the counter's top edge

function viewport() {
  const vv = window.visualViewport;
  return {
    w: Math.round(vv?.width ?? window.innerWidth),
    h: Math.round(vv?.height ?? window.innerHeight),
    coarsePointer: matchMedia('(pointer: coarse)').matches,
  };
}

async function boot(): Promise<void> {
  const stage = document.getElementById('stage') as HTMLDivElement;
  const rotate = document.getElementById('rotate') as HTMLDivElement;
  const dpr = window.devicePixelRatio || 1;

  const app = new Application();
  await app.init({
    preference: 'webgl',
    resizeTo: stage,
    background: BAR_COLOR,
    antialias: false,
    autoDensity: true,
    resolution: dpr, // text renders at full device resolution; the world RT stays native
  });
  stage.appendChild(app.canvas);
  await document.fonts.load('16px "Pixelify Sans"').catch(() => undefined);

  const [plateTex, bustTex] = await Promise.all([
    Assets.load<Texture>(BASE + 'art/spike/club.png'),
    Assets.load<Texture>(BASE + 'art/spike/bust_a.png'),
  ]);
  plateTex.source.scaleMode = 'nearest';
  bustTex.source.scaleMode = 'nearest';

  const post = new PostChain(TIER, PRESET);
  const world = new Container();
  let rt: RenderTexture | null = null;
  const view = new Sprite();
  if (FX) view.filters = [post.filter];
  const ui = new Container();
  app.stage.addChild(view, ui);

  let current: Fit | null = null;
  let bust: Sprite | null = null;

  const build = () => {
    const f = fit(viewport());
    current = f;
    rotate.hidden = f.mode !== 'rotate';
    app.ticker.speed = f.mode === 'rotate' ? 0 : 1;
    if (f.mode === 'rotate') return;

    world.removeChildren().forEach((c) => c.destroy());
    ui.removeChildren().forEach((c) => c.destroy());
    rt?.destroy(true);
    rt = RenderTexture.create({ width: f.W, height: f.H, scaleMode: 'nearest' });
    view.texture = rt;

    if (f.mode === 'desktop') buildDesktop(f);
    else buildPhone(f);

    view.scale.set(f.scale);
    view.position.set(f.x, f.y);
    post.setScale(f.scale * dpr);
  };

  // Desktop: the plate, a customer behind the counter, a subtitle band.
  const buildDesktop = (f: Fit) => {
    world.addChild(new Sprite(new Texture({ source: plateTex.source, frame: new Rectangle(24, 12, 640, 360) })));
    bust = new Sprite(bustTex);
    bust.anchor.set(0.5, 1);
    bust.position.set(300, COUNTER_Y + 8);
    world.addChild(bust);
    const counter = new Sprite(
      new Texture({ source: plateTex.source, frame: new Rectangle(24, 12 + COUNTER_Y, 640, 360 - COUNTER_Y) }),
    );
    counter.y = COUNTER_Y;
    world.addChild(counter);
    subtitle(f, 16, 300, 608, 'SPEAKER', 'Text renders at device resolution, outside the wash.');
  };

  // Phone portrait: a 360-wide window onto the plate at stop S2, then the
  // hands zone as a greybox, anchored to the bottom.
  const buildPhone = (f: Fit) => {
    const left = PHONE_STOPS.S2 + 24; // plate x
    world.addChild(new Sprite(new Texture({ source: plateTex.source, frame: new Rectangle(left, 0, PHONE_W, PHONE_WINDOW_ROWS) })));
    bust = new Sprite(bustTex);
    bust.anchor.set(0.5, 1);
    bust.position.set(300 - PHONE_STOPS.S2, COUNTER_Y + 12 + 8);
    world.addChild(bust);
    const counterTop = COUNTER_Y + 12;
    const counter = new Sprite(
      new Texture({ source: plateTex.source, frame: new Rectangle(left, counterTop, PHONE_W, PHONE_WINDOW_ROWS - counterTop) }),
    );
    counter.y = counterTop;
    world.addChild(counter);

    // Greybox of 05 §5.2's bottom block at H = 640, extra height to the bar mat.
    const g = new Graphics();
    const extra = f.H - 640;
    const rows: Array<[string, number, number]> = [
      ['dialogue strip', 302, 90],
      ['coasters', 392, 44],
      ['bottle rail', 436, 68],
      ['work tray', 504, 60],
      ['drawer · jar · register · back bar', 564, 44],
    ];
    g.rect(0, 302, PHONE_W, f.H - 302).fill(0x1a1222);
    for (const [, y, h] of rows) g.rect(2, y + 1, PHONE_W - 4, h - 2).stroke({ color: 0x5a4a66, width: 1 });
    world.addChild(g);
    for (const [name, y] of rows.slice(1)) {
      label(f, 6, y + 4, name);
    }
    if (extra > 0) label(f, 6, 608, `bar mat +${extra}`);
    subtitle(f, 8, 308, 344, 'SPEAKER', 'Subtitles live in the dialogue strip, crisp at device resolution.');
  };

  // A crisp text overlay positioned in native coordinates.
  const subtitle = (f: Fit, nx: number, ny: number, nw: number, who: string, line: string) => {
    const size = Math.max(16, Math.round(9 * f.scale));
    const name = new Text({ text: who, style: { fontFamily: 'Pixelify Sans', fontSize: size * 0.8, fill: '#ff6fb1' } });
    const text = new Text({
      text: line,
      style: { fontFamily: 'Pixelify Sans', fontSize: size, fill: '#f2e9d8', wordWrap: true, wordWrapWidth: nw * f.scale - 16 },
    });
    name.position.set(f.x + nx * f.scale + 8, f.y + ny * f.scale + 4);
    text.position.set(f.x + nx * f.scale + 8, name.y + size);
    // The backing grows with the wrapped text.
    const back = new Graphics()
      .rect(f.x + nx * f.scale, f.y + ny * f.scale, nw * f.scale, text.y + text.height + 6 - (f.y + ny * f.scale))
      .fill({ color: BAR_COLOR, alpha: 0.7 });
    ui.addChild(back, name, text);
  };

  const label = (f: Fit, nx: number, ny: number, s: string) => {
    const t = new Text({ text: s, style: { fontFamily: 'Pixelify Sans', fontSize: 14, fill: '#8a7a96' } });
    t.position.set(f.x + nx * f.scale, f.y + ny * f.scale);
    ui.addChild(t);
  };

  build();
  let pending = 0;
  const rebuild = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(build);
  };
  window.addEventListener('resize', rebuild);
  window.visualViewport?.addEventListener('resize', rebuild);

  let t = 0;
  app.ticker.add((tk) => {
    if (!current || current.mode === 'rotate' || !rt) return;
    t += tk.deltaMS / 1000;
    post.setTime(t);
    if (bust) bust.y = (current.mode === 'phone' ? COUNTER_Y + 20 : COUNTER_Y + 8) + Math.round(Math.sin(t * 1.3) * 0.6);
    app.renderer.render({ container: world, target: rt });
  });

  (window as unknown as { __cc: object }).__cc = { ready: true, fit: () => current, tier: TIER, fx: FX };
}

void boot();
