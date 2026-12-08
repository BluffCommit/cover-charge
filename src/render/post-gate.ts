// When the post chain may run.
//
// The post shader's noise (grain, impasto dabs) hashes pixel coordinates with
// sin(dot(p, ...)), which reaches values far past the half-float range
// (65504). Phone GPUs run `mediump` as 16-bit floats, so at mediump those
// pixels overflow to NaN and draw black. Desktop GPUs run mediump at full
// precision, which is why a desktop browser in a phone-sized window never
// shows it. So the shader always asks for highp, and on a GPU whose fragment
// stage tops out below highp the chain is switched off: the plain pixel art
// is drawn instead of a broken wash.

/** The fragment precision the post shader is compiled at. */
export const POST_FRAGMENT_PRECISION = 'highp' as const;

/** True when the GPU's best fragment precision can run the post shader correctly. */
export function postAllowed(maxFragmentPrecision: string): boolean {
  return maxFragmentPrecision === POST_FRAGMENT_PRECISION;
}
