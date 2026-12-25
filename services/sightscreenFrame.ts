/**
 * Pure sightscreen frame helpers for the metallic truss border and the
 * perforated slat panel (issue #38, Phase 3 slice).
 *
 * No React, no three.js, no DOM. Shared by components/Sightscreen.tsx and
 * scripts/verify-sightscreen.mjs. All distances are in metres. The screen
 * plane is centred on the origin: x = 0 is the screen centre, y = 0 is the
 * vertical centre of the screen.
 */

/** Total width of the sightscreen in metres. */
export const SIGHTS_FRAME_WIDTH_M = 9;

/** Total height of the sightscreen in metres. */
export const SIGHTS_FRAME_HEIGHT_M = 4.5;

/** Thickness of a truss rail or post in metres. */
export const TRUSS_BAR_M = 0.14;

/** Depth of the truss bars in metres. */
export const TRUSS_DEPTH_M = 0.16;

/** Metallic steel-grey colour of the truss bars. */
export const TRUSS_METAL_COLOR = '#8f99a6';

/** Metalness of the truss material, in [0, 1]. */
export const TRUSS_METALNESS = 0.75;

/** Roughness of the truss material, in [0, 1]. */
export const TRUSS_ROUGHNESS = 0.45;

/** Number of horizontal slat lines drawn on the panel texture. */
export const SLAT_ROW_COUNT = 12;

/** Colour of the slat lines drawn on the panel texture. */
export const SLAT_LINE_COLOR = '#d9e1e8';

/** Alpha of the slat lines, in (0, 1]. */
export const SLAT_LINE_ALPHA = 0.5;

/** Width of the panel texture in pixels. */
export const SLAT_TEXTURE_WIDTH = 64;

/** Height of the panel texture in pixels. */
export const SLAT_TEXTURE_HEIGHT = 256;

/** One truss bar on the sightscreen plane. */
export interface TrussBar {
  /** Centre x in the screen plane, metres, 0 at the screen centre. */
  x: number;
  /** Centre y in the screen plane, metres, 0 at the screen centre. */
  y: number;
  widthM: number;
  heightM: number;
}

/**
 * The four truss bars forming the frame, centred on the plane origin: a top
 * rail, a bottom rail spanning the full width, and two posts spanning the
 * inner height between the rails.
 */
export function trussBars(): TrussBar[] {
  const w = SIGHTS_FRAME_WIDTH_M;
  const h = SIGHTS_FRAME_HEIGHT_M;
  const bar = TRUSS_BAR_M;
  return [
    // Top rail.
    { x: 0, y: h / 2 - bar / 2, widthM: w, heightM: bar },
    // Bottom rail.
    { x: 0, y: -(h / 2 - bar / 2), widthM: w, heightM: bar },
    // Left post.
    { x: -(w / 2 - bar / 2), y: 0, widthM: bar, heightM: h - 2 * bar },
    // Right post.
    { x: w / 2 - bar / 2, y: 0, widthM: bar, heightM: h - 2 * bar },
  ];
}

/**
 * Y centres in metres of `count` horizontal slat lines, evenly spread inside
 * the inner panel (height h - 2 * bar), ordered from bottom to top and
 * centred on 0. Any count that is not finite or <= 0 returns an empty list;
 * a fractional count floors to an integer.
 */
export function slatRows(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  const n = Math.floor(count);
  if (n <= 0) {
    return [];
  }
  const innerH = SIGHTS_FRAME_HEIGHT_M - 2 * TRUSS_BAR_M;
  const rows: number[] = [];
  for (let i = 0; i < n; i++) {
    // Symmetric around 0: row i mirrors row n - 1 - i.
    rows.push((innerH * (i - (n - 1) / 2)) / n);
  }
  return rows;
}
