/**
 * Pure cricket ball leather helpers (issue #38, Phase 4 slice).
 *
 * No React, no three.js, no DOM: this module only computes numbers and
 * strings, so scripts/verify-ball-leather.mjs can load it headlessly. The
 * ball albedo is two-tone (polished upper half, scuffed lower half) with a
 * stitched equator seam; the roughness map reuses the same scuff ramp so the
 * polished shine stays visible while the ball spins. The relief helpers below
 * turn the same seam and stitch geometry into a height field and a
 * tangent-space normal map, so the raised seam shows on every ball.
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

/** Height of the raised equator seam band, in [0, 1]. */
export const BALL_SEAM_RELIEF = 0.55;

/** Extra height one stitch adds on top of the seam, in [0, 1]. */
export const BALL_STITCH_RELIEF = 0.35;

/** Scales the height-field slope when building the tangent-space normal. */
export const BALL_NORMAL_STRENGTH = 0.45;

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

/** u centres of the painted stitches, computed once for the relief field. */
const STITCH_U_CENTRES = seamStitchU(BALL_STITCH_COUNT);

/**
 * Surface height at (u, v), in [0, 1]: 0 for flat leather, BALL_SEAM_RELIEF
 * inside the equator seam band (the same rows the albedo paints), and
 * BALL_STITCH_RELIEF more on top of the seam wherever a painted stitch
 * rectangle covers the point, clamped to 1. Non-finite input is 0; u and v
 * are clamped to [0, 1].
 */
export function leatherHeightAt(u: number, v: number): number {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;
  const cu = Math.min(1, Math.max(0, u));
  const cv = Math.min(1, Math.max(0, v));

  // Seam band: BALL_SEAM_BAND_PX tall, centred on v = 0.5 like the albedo.
  let height = 0;
  const seamDy = (cv - 0.5) * BALL_LEATHER_HEIGHT;
  if (Math.abs(seamDy) <= BALL_SEAM_BAND_PX / 2) {
    height = BALL_SEAM_RELIEF;
  }

  // Stitches: the tilted rectangles the albedo paints. Undo the paint
  // transform and test the local offset against the stitch rectangle; inside
  // one, add the stitch relief on top of whatever the seam already gives.
  for (let i = 0; i < STITCH_U_CENTRES.length; i++) {
    const dx = (cu - STITCH_U_CENTRES[i]) * BALL_LEATHER_WIDTH;
    const dy = seamDy;
    const tilt = seamStitchTilt(i);
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    if (
      Math.abs(lx) <= BALL_STITCH_LENGTH_PX / 2 &&
      Math.abs(ly) <= BALL_STITCH_WIDTH_PX / 2
    ) {
      height = Math.min(1, height + BALL_STITCH_RELIEF);
      break;
    }
  }
  return height;
}

/**
 * Tangent-space normal at (u, v): central differences of leatherHeightAt over
 * one texel in u and one texel in v. The one-texel height differences are
 * scaled by BALL_NORMAL_STRENGTH directly - they are not divided by the UV
 * step - and the result is normalised to unit length with a positive z. Flat
 * leather is (0, 0, 1); non-finite input is also (0, 0, 1).
 *
 * v is the image-row coordinate: Ball.tsx paints the atlas top-down and
 * samples v = (y + 0.5) / height, while CanvasTexture's default flipY maps
 * texture +V upward. A raised band's top edge therefore has height increasing
 * with v, and that positive v slope must give a positive green component.
 */
export function leatherNormalAt(
  u: number,
  v: number,
): { x: number; y: number; z: number } {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return { x: 0, y: 0, z: 1 };
  const cu = Math.min(1, Math.max(0, u));
  const cv = Math.min(1, Math.max(0, v));
  const du = 1 / BALL_LEATHER_WIDTH;
  const dv = 1 / BALL_LEATHER_HEIGHT;
  const slopeU =
    (leatherHeightAt(cu + du, cv) - leatherHeightAt(cu - du, cv)) *
    BALL_NORMAL_STRENGTH;
  const slopeV =
    (leatherHeightAt(cu, cv + dv) - leatherHeightAt(cu, cv - dv)) *
    BALL_NORMAL_STRENGTH;
  const x = -slopeU;
  // v is the image-row coordinate (top-down rows) while CanvasTexture's
  // default flipY maps texture +V upward, so a positive height slope in v -
  // the top edge of a raised band - must tilt green positive; -slopeV would
  // engrave the seam instead of embossing it.
  const y = slopeV;
  const z = 1;
  const length = Math.sqrt(x * x + y * y + z * z);
  return { x: x / length, y: y / length, z: z / length };
}
