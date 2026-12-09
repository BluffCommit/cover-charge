// ?diag=1: a corner readout for tester builds. What the device is drawing with, in one
// small block that never takes input.
import type { Fit } from '../layout/fit';
import type { FrameStats } from '../render/frame-watch';

export interface DiagState {
  fx: boolean;
  /** Why the post chain is off, when it is. */
  fxWhy: string;
  tier: string;
  /** Where the tier came from: default, url, saved, auto. */
  tierWhy: string;
  /** The GPU's best fragment precision, and the one the post shader asks for. */
  precision: string;
  postPrecision: string;
  dpr: number;
  fit: Fit | null;
  frames: FrameStats;
}

/** The readout's lines (pure, so it can be tested). */
export function diagLines(d: DiagState): string[] {
  const f = d.fit;
  return [
    `fx ${d.fx ? 'on' : 'off'}${d.fx ? '' : ` (${d.fxWhy})`}`,
    `tier ${d.tier} (${d.tierWhy})`,
    `precision ${d.precision} / post ${d.postPrecision}`,
    `dpr ${Number(d.dpr.toFixed(2))}`,
    f ? `fit ${f.mode} ${f.W}x${f.H} x${f.scale.toFixed(3)}` : 'fit none',
    d.frames.n ? `fps ${d.frames.fps.toFixed(0)}  p95 ${d.frames.p95.toFixed(1)} ms${d.frames.full ? '' : ' (warming)'}` : 'fps --',
  ];
}

export class Diag {
  private el: HTMLPreElement;
  private last = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('pre');
    this.el.id = 'diag';
    parent.appendChild(this.el);
  }

  /** Redraw a few times a second. */
  update(wallMs: number, state: () => DiagState): void {
    if (wallMs - this.last < 250) return;
    this.last = wallMs;
    const text = diagLines(state()).join('\n');
    if (this.el.textContent !== text) this.el.textContent = text;
  }
}
