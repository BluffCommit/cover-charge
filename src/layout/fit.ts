// Layout mode and fit. The mode follows aspect, never the user agent.
//   landscape                                -> desktop, native 640 x 360
//   portrait                                 -> phone, native 360 x H (H clamped 640..780)
//   landscape, shortest side < 500, coarse   -> rotate card (paused)

export const DESKTOP_W = 640;
export const DESKTOP_H = 360;
export const PHONE_W = 360;
export const PHONE_H_MIN = 640;
export const PHONE_H_MAX = 780;
export const BAR_COLOR = 0x120d18;

export type Mode = 'desktop' | 'phone' | 'rotate';

export interface Viewport {
  /** Visible CSS px, safe-area insets already removed. */
  w: number;
  h: number;
  coarsePointer: boolean;
  /** Options: integer scaling on desktop. */
  pixelPerfect?: boolean;
}

export interface Fit {
  mode: Mode;
  /** Native canvas size. */
  W: number;
  H: number;
  /** CSS px per native px. */
  scale: number;
  /** Top-left of the native canvas in CSS px (centred, bars outside). */
  x: number;
  y: number;
}

export function modeFor(v: Viewport): Mode {
  if (v.h > v.w) return 'phone';
  if (v.coarsePointer && Math.min(v.w, v.h) < 500) return 'rotate';
  return 'desktop';
}

export function fit(v: Viewport): Fit {
  const mode = modeFor(v);
  if (mode === 'phone') {
    const H = clamp(Math.round((PHONE_W * v.h) / v.w), PHONE_H_MIN, PHONE_H_MAX);
    const scale = Math.min(v.w / PHONE_W, v.h / H);
    return centre(mode, PHONE_W, H, scale, v);
  }
  const W = DESKTOP_W;
  const H = DESKTOP_H;
  let scale = Math.min(v.w / W, v.h / H);
  if (v.pixelPerfect && scale >= 1) {
    const steps = [6, 4, 3, 2, 1];
    scale = steps.find((s) => s <= scale) ?? 1;
  }
  return centre(mode, W, H, scale, v);
}

function centre(mode: Mode, W: number, H: number, scale: number, v: Viewport): Fit {
  return {
    mode,
    W,
    H,
    scale,
    x: Math.round((v.w - W * scale) / 2),
    y: Math.round((v.h - H * scale) / 2),
  };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

// Phone camera stops: the window's left edge in desktop x (the plate is 688
// wide and starts at desktop x = -24). Phone y = desktop y + 12.
export const PHONE_STOPS = { S1: -24, S2: 40, S3: 180, END: 304 } as const;
export type Stop = keyof typeof PHONE_STOPS;
export const PHONE_WINDOW_ROWS = 302;

export function windowLeftFor(focusX: number): number {
  return clamp(Math.round(focusX - PHONE_W / 2), -24, 304);
}
