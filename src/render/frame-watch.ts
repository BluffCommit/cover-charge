// Frame-time watch for the post chain's tier. Pure: the app feeds it each frame's length and
// asks whether the device is holding frame rate. A device is slow when the 95th percentile
// frame over the last `windowS` seconds of drawn frames is longer than `p95Ms`. Frames after
// a pause, a hidden tab or a resize are hitches, not load, and are left out.

export interface FrameStats {
  /** Frames in the window. */
  n: number;
  fps: number;
  p95: number;
  /** True once the window is full. */
  full: boolean;
}

/** Longer than this is a hitch (a hidden tab, a pause), not a frame. */
export const HITCH_MS = 250;

export class FrameWatch {
  readonly p95Ms: number;
  readonly windowMs: number;
  private frames: number[] = [];
  private sum = 0;
  private everFull = false;

  constructor(p95Ms: number, windowS: number) {
    this.p95Ms = p95Ms;
    this.windowMs = windowS * 1000;
  }

  /** Add one frame's length in ms. */
  push(ms: number): void {
    if (!(ms > 0) || ms > HITCH_MS) return;
    this.frames.push(ms);
    this.sum += ms;
    // Keep the shortest tail that still covers the window.
    while (this.frames.length > 1 && this.sum - (this.frames[0] as number) >= this.windowMs) {
      this.sum -= this.frames.shift() as number;
      this.everFull = true;
    }
  }

  reset(): void {
    this.frames = [];
    this.sum = 0;
    this.everFull = false;
  }

  stats(): FrameStats {
    const n = this.frames.length;
    if (!n) return { n: 0, fps: 0, p95: 0, full: false };
    const sorted = [...this.frames].sort((a, b) => a - b);
    const p95 = sorted[Math.min(n - 1, Math.ceil(n * 0.95) - 1)] as number;
    return { n, fps: (1000 * n) / this.sum, p95, full: this.everFull || this.sum >= this.windowMs };
  }

  /** The window is full and its 95th percentile frame is over the line. */
  slow(): boolean {
    const s = this.stats();
    return s.full && s.p95 > this.p95Ms;
  }
}
