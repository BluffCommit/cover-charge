// The post chain's precision gate (src/render/post-gate.ts).
// Phone GPUs run `mediump` as 16-bit floats. The post shader's noise hashes
// pixel coordinates into values past the half-float maximum, so at mediump
// it draws black boxes that sweep with the grain's clock. A desktop browser
// in a phone-sized window can't show this, so these checks guard it instead.
import { describe, expect, it } from 'vitest';
import { POST_FRAGMENT_PRECISION, postAllowed } from '../../src/render/post-gate';

const src = import.meta.glob(['../../src/render/post.ts', '../../src/app/game.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const postSrc = src['../../src/render/post.ts'] as string;
const gameSrc = src['../../src/app/game.ts'] as string;

const HALF_FLOAT_MAX = 65504;

describe('post chain precision', () => {
  it('runs only where the fragment stage has highp', () => {
    expect(POST_FRAGMENT_PRECISION).toBe('highp');
    expect(postAllowed('highp')).toBe(true);
    expect(postAllowed('mediump')).toBe(false);
    expect(postAllowed('lowp')).toBe(false);
  });

  it('needs more than half-float range on a phone screen (why mediump draws black)', () => {
    // The grain hash: dot(px + fract(uTime) * 91, vec2(127.1, 311.7)), px in device pixels.
    // A 390 x 844 CSS-px phone at devicePixelRatio 3 gives a 1170 x 2532 filter area.
    const dot = (x: number, y: number) => 127.1 * x + 311.7 * y;
    expect(dot(1170 + 91, 2532 + 91)).toBeGreaterThan(HALF_FLOAT_MAX);
    // Even a strip a few dozen device pixels tall overflows once the grain clock advances.
    expect(dot(0 + 91, 120 + 91)).toBeGreaterThan(HALF_FLOAT_MAX);
  });

  it('the post shader asks for highp and the game gates the chain on it', () => {
    expect(postSrc).toContain('preferredFragmentPrecision: POST_FRAGMENT_PRECISION');
    expect(gameSrc).toContain('postAllowed(getMaxFragmentPrecision())');
  });
});
