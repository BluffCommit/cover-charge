// Fixed-step simulation clock. The sim advances in 1/120 s ticks with at most
// eight catch-up ticks per frame. Input is judged on timestamps, never frames.

export const TICK_HZ = 120;
export const TICK = 1 / TICK_HZ;
export const MAX_CATCHUP = 8;

export class SimClock {
  /** Simulation seconds elapsed (pauses with the world). */
  simTime = 0;
  /** Sim time at the last processed tick. */
  private simAtLastTick = 0;
  /** Wall-clock seconds at the last processed tick. */
  private wallAtLastTick: number | null = null;
  private accumulator = 0;
  timescale = 1;
  paused = false;

  /** `start` is the sim's own clock at creation (a night opens before zero, under the intro card). */
  constructor(start = 0) {
    this.simTime = start;
    this.simAtLastTick = start;
  }

  /**
   * Advance by a wall-clock frame. Returns how many fixed ticks to run.
   * `wallNow` is in seconds (for example performance.now() / 1000).
   */
  frame(wallNow: number): number {
    if (this.wallAtLastTick === null || this.paused) {
      this.wallAtLastTick = wallNow;
      return 0;
    }
    this.accumulator += (wallNow - this.wallAtLastTick) * this.timescale;
    this.wallAtLastTick = wallNow;
    let ticks = Math.floor(this.accumulator / TICK);
    if (ticks > MAX_CATCHUP) {
      ticks = MAX_CATCHUP;
      this.accumulator = 0; // drop the backlog rather than spiral
    } else {
      this.accumulator -= ticks * TICK;
    }
    return ticks;
  }

  /** Called once per fixed tick after the sim has stepped. */
  tick(): void {
    this.simTime += TICK;
    this.simAtLastTick = this.simTime;
  }

  /** Convert an input event's wall timestamp (seconds) to sim time. */
  toSim(wallStamp: number): number {
    if (this.wallAtLastTick === null) return this.simTime;
    return this.simAtLastTick + (wallStamp - this.wallAtLastTick) * this.timescale;
  }
}
