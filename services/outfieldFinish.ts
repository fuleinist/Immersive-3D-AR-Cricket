/**
 * Pure outfield finish helpers shared by components/CricketGround.tsx and
 * scripts/verify-outfield.mjs: the roughness values behind the mown albedo
 * stripes and the tint of the inner 30-yard circle.
 *
 * Only ground-layout geometry is referenced; there is no framework, DOM, or
 * timer dependency, so the module stays testable headlessly.
 */
import { BOUNDARY_RADIUS, THIRTY_YARD_RADIUS } from './groundLayout';

export const MOW_BAND_M = 5;
export const MOW_PERIOD_M = 10;
export const TURF_BASE_COLOR = '#3a6b35';
export const TURF_BAND_COLOR = '#406f39';
export const TURF_BASE_ROUGHNESS = 0.93;
export const TURF_BAND_ROUGHNESS = 0.86;
export const INNER_CIRCLE_TINT = 'rgba(255, 255, 255, 0.06)';

/**
 * True when the turf row at normalised position v lies inside a mown band.
 * v is wrapped into 0..1 and scaled to metres across the 2 * BOUNDARY_RADIUS
 * sweep, so bands land at 0..5 m, 10..15 m, ... exactly like the albedo paint
 * loop in surfaceMap.
 */
export function mownBandAt(v: number): boolean {
  const w = ((v % 1) + 1) % 1;
  const metres = w * 2 * BOUNDARY_RADIUS;
  return (metres % MOW_PERIOD_M) < MOW_BAND_M;
}

/** Roughness for the turf row at normalised position v: mown bands read
 * slightly shinier than the base turf. */
export function turfRoughnessAt(v: number): number {
  return mownBandAt(v) ? TURF_BAND_ROUGHNESS : TURF_BASE_ROUGHNESS;
}

/** Semi-axes in pixels of the inner 30-yard circle tint for a canvas of the
 * given size; the turf canvas spans the full 2 * BOUNDARY_RADIUS field. */
export function innerCircleRadiiPx(width: number, height: number): { rx: number; ry: number } {
  const f = THIRTY_YARD_RADIUS / BOUNDARY_RADIUS;
  return { rx: (width / 2) * f, ry: (height / 2) * f };
}
