/**
 * Pure turned-wood finish helpers for the stumps (issue #38, Phase 4 slice).
 *
 * No React, no three.js, no DOM: this module only computes numbers and
 * strings, so scripts/verify-stumps-finish.mjs can load it headlessly. The
 * stump albedo is pale turned wood with vertical grain strokes and a subtle
 * broadcast sponsor band; the roughness map reuses the same grain value so
 * the finish reads as matte timber under the stadium lights.
 */

/** Width of the stump finish canvas in pixels. */
export const STUMP_FINISH_WIDTH = 128;

/** Height of the stump finish canvas in pixels. */
export const STUMP_FINISH_HEIGHT = 512;

/** Base pale turned-wood colour. */
export const STUMP_WOOD_LIGHT = '#ead9b8';

/** Darker grain colour drawn over the base coat. */
export const STUMP_WOOD_DARK = '#b89462';

/** Broadcast band colour painted around the upper-middle of the stump. */
export const STUMP_BAND_COLOR = '#1e3a8a';

/** Sponsor text colour on the band. */
export const STUMP_BAND_TEXT_COLOR = '#f8fafc';

/** Subtle sponsor wordmark repeated on the band. */
export const STUMP_SPONSOR_TEXT = 'AR CRICKET';

/** Number of vertical grain strokes painted on the albedo. */
export const STUMP_GRAIN_LINES = 28;

/** v where the sponsor band starts (v runs top to bottom of the canvas). */
export const STUMP_BAND_START_V = 0.68;

/** v where the sponsor band ends. */
export const STUMP_BAND_END_V = 0.82;

/** Lower roughness bound, in [0, 1]. */
export const STUMP_ROUGHNESS_MIN = 0.52;

/** Upper roughness bound, in [0, 1]. */
export const STUMP_ROUGHNESS_MAX = 0.86;

/**
 * Deterministic grain value in [0, 1] for a (u, v) coordinate on the stump.
 * Lathe-turned grain runs vertically, so the value varies mainly across u,
 * with the streak pattern slowly warped as v climbs the stump. Non-finite
 * input is 0.
 */
export function woodGrainValue(u: number, v: number): number {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;

  // Fast streaks across u, slowly warped along the lathe axis.
  const warp = Math.sin(v * 2.7) * 0.9;
  const streak = 0.5 + 0.5 * Math.sin(u * 94.2 + warp + 0.6 * Math.sin(v * 11.3));
  // A slow modulation along v keeps the grain from looking flat.
  const slow = 0.5 + 0.5 * Math.sin(v * 4.1 + 0.8 * Math.cos(u * 3.7));

  const value = 0.68 * streak + 0.32 * slow;
  return Math.min(1, Math.max(0, value));
}

/** Roughness for a (u, v) coordinate: grain-driven between the two bounds. */
export function stumpRoughness(u: number, v: number): number {
  return STUMP_ROUGHNESS_MIN + (STUMP_ROUGHNESS_MAX - STUMP_ROUGHNESS_MIN) * woodGrainValue(u, v);
}

/** True only for a finite v at or inside the sponsor band range. */
export function inSponsorBand(v: number): boolean {
  if (!Number.isFinite(v)) return false;
  return v >= STUMP_BAND_START_V && v <= STUMP_BAND_END_V;
}

/**
 * u centres of `count` sponsor text marks spread evenly around the stump.
 * Counts that are not finite or not positive give []; fractional counts floor.
 */
export function sponsorMarkU(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const n = Math.floor(count);
  const centres: number[] = [];
  for (let i = 0; i < n; i++) {
    centres.push((i + 0.5) / n);
  }
  return centres;
}
