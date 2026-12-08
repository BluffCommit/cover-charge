// Wiring: layout, renderer, input, sim, audio, saves of state.taught, debug jump.
// The only module that knows all the others.
import { Application, Assets, getMaxFragmentPrecision, type Texture } from 'pixi.js';
import bundleJson from '../../content-dist/bundle.json';
import type { Bundle } from '../content-runtime/schema';
import { fit, BAR_COLOR, PHONE_STOPS, type Fit } from '../layout/fit';
import { STOP_FOR } from '../layout/boxes';
import { PostChain, PRESET_SPIKE, type Tier } from '../render/post';
import { postAllowed } from '../render/post-gate';
import { NightRenderer, type ViewState } from '../render/night';
import { InputRouter } from '../input/input';
import { GameAudio } from '../audio/audio';
import { Shift } from '../sim/shift';
import { SimClock, TICK } from '../sim/time';
import type { Intent, SimEvent } from '../sim/types';

const bundle = bundleJson as unknown as Bundle;
const TAUGHT_KEY = 'cover-charge.taught';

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
  // The post chain needs highp in the fragment stage; without it, draw the plain art (post-gate.ts).
  const FX = params.get('fx') !== '0' && postAllowed(getMaxFragmentPrecision());
  const TIER: Tier = params.get('tier') === 'lite' ? 'lite' : 'full';
  const debugAt = params.has('debug') ? Number(params.get('debug')) : null;
  const debugPlan = params.get('bot') ?? 'reference';
  const freeze = debugAt !== null && params.get('live') !== '1';
  const fresh = params.get('fresh') === '1' || debugAt !== null;
  if (params.get('fresh') === '1') saveTaught([]);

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

  const post = new PostChain(TIER, PRESET_SPIKE);
  const renderer = new NightRenderer(app, { plate, bustA, bustB }, post);
  renderer.fx = FX;
  const audio = new GameAudio();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let current: Fit | null = null;
  let sim: Shift | null = null;
  let clock = new SimClock();
  let started = false;
  let paused = false;
  let frozen = false;
  let queue: Intent[] = [];
  let taught = loadTaught(fresh);
  // Phone camera: whole-pixel pan between stops.
  const cam = { from: PHONE_STOPS.S2 as number, to: PHONE_STOPS.S2 as number, t0: 0, x: PHONE_STOPS.S2 as number };

  const newSim = () => {
    sim = new Shift(bundle, { taught });
    // The input clock must read the sim's own time: a night starts below zero.
    clock = new SimClock(sim.now);
    queue = [];
    cam.from = cam.to = cam.x = PHONE_STOPS.S2;
  };

  const setPaused = (p: boolean) => {
    if (!sim || frozen) return;
    paused = p;
    clock.paused = p;
    audio.setPaused(p);
  };

  const input = new InputRouter(app.canvas, {
    sim: () => sim,
    fit: () => current,
    phone: () => renderer.phone,
    camL: () => cam.x,
    toSim: (ms) => clock.toSim(ms / 1000),
    paused: () => paused,
    push: (i) => queue.push(i),
    start: () => {
      if (started) return;
      started = true;
      newSim();
    },
    started: () => started,
    togglePause: () => setPaused(!paused),
    pause: () => setPaused(true),
    unlockAudio: () => audio.unlock(),
    replay: () => {
      taught = loadTaught(fresh);
      newSim();
    },
  });

  const build = () => {
    const f = fit(viewport());
    current = f;
    rotate.hidden = f.mode !== 'rotate';
    if (f.mode === 'rotate') {
      if (sim && started && !paused) {
        input.releaseAll(sim.now);
        setPaused(true);
      }
      return;
    }
    renderer.resize(f);
  };
  build();
  let pending = 0;
  const rebuild = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(build);
  };
  window.addEventListener('resize', rebuild);
  window.visualViewport?.addEventListener('resize', rebuild);

  // Debug jump: a scripted player runs the night to a time, then the frame freezes there.
  if (debugAt !== null && Number.isFinite(debugAt)) {
    const { BotRunner, PLANS } = await import('../sim/bots');
    started = true;
    newSim();
    const runner = new BotRunner(sim as unknown as Shift, PLANS[debugPlan] ?? {});
    runner.runUntil(debugAt);
    clock = new SimClock((sim as unknown as Shift).now);
    if (freeze) {
      frozen = true;
      clock.paused = true;
    } else queue.push({ type: 'listen_end', t: (sim as unknown as Shift).now });
  }

  // Test hook: the last few sim events, read by the browser checks through __cc.
  const recent: string[] = [];
  const onEvents = (events: SimEvent[]) => {
    for (const e of events) {
      recent.push(e.type + ('grade' in e ? ':' + String(e.grade) : '') + ('reason' in e ? ':' + String(e.reason) : '') + ('held' in e ? ':' + Number(e.held).toFixed(2) + (e.auto ? 'auto' : '') : ''));
      if (recent.length > 40) recent.shift();
    }
    let changed = false;
    for (const e of events) if (e.type === 'taught' && !taught.includes(e.id)) {
      taught.push(e.id);
      changed = true;
    }
    if (changed && !fresh) saveTaught(taught);
    else if (changed && params.get('fresh') === '1') saveTaught(taught);
  };

  const camTarget = (s: Shift): number => {
    const cs = s.close;
    if (cs && s.now >= cs.at + s.tuning.close.vidalEnter) return PHONE_STOPS.END;
    const ch = s.listen?.channel;
    if (ch && ch !== 'staff') return STOP_FOR[ch];
    return PHONE_STOPS.S2;
  };

  let wallStart = performance.now();
  app.ticker.add(() => {
    const f = current;
    if (!f || f.mode === 'rotate') return;
    const wall = performance.now() / 1000;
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
    const v: ViewState = {
      fit: f,
      camL: cam.x,
      time: (performance.now() - wallStart) / 1000,
      started,
      paused: paused && !frozen,
      focus: input.focus,
      candidateFocus: input.candidateFocus,
      reducedMotion,
      ended: !!sim?.close?.done,
    };
    renderer.draw(started ? sim : null, v);
    if (!started) renderer.drawGate(f.mode === 'phone' ? bundle.strings.ui.start.phone : bundle.strings.ui.start.desktop);
  });
  wallStart = performance.now();

  (window as unknown as { __cc: object }).__cc = {
    ready: true,
    fit: () => current,
    tier: TIER,
    fx: FX,
    events: () => [...recent],
    queued: () => queue.map((q) => `${q.type}@${q.t.toFixed(2)}`),
    clock: () => ({ ...clock, simNow: sim?.now ?? null, wallNow: performance.now() / 1000 }),
    state: () =>
      sim
        ? {
            t: sim.now,
            phase: sim.phase,
            close: sim.close?.step ?? null,
            listen: sim.listen?.channel ?? null,
            options: !!sim.options,
            shake: !!sim.shake,
            score: sim.score,
            served: sim.customers.reduce((n, c) => n + c.served, 0),
            tips: sim.tipsTotal,
            building: !!sim.build,
          }
        : null,
  };
}
