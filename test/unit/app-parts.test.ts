// The app's pure parts: the frame-time watch behind the automatic lite tier, the save, and
// the ?diag=1 readout's lines.
import { describe, expect, it } from 'vitest';
import bundleJson from '../../content-dist/bundle.json';
import { BundleSchema } from '../../src/content-runtime/schema';
import { FrameWatch, HITCH_MS } from '../../src/render/frame-watch';
import { diagLines, type DiagState } from '../../src/app/diag';
import { SAVE_VERSION, parseSave, saveFromScene, saveWithNight, type Save } from '../../src/app/save';

const bundle = BundleSchema.parse(bundleJson);

describe('frame watch: full to lite on p95 over the line for a whole window', () => {
  const perf = bundle.tuning.perf;
  const feed = (w: FrameWatch, ms: number, seconds: number) => {
    for (let t = 0; t < seconds * 1000; t += ms) w.push(ms);
  };

  it('reads its line from tuning: p95 over 20 ms across 3 s', () => {
    expect(perf).toEqual({ p95Ms: 20, windowS: 3 });
  });

  it('a device at 60 fps is never slow', () => {
    const w = new FrameWatch(perf.p95Ms, perf.windowS);
    feed(w, 16.7, 10);
    expect(w.stats().full).toBe(true);
    expect(w.stats().fps).toBeCloseTo(59.9, 0);
    expect(w.slow()).toBe(false);
  });

  it('a device at 30 fps is slow once the window is full, not before', () => {
    const w = new FrameWatch(perf.p95Ms, perf.windowS);
    feed(w, 33.3, 2.5);
    expect(w.stats().full).toBe(false);
    expect(w.slow()).toBe(false);
    feed(w, 33.3, 1);
    expect(w.slow()).toBe(true);
    expect(w.stats().p95).toBeCloseTo(33.3, 6);
  });

  it('a few long frames are not a slow device; more than one in twenty is', () => {
    const w = new FrameWatch(perf.p95Ms, perf.windowS);
    for (let i = 0; i < 400; i++) w.push(i % 50 === 0 ? 40 : 16.7);
    expect(w.slow()).toBe(false);
    const v = new FrameWatch(perf.p95Ms, perf.windowS);
    for (let i = 0; i < 400; i++) v.push(i % 10 === 0 ? 40 : 16.7);
    expect(v.slow()).toBe(true);
  });

  it('forgets old frames: a device that recovers is not slow', () => {
    const w = new FrameWatch(perf.p95Ms, perf.windowS);
    feed(w, 40, 4);
    expect(w.slow()).toBe(true);
    feed(w, 16.7, 4);
    expect(w.slow()).toBe(false);
  });

  it('leaves out hitches (a hidden tab, a pause) and nonsense', () => {
    const w = new FrameWatch(perf.p95Ms, perf.windowS);
    feed(w, 16.7, 4);
    for (const ms of [HITCH_MS + 1, 5000, 0, -3, Number.NaN]) w.push(ms);
    expect(w.stats().p95).toBeCloseTo(16.7, 6);
    w.reset();
    expect(w.stats()).toEqual({ n: 0, fps: 0, p95: 0, full: false });
    expect(w.slow()).toBe(false);
  });
});

describe('the save', () => {
  const save: Save = saveFromScene({ knot: 'k', name: 'Ana', f: true, background: 'watcher', flags: { a: true }, events: ['e1'], crumbs: [] }, 'abcd1234');

  it('keeps who the bartender is and what the prologue left', () => {
    expect(save).toMatchObject({ v: SAVE_VERSION, content: 'abcd1234', player: { name: 'Ana', f: true, background: 'watcher' }, flags: { a: true }, events: ['e1'], seen: ['k'], nights: {} });
    expect(parseSave(JSON.stringify(save))).toEqual(save);
  });

  it('files a night without changing what the night starts from (a replay starts the same)', () => {
    const after = saveWithNight(save, { night: 'n1', flags: { a: true, served: true, grade: 'good' }, crumbs: ['c1'], notes: [], report: { t1: { who: 'x' } }, slip: 'ok' });
    expect(after.flags).toEqual({ a: true });
    expect(after.nights['n1']).toEqual({ flags: { a: true, served: true, grade: 'good' }, crumbs: ['c1'], report: { t1: { who: 'x' } } });
    const again = saveWithNight(after, { night: 'n1', flags: { a: true }, crumbs: [], notes: [], report: { t1: { who: 'none' } }, slip: null });
    expect(again.nights['n1']?.report).toEqual({ t1: { who: 'none' } });
    expect(parseSave(JSON.stringify(again))).toEqual(again);
  });

  it('treats anything else as no save', () => {
    for (const raw of [null, '', 'not json', '[]', '{}', JSON.stringify({ ...save, v: 99 }), JSON.stringify({ ...save, player: { name: '', f: true } }), JSON.stringify({ ...save, player: { name: 'A' } })]) {
      expect(parseSave(raw)).toBeNull();
    }
    // Stray values are dropped, not trusted.
    const odd = parseSave(JSON.stringify({ ...save, flags: { a: true, b: { x: 1 }, c: null }, events: ['e1', 4], nights: { n1: { flags: 3, crumbs: 'x', report: { t: { who: 5 } } } } }));
    expect(odd?.flags).toEqual({ a: true });
    expect(odd?.events).toEqual(['e1']);
    expect(odd?.nights).toEqual({ n1: { flags: {}, crumbs: [], report: {} } });
  });
});

describe('the diag readout', () => {
  const base: DiagState = {
    fx: true, fxWhy: 'url', tier: 'full', tierWhy: 'default', precision: 'highp', postPrecision: 'highp', dpr: 3,
    fit: { mode: 'phone', W: 360, H: 664, scale: 1.0833333, x: 0, y: 0 },
    frames: { n: 180, fps: 59.94, p95: 17.04, full: true },
  };

  it('says fx, tier, precision, DPR, fit and fps, one to a line', () => {
    expect(diagLines(base)).toEqual(['fx on', 'tier full (default)', 'precision highp / post highp', 'dpr 3', 'fit phone 360x664 x1.083', 'fps 60  p95 17.0 ms']);
  });

  it('says why the post chain is off, where the tier came from, and when it is still measuring', () => {
    const lines = diagLines({ ...base, fx: false, fxWhy: 'no highp', tier: 'lite', tierWhy: 'auto', precision: 'mediump', dpr: 2.625, fit: null, frames: { n: 12, fps: 31.2, p95: 41, full: false } });
    expect(lines).toEqual(['fx off (no highp)', 'tier lite (auto)', 'precision mediump / post highp', 'dpr 2.63', 'fit none', 'fps 31  p95 41.0 ms (warming)']);
    expect(diagLines({ ...base, frames: { n: 0, fps: 0, p95: 0, full: false } })[5]).toBe('fps --');
  });
});
