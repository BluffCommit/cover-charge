// Devices -> scene intents, for the prologue. The same keys and the same cells as the bar's
// option strip (J K L ;), so the prologue is where they are learned. A thing to do is held:
// the cell or the thing itself with a pointer, J or Space on a keyboard.
import type { Fit } from '../layout/fit';
import { inBox, type Box } from '../layout/boxes';
import type { SceneLayout } from '../layout/scene-boxes';
import { CELL_KEYS, type Scene, type SceneIntent } from '../sim/scene';

export interface SceneInputHost {
  scene(): Scene | null;
  fit(): Fit | null;
  layout(): SceneLayout | null;
  /** Event timestamp (ms, performance.now clock) -> scene seconds. */
  toSim(stampMs: number): number;
  paused(): boolean;
  frozen(): boolean;
  push(i: SceneIntent): void;
  togglePause(): void;
  pause(): void;
  unlockAudio(): void;
  /** The name field has the keyboard. */
  typing(): boolean;
  /** Take the keyboard away from the name field. */
  doneTyping(): void;
}

const KEY_OF: Record<string, string> = { KeyJ: CELL_KEYS[0], KeyK: CELL_KEYS[1], KeyL: CELL_KEYS[2], Semicolon: CELL_KEYS[3] };

/** The cell under a point: the index into the strip's cells, or -1. */
export function cellAt(scene: Scene, L: SceneLayout, x: number, y: number): number {
  const o = scene.options;
  if (!o) return -1;
  return o.cells.findIndex((cell, i) => {
    const b = L.cells[cell.silence ? L.cells.length - 1 : i];
    return !!b && inBox(b, x, y);
  });
}

const grow = (b: Box, n: number): Box => ({ x: b.x - n, y: b.y - n, w: b.w + 2 * n, h: b.h + 2 * n });

export class SceneInput {
  private host: SceneInputHost;
  private canvas: HTMLCanvasElement;
  private pointerHold: number | null = null;
  private keyHold: string | null = null;

  constructor(canvas: HTMLCanvasElement, host: SceneInputHost) {
    this.host = host;
    this.canvas = canvas;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onAway);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.onAway();
    });
  }

  /** The player looked away: let go, and hold the room where it is. */
  private onAway = (): void => {
    const s = this.host.scene();
    if (!s || this.host.frozen()) return;
    this.releaseAll();
    if (!this.host.paused() && !s.done) this.host.pause();
  };

  private t(e: { timeStamp: number }): number {
    const s = this.host.scene();
    if (this.host.paused() && s) return s.now;
    return this.host.toSim(e.timeStamp);
  }

  private native(e: PointerEvent): { x: number; y: number } | null {
    const f = this.host.fit();
    if (!f) return null;
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - f.x) / f.scale, y: (e.clientY - r.top - f.y) / f.scale };
  }

  /** Let go of anything held (a blur, a rotate, a pause). */
  releaseAll(): void {
    const s = this.host.scene();
    if (s && (this.pointerHold !== null || this.keyHold !== null)) this.host.push({ type: 'hold_end', t: s.now });
    this.pointerHold = null;
    this.keyHold = null;
  }

  private onDown = (e: PointerEvent): void => {
    const s = this.host.scene();
    if (!s || this.host.frozen()) return;
    this.host.unlockAudio();
    this.host.doneTyping();
    if (this.host.paused()) {
      this.host.togglePause();
      return;
    }
    const L = this.host.layout();
    const p = this.native(e);
    if (!L || !p) return;
    const t = this.t(e);
    const o = s.options;
    if (o) {
      const i = cellAt(s, L, p.x, p.y);
      if (o.hold) {
        if (i === 0 || inBox(grow(L.photo, L.phone ? 14 : 8), p.x, p.y)) this.hold(e, 'option', t);
      } else if (i >= 0) this.host.push({ type: 'option', index: i, t });
      return;
    }
    if (s.wait && inBox(L.sign, p.x, p.y)) this.hold(e, s.wait.target, t);
  };

  private hold(e: PointerEvent, target: string, t: number): void {
    if (this.pointerHold !== null || this.keyHold !== null) return;
    this.pointerHold = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    this.host.push({ type: 'hold_start', target, t });
  }

  private onUp = (e: PointerEvent): void => {
    if (this.pointerHold !== e.pointerId) return;
    this.pointerHold = null;
    if (this.host.scene()) this.host.push({ type: 'hold_end', t: this.t(e) });
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const s = this.host.scene();
    if (!s || this.host.frozen()) return;
    if (this.host.typing()) {
      // The name field has the keys; Enter or Escape hands them back.
      if (e.code === 'Enter' || e.code === 'Escape' || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.host.doneTyping();
      }
      return;
    }
    if (e.repeat) {
      if (e.code === 'Space') e.preventDefault();
      return;
    }
    this.host.unlockAudio();
    if (e.code === 'Escape') {
      this.releaseAll();
      this.host.togglePause();
      return;
    }
    if (this.host.paused()) return;
    const t = this.t(e);
    const o = s.options;
    const key = KEY_OF[e.code];
    if (o?.hold) {
      if (e.code === 'Space' || key === CELL_KEYS[0]) {
        e.preventDefault();
        this.keyDownHold(e.code, 'option', t);
      }
      return;
    }
    if (o && key) {
      const i = o.cells.findIndex((c) => c.key === key);
      if (i >= 0) this.host.push({ type: 'option', index: i, t });
      return;
    }
    if (s.wait && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) {
      e.preventDefault();
      this.keyDownHold(e.code, s.wait.target, t);
    }
  };

  private keyDownHold(code: string, target: string, t: number): void {
    if (this.pointerHold !== null || this.keyHold !== null) return;
    this.keyHold = code;
    this.host.push({ type: 'hold_start', target, t });
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.keyHold !== e.code) return;
    this.keyHold = null;
    if (this.host.scene()) this.host.push({ type: 'hold_end', t: this.t(e) });
  };
}
