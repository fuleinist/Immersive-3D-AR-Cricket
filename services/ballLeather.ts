/**
 * Pure cricket ball leather helpers (issue #38, Phase 4 slice).
 *
 * No React, no three.js, no DOM: this module only computes numbers and
 * strings, so scripts/verify-ball-leather.mjs can load it headlessly. The
 * ball albedo is two-tone (polished upper half, scuffed lower half) with a
 * stitched equator seam; the roughness map reuses the same scuff ramp so the
 * polished shine stays visible while the ball spins.
 */

/** Width of the leather albedo canvas in pixels. */
export const BALL_LEATHER_WIDTH = 256;

/** Height of the leather albedo canvas in pixels. */
export const BALL_LEATHER_HEIGHT = 128;

/** Base polished leather colour. */
export const BALL_LEATHER_COLOR = '#b91c1c';

/** Scuffed leather colour for the lower half of the ball. */
export const BALL_LEATHER_SCUFF_COLOR = '#7f1616';

/** Colour of the raised equator seam band. */
export const BALL_SEAM_COLOR = '#f2e8d5';

/** Height of the seam band in pixels. */
export const BALL_SEAM_BAND_PX = 6;

/** Colour of the individual stitches. */
export const BALL_STITCH_COLOR = '#e3d7bd';

/** Number of stitches around the equator seam. */
export const BALL_STITCH_COUNT = 48;

/** Length of one stitch in pixels. */
export const BALL_STITCH_LENGTH_PX = 11;

/** Width of one stitch in pixels. */
export const BALL_STITCH_WIDTH_PX = 4;

/** Lean of a stitch in radians; even stitches lean one way, odd the other. */
export const BALL_STITCH_TILT_RAD = 0.45;

/** Roughness of the polished upper half, in [0, 1]. */
export const BALL_ROUGHNESS_SHINY = 0.25;

/** Roughness of the scuffed lower half, in [0, 1]. */
export const BALL_ROUGHNESS_SCUFFED = 0.78;

/** v where the scuff ramp starts (the equator sits at v = 0.5). */
export const BALL_SCUFF_START_V = 0.44;

/** v where the scuff ramp ends. */
export const BALL_SCUFF_END_V = 0.56;

/**
 * Smoothstep scuff amount for a v coordinate: 0 at or below the ramp start,
 * 1 at or above the ramp end, 0.5 at v = 0.5. Non-finite input is 0.
 */
export function scuffAmount(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const clamped = Math.min(1, Math.max(0, v));
  const t = Math.min(
    1,
    Math.max(0, (clamped - BALL_SCUFF_START_V) / (BALL_SCUFF_END_V - BALL_SCUFF_START_V)),
  );
  return t * t * (3 - 2 * t);
}

/** Roughness for a v coordinate: shiny at the polished end, scuffed at the other. */
export function leatherRoughness(v: number): number {
  return BALL_ROUGHNESS_SHINY + (BALL_ROUGHNESS_SCUFFED - BALL_ROUGHNESS_SHINY) * scuffAmount(v);
}

/**
 * u centres of `count` stitches spread along the equator seam. Counts that
 * are not finite or not positive give []; fractional counts floor.
 */
export function seamStitchU(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const n = Math.floor(count);
  const centres: number[] = [];
  for (let i = 0; i < n; i++) {
    centres.push((i + 0.5) / n);
  }
  return centres;
}

/** Stitch lean: even indices lean one way, odd indices the other. */
export function seamStitchTilt(index: number): number {
  return index % 2 === 0 ? -BALL_STITCH_TILT_RAD : BALL_STITCH_TILT_RAD;
}
