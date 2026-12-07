// Devices -> timestamped intents. Nothing downstream
// knows the device. Pointer Events per pointerId with setPointerCapture; every
// intent carries the event's own timestamp converted to sim time.
import type { Fit } from '../layout/fit';
import { D, STATION_KEYS, inBox, phoneListenBoxes, type Box, type PhoneBoxes, type StationKey } from '../layout/boxes';
import type { Shift } from '../sim/shift';
import type { Channel, CloseTarget, Intent } from '../sim/types';
import type { CloseFocus } from '../render/night';

export interface InputHost {
  sim(): Shift | null;
  fit(): Fit | null;
  phone(): PhoneBoxes | null;
  camL(): number;
  /** Event timestamp (ms, performance.now clock) -> sim seconds. */
  toSim(stampMs: number): number;
  paused(): boolean;
  push(i: Intent): void;
  start(): void;
  started(): boolean;
  togglePause(): void;
  pause(): void;
  unlockAudio(): void;
  replay(): void;
}

type Hold =
  | { kind: 'pour'; slot: number }
  | { kind: 'listen' }
  | { kind: 'method' }
  | { kind: 'none' };

const KEY_SLOTS: Record<string, number> = { Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Digit5: 5, Digit6: 6, Digit7: 7, Digit8: 8, Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4, Numpad5: 5, Numpad6: 6, Numpad7: 7, Numpad8: 8 };
const OPTION_KEYS: Record<string, number> = { KeyJ: 0, KeyK: 1, KeyL: 2, Semicolon: 3 };

export class InputRouter {
  private host: InputHost;
  private canvas: HTMLCanvasElement;
  private holds = new Map<number, Hold>();
  private keyHolds = new Map<string, Hold>();
  private hover: { x: number; y: number } | null = null;
  /** Space is held and Listen started with no target yet. */
  private spaceUntargeted = false;
  focus: CloseFocus | null = null;
  candidateFocus = 0;

  constructor(canvas: HTMLCanvasElement, host: InputHost) {
    this.canvas = canvas;
    this.host = host;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.onBlur();
    });
  }

  private t(e: { timeStamp: number }): number {
    const sim = this.host.sim();
    if (this.host.paused() && sim) return sim.now;
    return this.host.toSim(e.timeStamp);
  }

  private native(e: PointerEvent): { x: number; y: number } | null {
    const f = this.host.fit();
    if (!f) return null;
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - f.x) / f.scale, y: (e.clientY - r.top - f.y) / f.scale };
  }

  // -------------------------------------------------------------- pointers

  private onMove = (e: PointerEvent): void => {
    this.hover = this.native(e);
  };

  private onDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.host.unlockAudio();
    if (!this.host.started()) {
      this.host.start();
      return;
    }
    const sim = this.host.sim();
    const p = this.native(e);
    if (!sim || !p) return;
    this.hover = p;
    const t = this.t(e);
    const phone = this.host.phone();
    if (this.host.paused()) {
      if (!phone || inBox(phone.pause, p.x, p.y) || true) this.host.togglePause();
      return;
    }
    if (sim.close?.done) {
      this.host.replay();
      return;
    }
    if (sim.close) {
      this.host.push({ type: 'any_input', t });
      this.closePointer(sim, p, t, phone);
      return;
    }
    if (phone && inBox(phone.pause, p.x, p.y)) {
      this.host.pause();
      return;
    }
    // Options take a tap; the rail stays live.
    if (sim.options) {
      const cells = phone ? phone.options : D.options;
      const i = cells.findIndex((c) => inBox(c, p.x, p.y));
      if (i >= 0) {
        this.host.push({ type: 'option', index: i, t });
        return;
      }
    }
    const hold = this.pointerHold(sim, p, phone);
    if (hold.kind === 'none') return;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    this.holds.set(e.pointerId, hold);
    this.begin(hold, t, this.pointerChannel(p, phone));
  };

  private onUp = (e: PointerEvent): void => {
    const hold = this.holds.get(e.pointerId);
    if (!hold) return;
    this.holds.delete(e.pointerId);
    this.end(hold, this.t(e));
  };

  /** What a press at p holds: a bottle, a face (Listen), the tin. */
  private pointerHold(sim: Shift, p: { x: number; y: number }, phone: PhoneBoxes | null): Hold {
    for (let i = 1; i <= 8; i++) if (inBox(phone ? phone.slot(i) : D.slot(i), p.x, p.y)) return { kind: 'pour', slot: i };
    const tin: Box = phone ? phone.glass : D.build;
    if (sim.build?.vessel === 'tin' && inBox(tin, p.x, p.y)) return { kind: 'method' };
    if (this.pointerChannel(p, phone)) return { kind: 'listen' };
    return { kind: 'none' };
  }

  private pointerChannel(p: { x: number; y: number }, phone: PhoneBoxes | null): StationKey | null {
    if (phone) {
      for (const lb of phoneListenBoxes(this.host.camL())) if (inBox(lb.box, p.x, p.y)) return lb.station;
      return null;
    }
    for (const s of STATION_KEYS) if (inBox(D.listen(s), p.x, p.y)) return s;
    return null;
  }

  private closePointer(sim: Shift, p: { x: number; y: number }, t: number, phone: PhoneBoxes | null): void {
    const cs = sim.close;
    if (!cs) return;
    const tap = (target: CloseTarget) => this.host.push({ type: 'close_tap', target, t });
    if (cs.step === 'list') {
      const n = sim.candidates().length;
      for (let i = 0; i < n; i++) {
        if (inBox(phone ? phone.candidate(i) : D.candidate(i), p.x, p.y)) {
          this.host.push({ type: 'candidate', index: i, t });
          return;
        }
      }
    }
    const reg = phone ? phone.register : D.register;
    const jar = phone ? phone.jar : D.jar;
    const tape = phone ? phone.tape : D.tape;
    const slot = phone ? phone.napkinSlot : D.napkinSlot;
    if (inBox(slot, p.x, p.y) && cs.step === 'napkin') return tap('napkin_slot');
    if (inBox(tape, p.x, p.y) && sim.tapeLive()) return tap('tape');
    if (inBox(reg, p.x, p.y)) return tap('register');
    if (inBox(jar, p.x, p.y)) return tap('tip_jar');
  }

  // -------------------------------------------------------------- keyboard

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) {
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
      return;
    }
    this.host.unlockAudio();
    if (!this.host.started()) {
      e.preventDefault();
      this.host.start();
      return;
    }
    const sim = this.host.sim();
    if (!sim) return;
    if (e.code === 'Escape') {
      this.host.togglePause();
      return;
    }
    if (this.host.paused()) return;
    const t = this.t(e);
    if (sim.close?.done) {
      if (e.code === 'KeyR' || e.code === 'Enter' || e.code === 'Space') this.host.replay();
      return;
    }
    if (sim.close) {
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
      this.host.push({ type: 'any_input', t });
      this.closeKey(sim, e.code, t);
      return;
    }
    const slot = KEY_SLOTS[e.code];
    if (slot) {
      if (this.keyHolds.has(e.code)) return;
      const h: Hold = { kind: 'pour', slot };
      this.keyHolds.set(e.code, h);
      this.begin(h, t, null);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.keyHolds.has('Space')) return;
      const h: Hold = { kind: 'listen' };
      this.keyHolds.set('Space', h);
      this.begin(h, t, this.spaceTarget(sim));
      return;
    }
    if (e.code === 'KeyC') {
      if (this.keyHolds.has('KeyC')) return;
      const h: Hold = { kind: 'method' };
      this.keyHolds.set('KeyC', h);
      this.begin(h, t, null);
      return;
    }
    const opt = OPTION_KEYS[e.code];
    if (opt !== undefined && sim.options) this.host.push({ type: 'option', index: opt, t });
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const h = this.keyHolds.get(e.code);
    if (!h) return;
    this.keyHolds.delete(e.code);
    this.end(h, this.t(e));
  };

  /** Space: the station under the mouse if it is in a Listen box, else the only non-front channel with live speech. */
  private spaceTarget(sim: Shift): Channel | null {
    if (this.hover && !this.host.phone()) {
      for (const s of STATION_KEYS) if (inBox(D.listen(s), this.hover.x, this.hover.y)) return s;
    }
    const live = sim.liveNonFrontChannels();
    return live.length === 1 ? (live[0] as Channel) : null;
  }

  private liveCloseTargets(sim: Shift): CloseFocus[] {
    const cs = sim.close;
    if (!cs) return [];
    const out: CloseFocus[] = [];
    if (cs.step === 'register') out.push('register');
    if (cs.step === 'jar') out.push('tip_jar');
    if (cs.step === 'napkin') out.push('napkin_slot');
    if (cs.step === 'list') out.push('candidate');
    if (sim.tapeLive()) out.push('tape');
    return out;
  }

  private closeKey(sim: Shift, code: string, t: number): void {
    const live = this.liveCloseTargets(sim);
    if (!this.focus || !live.includes(this.focus)) this.focus = live[0] ?? null;
    if (code === 'Tab') {
      if (live.length) this.focus = live[(live.indexOf(this.focus ?? live[0]!) + 1) % live.length] ?? null;
      return;
    }
    if (sim.close?.step === 'list') {
      const n = sim.candidates().length;
      const digit = /^Digit([1-4])$/.exec(code);
      if (digit) {
        const i = Number(digit[1]) - 1;
        if (i < n) this.host.push({ type: 'candidate', index: i, t });
        return;
      }
      if (code === 'ArrowDown') this.candidateFocus = (this.candidateFocus + 1) % n;
      if (code === 'ArrowUp') this.candidateFocus = (this.candidateFocus + n - 1) % n;
      if ((code === 'Enter' || code === 'Space') && this.focus === 'candidate') {
        this.host.push({ type: 'candidate', index: Math.min(this.candidateFocus, n - 1), t });
        return;
      }
    }
    if ((code === 'Enter' || code === 'Space') && this.focus && this.focus !== 'candidate') {
      this.host.push({ type: 'close_tap', target: this.focus, t });
    }
  }

  // ------------------------------------------------------------------ holds

  private begin(h: Hold, t: number, channel: Channel | null): void {
    if (h.kind === 'pour') this.host.push({ type: 'pour_start', slot: h.slot, t });
    else if (h.kind === 'method') this.host.push({ type: 'method_start', t });
    else if (h.kind === 'listen') {
      this.spaceUntargeted = channel === null;
      this.host.push({ type: 'listen_start', channel, t });
    }
  }

  private end(h: Hold, t: number): void {
    if (h.kind === 'pour') this.host.push({ type: 'pour_end', slot: h.slot, t });
    else if (h.kind === 'method') this.host.push({ type: 'method_end', t });
    else if (h.kind === 'listen') {
      // Lifting one Listen hold ends Listen only if no other Listen hold remains.
      const other = [...this.holds.values(), ...this.keyHolds.values()].some((x) => x.kind === 'listen');
      if (!other) {
        this.spaceUntargeted = false;
        this.host.push({ type: 'listen_end', t });
      }
    }
  }

  /** Release every hold (blur, pause by focus loss, layout change). */
  releaseAll(t: number): void {
    for (const h of this.holds.values()) this.end(h, t);
    for (const h of this.keyHolds.values()) this.end(h, t);
    this.holds.clear();
    this.keyHolds.clear();
  }

  private onBlur = (): void => {
    const sim = this.host.sim();
    if (!sim || !this.host.started()) return;
    this.releaseAll(sim.now);
    if (!this.host.paused() && sim.inPlay) this.host.pause();
  };

  /** Per frame: a held Space with no target picks up the one non-front channel that starts talking. */
  frame(sim: Shift): void {
    if (!this.spaceUntargeted || !sim.listen || sim.listen.channel !== null) return;
    const live = sim.liveNonFrontChannels();
    if (live.length === 1) {
      this.spaceUntargeted = false;
      this.host.push({ type: 'listen_start', channel: live[0] as Channel, t: sim.now });
    }
  }

  hoverPoint(): { x: number; y: number } | null {
    return this.hover;
  }
}
