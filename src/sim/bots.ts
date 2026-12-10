// Scripted players for headless tests and the ?debug= jump.
// The reference player: pours as soon as the glass is
// set, holds every pour to its target, takes about 0.3 s between steps.
import { Shift } from './shift';
import { TICK } from './time';
import type { Intent, SimEvent } from './types';
import type { Scene, SceneEvent, SceneIntent } from './scene';

export interface BotPlan {
  /** Pour at all (false = the "never pours" player). */
  pours: boolean;
  /** Seconds from the glass landing to the first press. */
  reaction: number;
  /** Seconds between steps. */
  gap: number;
  /** Reaction and gap on Classic recipes (reading a new card). */
  classicReaction: number;
  classicGap: number;
  /** Seconds from the last pour to the shake. */
  shakeReaction: number;
  /** Listen windows on the exchange's channel, relative to the exchange start T. */
  exchangeListen: Array<[number, number]>;
  /** Hold Listen on each bar-talk line, this long after it starts; null = never. */
  talkListen: number | null;
  /** Pick this option (0..3) 0.5 s after the strip shows; null = let it time out. */
  option: number | null;
  /** Close: tap the tape as well. */
  tearTape: boolean;
  /** Close: candidate row to pick. */
  candidate: number;
  /** Close: do the taps at all. */
  closes: boolean;
}

export const REFERENCE: BotPlan = {
  pours: true,
  reaction: 0.4,
  gap: 0.3,
  classicReaction: 0.8,
  classicGap: 0.4,
  shakeReaction: 0.5,
  exchangeListen: [],
  talkListen: null,
  option: 0,
  tearTape: false,
  candidate: 0,
  closes: true,
};

export const PLANS: Record<string, Partial<BotPlan>> = {
  reference: {},
  /** Holds Listen from L1 through "his.". */
  listen: { exchangeListen: [[0, 10.95]] },
  /** Pours the rum, listens to L2 only, then pours the cola (row 2). */
  listen_l2: { exchangeListen: [[3.84, 5.12]] },
  /** Pours the whole drink first, then listens to L4 (row 3). */
  listen_l4: { exchangeListen: [[7.8, 10.95]] },
  /** Holds on the valets after they have settled (a hold on a quiet station). */
  probe: { exchangeListen: [[14, 17]] },
  /** Listens to the exchange, then to every line of bar talk. */
  ears: { exchangeListen: [[0, 10.95]], talkListen: 0.3 },
  idle: { pours: false },
};

interface Pending {
  t: number;
  fn: () => void;
}

/** Drives a Shift with a scripted player at the fixed tick. */
export class BotRunner {
  readonly sim: Shift;
  readonly plan: BotPlan;
  readonly log: SimEvent[] = [];
  private pending: Pending[] = [];
  private intents: Intent[] = [];
  private windows: Array<[number, number]> = [];
  private acting = false;

  readonly dt: number;

  constructor(sim: Shift, plan: Partial<BotPlan> = {}, dt = TICK) {
    this.sim = sim;
    this.plan = { ...REFERENCE, ...plan };
    this.dt = dt;
  }

  /** Queue an intent at an exact sim time. */
  intent(i: Intent): void {
    this.intents.push(i);
  }

  later(t: number, fn: () => void): void {
    this.pending.push({ t, fn });
    this.pending.sort((a, b) => a.t - b.t);
  }

  /** Run until sim time `until` (or the night's end card). */
  runUntil(until: number): void {
    while (this.sim.now < until - 1e-9 && !this.sim.close?.done) this.tick();
  }

  tick(): void {
    const tEnd = this.sim.now + this.dt;
    while (this.pending.length && (this.pending[0] as Pending).t <= tEnd) (this.pending.shift() as Pending).fn();
    const due = this.intents.filter((i) => i.t <= tEnd);
    this.intents = this.intents.filter((i) => i.t > tEnd);
    const events = this.sim.step(this.dt, due);
    for (const e of events) {
      this.log.push(e);
      this.react(e);
    }
  }

  private inWindow(t0: number, t1: number): [number, number] | null {
    return this.windows.find(([a, b]) => a < t1 && b > t0) ?? null;
  }

  private classic(): boolean {
    return this.sim.build?.recipe.tier === 'classic';
  }

  /** Do the next step of the current build at time t (deferring around listen windows). */
  private act(t: number): void {
    const sim = this.sim;
    const o = sim.outline();
    const b = sim.build;
    if (!o || !b || sim.pour || sim.shake) {
      this.acting = false;
      return;
    }
    let dur: number;
    if (o.kind === 'tin') dur = sim.tuning.methods['shake']?.targetSec ?? 1.2;
    else {
      const bottle = sim.bottleAt(o.slot);
      const step = b.recipe.steps.find((s) => 'pour' in s && s.pour === bottle?.id) as { counts?: number; fill?: boolean } | undefined;
      dur = (step?.fill ? sim.tuning.pour.fillCounts : (step?.counts ?? 5)) * sim.tuning.pour.countSec;
    }
    const w = this.inWindow(t, t + dur + 0.05);
    if (w) {
      this.later(w[1] + this.plan.gap, () => this.act(w[1] + this.plan.gap));
      return;
    }
    this.acting = true;
    if (o.kind === 'tin') {
      this.intent({ type: 'method_start', t });
      this.intent({ type: 'method_end', t: t + dur });
    } else {
      this.intent({ type: 'pour_start', slot: o.slot, t });
      this.intent({ type: 'pour_end', slot: o.slot, t: t + dur });
    }
  }

  private react(e: SimEvent): void {
    const p = this.plan;
    const sim = this.sim;
    switch (e.type) {
      case 'vessel_set':
        if (p.pours) {
          const r = this.classic() ? p.classicReaction : p.reaction;
          this.later(e.t + r, () => this.act(e.t + r));
        }
        break;
      case 'pour_end':
      case 'shake_end': {
        this.acting = false;
        if (!p.pours || e.type === 'shake_end') break;
        const next = sim.outline();
        if (!next) break;
        const g = next.kind === 'tin' ? p.shakeReaction : this.classic() ? p.classicGap : p.gap;
        this.later(e.t + g, () => this.act(e.t + g));
        break;
      }
      case 'cue':
        if (e.cue === 'valet_exchange' && e.state === 'start') {
          for (const [a, b] of p.exchangeListen) {
            this.windows.push([e.t + a, e.t + b]);
            this.intent({ type: 'listen_start', channel: 's3', t: e.t + a });
            this.intent({ type: 'listen_end', t: e.t + b });
          }
        }
        if (e.state === 'start' && p.talkListen !== null) {
          const lines = sim.utterances.filter((u) => u.cue === e.cue && u.talk);
          const last = lines[lines.length - 1];
          if (last && last.channel !== 'staff') {
            const a = e.t + p.talkListen;
            this.windows.push([a, last.end]);
            this.intent({ type: 'listen_start', channel: last.channel, t: a });
            this.intent({ type: 'listen_end', t: last.end });
          }
        }
        break;
      case 'options':
        if (e.on && p.option !== null) {
          const i = p.option;
          this.intent({ type: 'option', index: i, t: e.t + 0.5 });
        }
        break;
      case 'close':
        if (!p.closes) break;
        if (e.step === 'register') this.intent({ type: 'close_tap', target: 'register', t: e.t + 0.6 });
        if (e.step === 'jar') {
          if (p.tearTape) this.intent({ type: 'close_tap', target: 'tape', t: e.t + 0.3 });
          this.intent({ type: 'close_tap', target: 'tip_jar', t: e.t + 0.6 });
        }
        if (e.step === 'napkin') this.intent({ type: 'close_tap', target: 'napkin_slot', t: e.t + 0.6 });
        if (e.step === 'list') this.intent({ type: 'candidate', index: p.candidate, t: e.t + 0.8 });
        break;
    }
    void this.acting;
  }
}

// ------------------------------------------------------------------ scenes


/** A scripted player for a scene (the prologue). */
export interface ScenePlan {
  /** Do the thing a hold cell offers (turn the photo face down). */
  act: boolean;
  /** The four-cell strip: the cell to pick, or null to say nothing until it times out. */
  answer: number | null;
  /** An ordinary strip: the cell to pick, or null to let it time out. */
  option: number | null;
  name: string;
  f: boolean;
}

export const SCENE_REFERENCE: ScenePlan = { act: true, answer: 0, option: 0, name: 'Sam', f: false };

/** A scripted player for a scene: reacts to what the scene shows, a beat later. */
export class SceneBot {
  readonly scene: Scene;
  readonly plan: ScenePlan;
  readonly log: SceneEvent[] = [];
  private intents: SceneIntent[] = [];

  constructor(scene: Scene, plan: Partial<ScenePlan> = {}) {
    this.scene = scene;
    this.plan = { ...SCENE_REFERENCE, ...plan };
  }

  /** Run to a scene time, or to the scene's end if that comes first. */
  runUntil(t: number, dt = TICK): void {
    const scene = this.scene;
    const p = this.plan;
    while (!scene.done && scene.now < t - 1e-9) {
      const tEnd = scene.now + dt;
      const due = this.intents.filter((i) => i.t <= tEnd);
      this.intents = this.intents.filter((i) => i.t > tEnd);
      for (const e of scene.step(dt, due)) {
        this.log.push(e);
        if (e.type === 'options' && e.on && scene.options) {
          const o = scene.options;
          if (o.hold) {
            if (p.act) this.intents.push({ type: 'hold_start', target: 'option', t: e.t + 0.5 });
          } else if (o.bag) {
            if (p.answer !== null) this.intents.push({ type: 'option', index: p.answer, t: e.t + 1.0 });
          } else if (p.option !== null) this.intents.push({ type: 'option', index: p.option, t: e.t + 0.6 });
        }
        if (e.type === 'wait' && e.on) {
          this.intents.push({ type: 'identity', name: p.name, f: p.f, t: e.t + 0.4 });
          this.intents.push({ type: 'hold_start', target: e.target, t: e.t + 0.6 });
        }
      }
    }
  }
}

/** Play a scene to its end with a scripted player. Returns every event. */
export function playScene(scene: Scene, plan: Partial<ScenePlan> = {}, dt = TICK, limitSec = 900): SceneEvent[] {
  const bot = new SceneBot(scene, plan);
  bot.runUntil(scene.now + limitSec, dt);
  return bot.log;
}
