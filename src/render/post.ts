// The post chain: a faded pastel wash over the world, neon that pierces it,
// impasto brushwork, grain and vignette. Text and UI are drawn after it.
// Two builds of one shader: FULL (bloom + three dab fields) and LITE (no bloom
// loop, one dab field) for budget phones.
import { Filter, GlProgram, defaultFilterVert } from 'pixi.js';
import { POST_FRAGMENT_PRECISION } from './post-gate';

export interface PostPreset {
  wash: number;
  /** Extra saturation crush on already-saturated pixels (0 = approved spike look). */
  satCrush: number;
  bloom: number;
  brush: number;
  grain: number;
  tint: [number, number, number];
  shadow: [number, number, number];
}

/** The approved look. */
export const PRESET_SPIKE: PostPreset = {
  wash: 1,
  satCrush: 0,
  bloom: 0.9,
  brush: 1,
  grain: 0.045,
  tint: [1.0, 0.93, 0.84],
  shadow: [0.33, 0.27, 0.42],
};

/** Night grades (greybox values): Tuesday, last call, house lights. */
export const PRESET_TUE: PostPreset = PRESET_SPIKE;
export const PRESET_LASTCALL: PostPreset = {
  ...PRESET_SPIKE,
  wash: 1.08,
  bloom: 0.75,
  tint: [1.0, 0.88, 0.76],
  shadow: [0.36, 0.25, 0.38],
};
export const PRESET_CLOSE: PostPreset = {
  wash: 0.7,
  satCrush: 0.35,
  bloom: 0.25,
  brush: 0.8,
  grain: 0.03,
  tint: [0.97, 1.0, 1.02],
  shadow: [0.42, 0.44, 0.48],
};

export function lerpPreset(a: PostPreset, b: PostPreset, k: number): PostPreset {
  const t = Math.min(1, Math.max(0, k));
  const m = (x: number, y: number) => x + (y - x) * t;
  const v = (x: [number, number, number], y: [number, number, number]): [number, number, number] => [m(x[0], y[0]), m(x[1], y[1]), m(x[2], y[2])];
  return { wash: m(a.wash, b.wash), satCrush: m(a.satCrush, b.satCrush), bloom: m(a.bloom, b.bloom), brush: m(a.brush, b.brush), grain: m(a.grain, b.grain), tint: v(a.tint, b.tint), shadow: v(a.shadow, b.shadow) };
}

export type Tier = 'full' | 'lite';

function fragment(tier: Tier): string {
  const full = tier === 'full';
  return /* glsl */ `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform float uTime;
uniform float uScale;
uniform float uWash;
uniform float uSatCrush;
uniform float uBloom;
uniform float uBrush;
uniform float uGrain;
uniform vec3 uTint;
uniform vec3 uShadow;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
}
float saturation(vec3 c){
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  return (mx - mn) / (mx + 1e-4);
}
float emissive(vec3 c){
  float mx = max(c.r, max(c.g, c.b));
  return smoothstep(0.45, 0.85, saturation(c)) * smoothstep(0.62, 0.97, mx);
}

void main(){
  vec4 src = texture(uTexture, vTextureCoord);
  vec3 col = src.rgb;
  vec2 px = vTextureCoord * uInputSize.xy;
  float e = emissive(col);
  float l = dot(col, vec3(0.299, 0.587, 0.114));

  // Wash. (a) optional crush of saturated paint, (b) desaturate, (c) tint,
  // (d) lift shadows toward dusty violet, (e) flatten contrast. Neon skips it.
  vec3 washed = mix(vec3(l), col, 1.0 - uSatCrush * smoothstep(0.35, 0.9, saturation(col)));
  washed = mix(washed, vec3(l), 0.42 * uWash);
  washed = mix(washed, washed * uTint * 1.08, 0.55 * uWash);
  washed = mix(washed, uShadow, (1.0 - smoothstep(0.0, 0.55, l)) * 0.38 * uWash);
  washed = mix(vec3(0.5), washed, 1.0 - 0.12 * uWash);
  col = mix(washed, col * 1.08, e);
${full ? `
  // Bloom from emissive pixels only (golden-angle disc, 9 native px).
  vec3 glow = vec3(0.0); float wsum = 0.0;
  for (int i = 0; i < 28; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 28.0) * 9.0 * uScale;
    float a = fi * 2.39996;
    vec2 o = vec2(cos(a), sin(a)) * r * uInputSize.zw;
    vec3 s = texture(uTexture, vTextureCoord + o).rgb;
    float w = 1.0 - (fi / 28.0) * 0.7;
    glow += s * emissive(s) * w; wsum += w;
  }
  col += (glow / wsum) * uBloom;` : `
  col += col * e * 0.35 * uBloom;`}

  // Impasto: directional dab fields in native-pixel space, blended by slow noise.
  vec2 p = px / max(uScale, 1.0);
  float relief = 0.0, tone = 0.0, wsum2 = 0.0;
  for (int k = 0; k < ${full ? 3 : 1}; k++) {
    float fk = float(k);
    float ang = 0.35 + fk * 1.05;
    mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 q = R * p / vec2(7.0, 2.4) + fk * 17.3;
    vec2 c = floor(q);
    float rnd = hash(c);
    q.x += rnd;
    c = floor(q); rnd = hash(c + 3.1);
    vec2 f = fract(q) - 0.5;
    float body = smoothstep(0.5, 0.32, abs(f.y)) * smoothstep(0.5, 0.38, abs(f.x));
    float w = pow(vnoise(p * 0.03 + fk * 5.0), 2.0) + 0.05;
    relief += (-f.y * 2.0) * body * w;
    tone += (rnd - 0.5) * body * w;
    wsum2 += w;
  }
  relief /= wsum2; tone /= wsum2;
  float paintMask = (1.0 - e * 0.9) * (0.6 + 0.4 * smoothstep(0.1, 0.6, l));
  col *= 1.0 + (relief * 0.07 + tone * 0.09) * uBrush * paintMask;

  // Grain and vignette.
  col += (hash(px + fract(uTime) * 91.0) - 0.5) * uGrain;
  vec2 uv = vTextureCoord;
  float v = smoothstep(1.15, 0.35, length((uv - 0.5) * vec2(1.0, 0.8)));
  col *= mix(0.78, 1.0, v);

  finalColor = vec4(col, 1.0) * src.a;
}`;
}

export class PostChain {
  readonly filter: Filter;
  readonly tier: Tier;

  constructor(tier: Tier, preset: PostPreset = PRESET_SPIKE) {
    this.tier = tier;
    this.filter = new Filter({
      glProgram: GlProgram.from({
        vertex: defaultFilterVert,
        fragment: fragment(tier),
        name: `cc-post-${tier}`,
        // Never mediump: phones run it as 16-bit floats and the noise overflows to black (post-gate.ts).
        preferredFragmentPrecision: POST_FRAGMENT_PRECISION,
      }),
      resources: {
        ccUniforms: {
          uTime: { value: 0, type: 'f32' },
          uScale: { value: 1, type: 'f32' },
          uWash: { value: preset.wash, type: 'f32' },
          uSatCrush: { value: preset.satCrush, type: 'f32' },
          uBloom: { value: preset.bloom, type: 'f32' },
          uBrush: { value: preset.brush, type: 'f32' },
          uGrain: { value: preset.grain, type: 'f32' },
          uTint: { value: new Float32Array(preset.tint), type: 'vec3<f32>' },
          uShadow: { value: new Float32Array(preset.shadow), type: 'vec3<f32>' },
        },
      },
    });
  }

  private get u(): Record<string, unknown> {
    return (this.filter.resources['ccUniforms'] as { uniforms: Record<string, unknown> }).uniforms;
  }

  setTime(t: number): void {
    this.u['uTime'] = t;
  }

  /** Device px per native px. */
  setScale(s: number): void {
    this.u['uScale'] = s;
  }

  apply(preset: PostPreset): void {
    const u = this.u;
    u['uWash'] = preset.wash;
    u['uSatCrush'] = preset.satCrush;
    u['uBloom'] = preset.bloom;
    u['uBrush'] = preset.brush;
    u['uGrain'] = preset.grain;
    const tint = u['uTint'] as Float32Array;
    const shadow = u['uShadow'] as Float32Array;
    tint.set(preset.tint);
    shadow.set(preset.shadow);
  }
}
