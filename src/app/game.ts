// Wiring: layout, renderers, input, the scene and the shift, audio, the save, the tester
// readout, debug jumps. The only module that knows all the others.
//
// The flow: title -> the prologue (once: the save remembers it) -> night one -> end card.
//
// URL switches (tester builds and the browser checks):
//   fx=0            draw without the post chain
//   tier=full|lite  force the post chain's tier (otherwise: remembered, or chosen by frame time)
//   diag=1          corner readout
//   fresh=1         forget the save, the taught marks and the remembered tier
//   from=n1         skip the prologue for this visit (nothing saved)
//   bg= f=1 name=   who the bartender is when the prologue is skipped
//   debug=<s>       a scripted player runs night one to that second, then the frame freezes
//   scene=<s>       the same for the prologue; act=0 answer=<0-3|none> opt=<n|none> shape its player
//   run=1           scripted players run the prologue and the whole night, then the frame freezes
//   bot=<plan>      the night player's plan; live=1 leaves the game running after a jump
import { Application, Assets, getMaxFragmentPrecision, type Texture } from 'pixi.js';
import bundleJson from '../../content-dist/bundle.json';
import type { Bundle, InkChunk } from '../content-runtime/schema';
import { fit, BAR_COLOR, PHONE_STOPS, type Fit } from '../layout/fit';
import { STOP_FOR } from '../layout/boxes';
import { PostChain, PRESET_CLOSE, PRESET_SPIKE, type Tier } from '../render/post';
import { POST_FRAGMENT_PRECISION, postAllowed } from '../render/post-gate';
import { NightRenderer, type ViewState } from '../render/night';
import { SceneRenderer } from '../render/scene';
import { FrameWatch } from '../render/frame-watch';
import { InputRouter } from '../input/input';
import { SceneInput } from '../input/scene-input';
import { GameAudio } from '../audio/audio';
import { Shift, type ShiftOptions } from '../sim/shift';
import { Scene, type SceneEvent, type SceneIntent } from '../sim/scene';
import { SimClock, TICK } from '../sim/time';
import { ragPose } from '../sim/listen';
import type { Intent, SimEvent } from '../sim/types';
import { Diag, type DiagState } from './diag';
import { LetterForm } from './letter-form';
import { readSave, readTier, saveFromScene, saveWithNight, writeSave, writeTier, type Save } from './save';

const bundle = bundleJson as unknown as Bundle;
const chunks = import.meta.glob('../../content-dist/ink/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const TAUGHT_KEY = 'cover-charge.taught';

function chunk(name: string): InkChunk | null {
  const hit = Object.entries(chunks).find(([path]) => path.endsWith(`/ink/${name}.json`));
  return hit ? (hit[1] as InkChunk) : null;
}

function viewport() {
  const vv = window.visualViewport;
  return {
    w: Math.round(vv?.width ?? window.innerWidth),
    h: Math.round(vv?.height ?? window.innerHeight),
    coarsePointer: matchMedia('(pointer: coarse)').matches,
  };
}

function loadTaught(fresh: boolean): string[] {
  if (fresh) return [];
  try {
    const v = JSON.parse(localStorage.getItem(TAUGHT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveTaught(ids: Iterable<string>): void {
  try {
    localStorage.setItem(TAUGHT_KEY, JSON.stringify([...ids]));
  } catch {
    /* storage may be unavailable (private mode) */
  }
}

export async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const num = (k: string) => (params.has(k) && Number.isFinite(Number(params.get(k))) ? Number(params.get(k)) : null);
  // The post chain needs highp in the fragment stage; without it, draw the plain art (post-gate.ts).
  const FX = params.get('fx') !== '0' && postAllowed(getMaxFragmentPrecision());
  const precision = getMaxFragmentPrecision();
  const debugAt = num('debug');
  const sceneAt = num('scene');
  const run = params.get('run') === '1';
  const debugPlan = params.get('bot') ?? 'reference';
  const jump = debugAt !== null || sceneAt !== null || run;
  const freeze = jump && params.get('live') !== '1';
  const wipe = params.get('fresh') === '1';
  const fresh = wipe || jump;
  /** A jump or a skipped prologue reads and writes no save. */
  const persist = !jump && params.get('from') !== 'n1';
  if (wipe) {
    saveTaught([]);
    writeSave(null);
    writeTier(null);
  }

  // The tier: the URL's, else the one this device was moved to, else full.
  const tierParam = params.get('tier');
  const savedTier = fresh ? null : readTier();
  let tier: Tier = tierParam === 'lite' ? 'lite' : tierParam === 'full' ? 'full' : (savedTier ?? 'full');
  let tierWhy = tierParam === 'lite' || tierParam === 'full' ? 'url' : savedTier ? 'saved' : 'default';
  let wantLite = false;
  const watch = new FrameWatch(bundle.tuning.perf.p95Ms, bundle.tuning.perf.windowS);

  const stage = document.getElementById('stage') as HTMLDivElement;
  const rotate = document.getElementById('rotate') as HTMLDivElement;
  const app = new Application();
  await app.init({
    preference: 'webgl',
    resizeTo: stage,
    background: BAR_COLOR,
    antialias: false,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  });
  stage.appendChild(app.canvas);
  await document.fonts.load('16px "Pixelify Sans"').catch(() => undefined);

  const BASE = import.meta.env.BASE_URL;
  const [plate, bustA, bustB] = await Promise.all([
    Assets.load<Texture>(BASE + 'art/spike/club.png'),
    Assets.load<Texture>(BASE + 'art/spike/bust_a.png'),
    Assets.load<Texture>(BASE + 'art/spike/bust_b.png'),
  ]);
  for (const t of [plate, bustA, bustB]) t.source.scaleMode = 'nearest';

  let post = new PostChain(tier, PRESET_SPIKE);
  const renderer = new NightRenderer(app, { plate, bustA, bustB }, post);
  renderer.fx = FX;
  const sceneRenderer = new SceneRenderer(app, post);
  sceneRenderer.fx = FX;
  const audio = new GameAudio();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let current: Fit | null = null;
  let sim: Shift | null = null;
  let scene: Scene | null = null;
  let clock = new SimClock();
  let started = false;
  let paused = false;
  let frozen = false;
  let queue: Intent[] = [];
  let sceneQueue: SceneIntent[] = [];
  let taught = loadTaught(fresh);
  let save: Save | null = persist ? readSave() : null;
  let nightFiled = false;
  let refusedAt = -Infinity;
  // Phone camera: whole-pixel pan between stops.
  const cam = { from: PHONE_STOPS.S2 as number, to: PHONE_STOPS.S2 as number, t0: 0, x: PHONE_STOPS.S2 as number };

  /** Who is behind the bar: the save's bartender, else whoever the URL names. */
  const who = (): ShiftOptions => {
    if (save) return { background: save.player.background, gender: save.player.f ? 'f' : 'm', name: save.player.name, flags: save.flags };
    const o: ShiftOptions = {};
    if (params.has('bg')) o.background = params.get('bg');
    if (params.get('f') === '1') o.gender = 'f';
    if (params.has('name')) o.name = params.get('name') ?? '';
    return o;
  };

  /** A scene or a night is about to start: the one moment the post chain's tier may change. */
  const boundary = () => {
    if (!wantLite || tier !== 'full') return;
    wantLite = false;
    tier = 'lite';
    tierWhy = 'auto';
    post = new PostChain('lite', PRESET_SPIKE);
    renderer.setPost(post);
    sceneRenderer.setPost(post);
    if (persist) writeTier('lite');
    watch.reset();
  };

  const newSim = () => {
    boundary();
    scene = null;
    sim = new Shift(bundle, { taught, ...who() });
    // The input clock must read the sim's own time: a night starts below zero.
    clock = new SimClock(sim.now);
    queue = [];
    nightFiled = false;
    cam.from = cam.to = cam.x = PHONE_STOPS.S2;
    renderer.setPost(post);
  };

  const newScene = (): boolean => {
    const pr = bundle.prologue;
    const ink = pr ? chunk(pr.chunk) : null;
    if (!pr || !ink) return false;
    boundary();
    sim = null;
    scene = new Scene(bundle, ink, pr.knot);
    clock = new SimClock(scene.now);
    sceneQueue = [];
    form.reset();
    // The room is lit like the bar after close: flat, cool, no neon.
    post.apply(PRESET_CLOSE);
    return true;
  };

  /** The prologue is over: it is saved, and the night starts. */
  const finishScene = () => {
    if (!scene) return;
    save = saveFromScene(scene.result(), bundle.hash);
    if (persist) writeSave(save);
    audio.sceneEnd();
    form.hide();
    newSim();
  };

  const begin = () => {
    if (started) return;
    started = true;
    if (save || params.get('from') === 'n1' || !newScene()) newSim();
  };

  const setPaused = (p: boolean) => {
    if ((!sim && !scene) || frozen) return;
    paused = p;
    clock.paused = p;
    audio.setPaused(p);
  };

  const form = new LetterForm(document.body, bundle.strings.prologue.letter, bundle.tuning.prologue.nameMax, (name, f) => {
    // The letter is filled in when it has both a salutation and a name.
    if (scene) sceneQueue.push({ type: 'identity', name: f === null ? '' : name, f: f ?? false, t: scene.now });
  });

  const input = new InputRouter(app.canvas, {
    sim: () => sim,
    fit: () => current,
    phone: () => renderer.phone,
    camL: () => cam.x,
    toSim: (ms) => clock.toSim(ms / 1000),
    paused: () => paused,
    push: (i) => queue.push(i),
    start: begin,
    started: () => started,
    togglePause: () => setPaused(!paused),
    pause: () => setPaused(true),
    unlockAudio: () => audio.unlock(),
    replay: () => {
      taught = loadTaught(fresh);
      newSim();
    },
  });

  const sceneInput = new SceneInput(app.canvas, {
    scene: () => (started ? scene : null),
    fit: () => current,
    layout: () => sceneRenderer.layout,
    toSim: (ms) => clock.toSim(ms / 1000),
    paused: () => paused,
    frozen: () => frozen,
    push: (i) => sceneQueue.push(i),
    togglePause: () => setPaused(!paused),
    pause: () => setPaused(true),
    unlockAudio: () => audio.unlock(),
    typing: () => form.typing,
    doneTyping: () => form.doneTyping(),
  });

  const build = () => {
    // A phone's keyboard shrinks the viewport: the layout holds still while the name is typed.
    if (form.typing) return;
    const f = fit(viewport());
    current = f;
    rotate.hidden = f.mode !== 'rotate';
    watch.reset();
    if (f.mode === 'rotate') {
      if (started && !paused) {
        if (sim) input.releaseAll(sim.now);
        sceneInput.releaseAll();
        setPaused(true);
      }
      form.hide();
      return;
    }
    renderer.resize(f);
    sceneRenderer.resize(f);
  };
  build();
  let pending = 0;
  const rebuild = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(build);
  };
  window.addEventListener('resize', rebuild);
  window.visualViewport?.addEventListener('resize', rebuild);
  window.addEventListener('focusout', rebuild);

  // Debug jumps: scripted players run to a time, then the frame freezes there.
  if (jump) {
    const { BotRunner, PLANS, SceneBot } = await import('../sim/bots');
    started = true;
    const night = (until: number) => {
      const s = sim as unknown as Shift;
      new BotRunner(s, PLANS[debugPlan] ?? {}).runUntil(until);
      clock = new SimClock(s.now);
      if (!freeze) queue.push({ type: 'listen_end', t: s.now });
    };
    if ((run || sceneAt !== null) && newScene()) {
      const sc = scene as unknown as Scene;
      const pick = (k: string, d: number): number | null => (params.get(k) === 'none' ? null : (num(k) ?? d));
      const bot = new SceneBot(sc, {
        act: params.get('act') !== '0',
        answer: pick('answer', 0),
        option: pick('opt', 0),
        f: params.get('f') === '1',
        ...(params.has('name') ? { name: params.get('name') ?? '' } : {}),
      });
      bot.runUntil(run ? Infinity : (sceneAt ?? 0));
      clock = new SimClock(sc.now);
      if (sc.done) {
        finishScene();
        if (run) night(debugAt ?? Infinity);
      }
    } else {
      newSim();
      night(debugAt ?? (run ? Infinity : 0));
    }
    if (freeze) {
      frozen = true;
      clock.paused = true;
    }
  }

  // Test hook: the last few events, read by the browser checks through __cc.
  const recent: string[] = [];
  const note = (s: string) => {
    recent.push(s);
    if (recent.length > 40) recent.shift();
  };
  const onEvents = (events: SimEvent[]) => {
    for (const e of events) {
      note(e.type + ('grade' in e ? ':' + String(e.grade) : '') + ('reason' in e ? ':' + String(e.reason) : '') + ('held' in e ? ':' + Number(e.held).toFixed(2) + (e.auto ? 'auto' : '') : ''));
    }
    let changed = false;
    for (const e of events) if (e.type === 'taught' && !taught.includes(e.id)) {
      taught.push(e.id);
      changed = true;
    }
    if (changed && !fresh) saveTaught(taught);
    else if (changed && wipe) saveTaught(taught);
  };

  const camTarget = (s: Shift): number => {
    const cs = s.close;
    if (cs && s.now >= cs.at + s.tuning.close.vidalEnter) return PHONE_STOPS.END;
    const ch = s.listen?.channel;
    if (ch && ch !== 'staff') return STOP_FOR[ch];
    return PHONE_STOPS.S2;
  };

  const diagState = (): DiagState => ({
    fx: FX,
    fxWhy: params.get('fx') === '0' ? 'url' : `no ${POST_FRAGMENT_PRECISION}`,
    tier,
    tierWhy: wantLite ? `${tierWhy}, lite at the next start` : tierWhy,
    precision,
    postPrecision: POST_FRAGMENT_PRECISION,
    dpr: window.devicePixelRatio || 1,
    fit: current,
    frames: watch.stats(),
  });
  const diag = params.get('diag') === '1' ? new Diag(document.body) : null;

  let wallStart = performance.now();
  let lastFrame = 0;
  app.ticker.add(() => {
    const f = current;
    const nowMs = performance.now();
    diag?.update(nowMs, diagState);
    if (!f || f.mode === 'rotate') {
      lastFrame = 0;
      return;
    }
    // Frame time, for the tier: only frames the player is watching count.
    if (lastFrame && FX && !paused && !frozen && !document.hidden) {
      watch.push(nowMs - lastFrame);
      if (tier === 'full' && tierWhy !== 'url' && !wantLite && watch.slow()) wantLite = true;
    }
    lastFrame = paused || document.hidden ? 0 : nowMs;

    const wall = nowMs / 1000;
    const time = (nowMs - wallStart) / 1000;
    if (scene && started && !frozen) {
      const sc = scene;
      const events: SceneEvent[] = [];
      const n = clock.frame(wall);
      for (let i = 0; i < n; i++) {
        const tEnd = sc.now + TICK;
        const due = sceneQueue.filter((q) => q.t <= tEnd);
        if (due.length) sceneQueue = sceneQueue.filter((q) => q.t > tEnd);
        events.push(...sc.step(TICK, due));
        clock.tick();
      }
      if (paused && sceneQueue.length) {
        events.push(...sc.step(0, sceneQueue));
        sceneQueue = [];
      }
      audio.sceneEvents(events, sc);
      for (const e of events) {
        if (e.type !== 'word' && e.type !== 'line_start' && e.type !== 'line_end') note('scene.' + e.type + ('id' in e ? ':' + e.id : ''));
        if (e.type === 'refused') {
          refusedAt = time;
          form.refuse();
        }
      }
      if (sc.done) finishScene();
    }
    const events: SimEvent[] = [];
    if (sim && started && !frozen) {
      const n = clock.frame(wall);
      for (let i = 0; i < n; i++) {
        const tEnd = sim.now + TICK;
        const due = queue.filter((q) => q.t <= tEnd);
        if (due.length) queue = queue.filter((q) => q.t > tEnd);
        events.push(...sim.step(TICK, due));
        clock.tick();
      }
      // Intents that arrive while paused still land (releases are judged where they stopped).
      if (paused && queue.length) {
        events.push(...sim.step(0, queue));
        queue = [];
      }
      onEvents(events);
      audio.events(events, sim);
      audio.frame(sim);
      input.frame(sim);
    }
    // The night is filed once, when its close is done.
    if (sim?.close?.done && !nightFiled) {
      nightFiled = true;
      if (save) {
        save = saveWithNight(save, sim.result());
        if (persist) writeSave(save);
      }
    }
    // Phone camera.
    if (sim && f.mode === 'phone') {
      const target = camTarget(sim);
      if (target !== cam.to) {
        cam.from = cam.x;
        cam.to = target;
        cam.t0 = wall;
      }
      const dur = bundle.tuning.camera.panMs / 1000;
      const k = reducedMotion ? 1 : Math.min(1, (wall - cam.t0) / dur);
      cam.x = Math.round(cam.from + (cam.to - cam.from) * k);
    }

    const inScene = started && !!scene;
    renderer.visible = !inScene;
    sceneRenderer.visible = inScene;
    if (inScene && scene) {
      sceneRenderer.draw(scene, bundle, { time, paused: paused && !frozen, refusedAt });
      const L = sceneRenderer.layout;
      if (scene.wait && !scene.signed && L && !(paused && !frozen)) form.show(L.dear, f);
      else form.hide();
      return;
    }
    form.hide();
    const v: ViewState = {
      fit: f,
      camL: cam.x,
      time,
      started,
      paused: paused && !frozen,
      focus: input.focus,
      candidateFocus: input.candidateFocus,
      reducedMotion,
      ended: !!sim?.close?.done,
    };
    renderer.draw(started ? sim : null, v);
    if (!started) {
      const ui = bundle.strings.ui;
      const label = save ? ui.back : ui.begin;
      renderer.drawGate(f.mode === 'phone' ? label.phone : label.desktop, ui.title);
    }
  });
  wallStart = performance.now();

  (window as unknown as { __cc: object }).__cc = {
    ready: true,
    fit: () => current,
    get tier() {
      return tier;
    },
    fx: FX,
    diag: diagState,
    events: () => [...recent],
    queued: () => [...queue, ...sceneQueue].map((q) => `${q.type}@${q.t.toFixed(2)}`),
    clock: () => ({ ...clock, simNow: sim?.now ?? scene?.now ?? null, wallNow: performance.now() / 1000 }),
    stage: () => (!started ? 'title' : scene ? 'scene' : 'night'),
    save: () => save,
    scene: () =>
      scene
        ? {
            t: scene.now,
            state: scene.state,
            cells: scene.options ? scene.options.cells.map((c) => c.key) : null,
            hold: scene.options?.hold ?? false,
            holding: scene.hold?.target ?? null,
            wait: scene.wait?.target ?? null,
            name: scene.name,
            f: scene.f,
            signed: scene.signed,
            background: scene.background,
            flags: { ...scene.flags },
            layout: sceneRenderer.layout,
            form: form.shown,
          }
        : null,
    state: () =>
      sim
        ? {
            t: sim.now,
            phase: sim.phase,
            close: sim.close?.step ?? null,
            done: !!sim.close?.done,
            listen: sim.listen?.channel ?? null,
            options: !!sim.options,
            shake: !!sim.shake,
            score: sim.score,
            served: sim.customers.reduce((n, c) => n + c.served, 0),
            tips: sim.tipsTotal,
            building: !!sim.build,
            background: sim.background,
            gender: sim.gender,
            band: sim.bandMult,
            flags: { ...sim.flags },
            crumbs: [...sim.crumbs],
            report: sim.result().report,
            echo: sim.echoState?.id ?? null,
            rag: !!ragPose(sim.rag, sim.now, sim.ragParams),
            settled: (['s1', 's2', 's3'] as const).filter((s) => sim?.settled[s]),
            talking: (['s1', 's2', 's3'] as const).filter((s) => sim?.talkingAt(s)),
            quiet: sim.quiet?.channel ?? null,
            chalk: (Object.keys(sim.chalk) as Array<keyof typeof sim.chalk>).filter((k) => sim?.chalk[k].on),
            neighbourAt: sim.neighbourAt,
          }
        : null,
  };
}
