import { describe, expect, it } from 'vitest';
import { Rng, hash32, streamRng } from '../../src/sim/rng';
import { SimClock, MAX_CATCHUP, TICK } from '../../src/sim/time';
import { timeLine, isCaptured, renderCaptured, blankFor, LEAD } from '../../src/sim/listen';
import { judgePour, drinkQuality, COUNT_SEC } from '../../src/sim/pour';

describe('rng', () => {
  it('is deterministic per seed and stream', () => {
    const a = streamRng(7, 1, 2, 'arrivals');
    const b = streamRng(7, 1, 2, 'arrivals');
    const c = streamRng(7, 1, 2, 'orders');
    const seqA = Array.from({ length: 5 }, () => a.nextU32());
    expect(Array.from({ length: 5 }, () => b.nextU32())).toEqual(seqA);
    expect(Array.from({ length: 5 }, () => c.nextU32())).not.toEqual(seqA);
  });
  it('stays in range', () => {
    const r = new Rng(hash32('range'));
    for (let i = 0; i < 1000; i++) {
      const n = r.int(1, 3);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(3);
      expect(r.next()).toBeLessThan(1);
    }
  });
});

describe('clock', () => {
  it('runs the same number of ticks per wall second at 30, 60 and 144 fps', () => {
    for (const fps of [30, 60, 144]) {
      const clock = new SimClock();
      let ticks = 0;
      for (let f = 0; f <= fps; f++) ticks += clock.frame(f / fps);
      expect(Math.abs(ticks - 120)).toBeLessThanOrEqual(1);
    }
  });
  it('caps catch-up after a long stall', () => {
    const clock = new SimClock();
    clock.frame(0);
    expect(clock.frame(5)).toBe(MAX_CATCHUP);
  });
  it('maps input timestamps between ticks', () => {
    const clock = new SimClock();
    clock.frame(0);
    const n = clock.frame(0.5);
    for (let i = 0; i < n; i++) clock.tick();
    expect(clock.toSim(0.5 + 0.004)).toBeCloseTo(n * TICK + 0.004, 6);
  });
  it('reads the sim time it was started at (a night opens below zero)', () => {
    const clock = new SimClock(-2);
    clock.frame(10);
    expect(clock.toSim(10)).toBeCloseTo(-2, 6);
    const n = clock.frame(10.25);
    for (let i = 0; i < n; i++) clock.tick();
    expect(clock.toSim(10.25)).toBeCloseTo(-2 + n * TICK, 6);
  });
});

describe('pour judging is frame-rate independent', () => {
  it('judges on timestamps, so the same hold grades the same at any fps', () => {
    const spec = { counts: 5, perfectHalf: 0.06 };
    for (const fps of [30, 60, 144]) {
      // A press and release whose timestamps fall between frames.
      const press = 1 + 0.3 / fps;
      const release = press + 5 * COUNT_SEC + 0.05;
      expect(judgePour(spec, release - press).grade).toBe('perfect');
    }
  });
  it('grades bands and rush', () => {
    const spec = { counts: 5, perfectHalf: 0.06 };
    expect(judgePour(spec, 1.5).grade).toBe('perfect');
    expect(judgePour(spec, 1.6).grade).toBe('good');
    expect(judgePour(spec, 1.8).grade).toBe('miss');
    expect(judgePour(spec, 1.0 + 0.05, true).grade).toBe('good');
    expect(judgePour(spec, 1.0 + 0.05, true, true).grade).toBe('perfect');
    expect(judgePour({ ...spec, fill: true }, 1.6).grade).toBe('perfect');
  });
  it('combines steps into drink quality', () => {
    expect(drinkQuality(['perfect', 'perfect'], true)).toBe('perfect');
    expect(drinkQuality(['perfect', 'good'], true)).toBe('good');
    expect(drinkQuality(['miss', 'good'], true)).toBe('sloppy');
    expect(drinkQuality(['miss', 'miss', 'miss'], true)).toBe('wrong');
    expect(drinkQuality(['perfect'], false)).toBe('wrong');
  });
});

describe('listen capture', () => {
  const words = timeLine('Whose car gets the back row, Thursdays?', 10);
  it('lays words on a timeline with pauses', () => {
    expect(words).toHaveLength(7);
    const comma = words[6]!;
    const prev = words[5]!;
    expect(comma.start - prev.end).toBeCloseTo(0.15, 6);
  });
  it('needs the hold to lead the midpoint', () => {
    const w = words[0]!;
    expect(isCaptured(w, [{ from: w.mid - LEAD, to: null }])).toBe(true);
    expect(isCaptured(w, [{ from: w.mid - LEAD + 0.01, to: null }])).toBe(false);
    expect(isCaptured(w, [{ from: w.start - 1, to: w.mid - 0.01 }])).toBe(false);
  });
  it('renders blanks of the same width and keeps punctuation', () => {
    expect(blankFor('row,')).toBe('___,');
    expect(blankFor('Thursdays?')).toBe('_________?');
    const half = [{ from: 0, to: words[2]!.mid }];
    expect(renderCaptured(words, half)).toBe('Whose car gets ___ ____ ___, _________?');
  });
});
