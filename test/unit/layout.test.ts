import { describe, expect, it } from 'vitest';
import { fit, modeFor, windowLeftFor } from '../../src/layout/fit';

describe('layout mode', () => {
  it('follows aspect', () => {
    expect(modeFor({ w: 1920, h: 950, coarsePointer: false })).toBe('desktop');
    expect(modeFor({ w: 390, h: 664, coarsePointer: true })).toBe('phone');
    expect(modeFor({ w: 844, h: 390, coarsePointer: true })).toBe('rotate');
    // A short desktop window with a mouse never gets the rotate card.
    expect(modeFor({ w: 800, h: 400, coarsePointer: false })).toBe('desktop');
    // A landscape tablet gets the desktop layout.
    expect(modeFor({ w: 1024, h: 768, coarsePointer: true })).toBe('desktop');
  });
});

describe('fit', () => {
  it('fills a 1080p browser tab with a fractional scale', () => {
    const f = fit({ w: 1920, h: 950, coarsePointer: false });
    expect(f.scale).toBeCloseTo(2.6389, 3);
  });
  it('uses integer steps when pixel-perfect is on', () => {
    expect(fit({ w: 1920, h: 950, coarsePointer: false, pixelPerfect: true }).scale).toBe(2);
  });
  it('matches the art doc phone examples', () => {
    const safari = fit({ w: 390, h: 664, coarsePointer: true });
    expect(safari.H).toBe(640);
    expect(safari.scale).toBeCloseTo(1.0375, 4);
    expect(safari.x).toBe(8);
    const tablet = fit({ w: 768, h: 1024, coarsePointer: true });
    expect(tablet.H).toBe(640);
    expect(tablet.scale).toBeCloseTo(1.6, 6);
  });
  it('grows H on tall phones up to 780', () => {
    expect(fit({ w: 390, h: 844, coarsePointer: true }).H).toBe(779);
    expect(fit({ w: 360, h: 900, coarsePointer: true }).H).toBe(780);
  });
  it('clamps the phone window on the plate', () => {
    expect(windowLeftFor(0)).toBe(-24);
    expect(windowLeftFor(220)).toBe(40);
    expect(windowLeftFor(1000)).toBe(304);
  });
});
