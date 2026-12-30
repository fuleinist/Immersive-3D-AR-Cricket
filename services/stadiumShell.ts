/**
 * Pure stadium shell helpers for the low-poly rim wall and the four
 * floodlight towers (issue #38, Phase 3 slice).
 *
 * No React, no three.js, no DOM. Shared by components/StadiumShell.tsx and
 * scripts/verify-stadium-shell.mjs. All distances are in metres. The stadium
 * is centred on the origin: the rim wall is a cone frustum around (0, 0) and
 * the floodlight towers stand on the four diagonals outside the boundary.
 */

/** Radius of the rim wall top edge in metres. */
export const STADIUM_RIM_RADIUS_M = 84;

/** Radius of the rim wall ground edge in metres. */
export const STADIUM_RIM_BASE_RADIUS_M = 78;

/** Height of the rim wall in metres. */
export const STADIUM_RIM_HEIGHT_M = 3.2;

/** Colour of the rim wall. */
export const STADIUM_RIM_COLOR = '#1e2a33';

/** Roughness of the rim wall material, in [0, 1]. */
export const STADIUM_RIM_ROUGHNESS = 0.95;

/** Number of seating tiers above the rim wall. */
export const STADIUM_STAND_TIERS = 3;
/** Inner radius of the first stand tier in metres: the rim wall top edge. */
export const STADIUM_STAND_START_RADIUS_M = 84;
/** Radial run of one seating tier in metres. */
export const STADIUM_STAND_DEPTH_M = 2.4;
/** Vertical rise of one seating tier in metres. */
export const STADIUM_STAND_RISE_M = 1.5;
/** Height of the bottom of the first stand tier in metres: the rim wall top. */
export const STADIUM_STAND_BASE_Y_M = 3.2;
/** Colour of the stand seating surface. */
export const STADIUM_STAND_COLOR = '#26333f';
/** Roughness of the stand material, in [0, 1]. */
export const STADIUM_STAND_ROUGHNESS = 0.92;
/** Radial segments of a stand ring. */
export const STADIUM_STAND_SEGMENTS = 48;

/** One seating tier: a sloped ring behind the rim wall. */
export interface StandTier {
  index: number;
  innerRadiusM: number;
  outerRadiusM: number;
  baseYM: number;
  topYM: number;
}

/** The stand tiers, bottom to top. Tier i starts where tier i-1 ends. */
export function stadiumStandTiers(): StandTier[] {
  const tiers: StandTier[] = [];
  for (let i = 0; i < STADIUM_STAND_TIERS; i++) {
    const innerRadiusM = STADIUM_STAND_START_RADIUS_M + i * STADIUM_STAND_DEPTH_M;
    const baseYM = STADIUM_STAND_BASE_Y_M + i * STADIUM_STAND_RISE_M;
    tiers.push({
      index: i,
      innerRadiusM,
      outerRadiusM: innerRadiusM + STADIUM_STAND_DEPTH_M,
      baseYM,
      topYM: baseYM + STADIUM_STAND_RISE_M,
    });
  }
  return tiers;
}

/** Number of floodlight towers around the stadium. */
export const FLOODLIGHT_COUNT = 4;

/** Distance of each tower from the stadium centre in metres. */
export const FLOODLIGHT_RADIUS_M = 86;

/** Height of the floodlight pole in metres. */
export const FLOODLIGHT_POLE_HEIGHT_M = 24;

/** Radius of the pole foot in metres. */
export const FLOODLIGHT_POLE_RADIUS_M = 0.28;

/** Colour of the pole. */
export const FLOODLIGHT_POLE_COLOR = '#2f3a45';

/** Width of the lamp head box in metres. */
export const FLOODLIGHT_HEAD_WIDTH_M = 5.5;

/** Height of the lamp head box in metres. */
export const FLOODLIGHT_HEAD_HEIGHT_M = 2.6;

/** Depth of the lamp head box in metres. */
export const FLOODLIGHT_HEAD_DEPTH_M = 0.35;

/** Colour of the lamp head box. */
export const FLOODLIGHT_HEAD_COLOR = '#39434f';

/** Colour of the lamps on the head. */
export const FLOODLIGHT_LAMP_COLOR = '#f4f8ff';

/** Number of lamp rows on the head. */
export const FLOODLIGHT_LAMP_ROWS = 2;

/** Number of lamp columns on the head. */
export const FLOODLIGHT_LAMP_COLS = 4;

/** Width of one lamp in metres. */
export const FLOODLIGHT_LAMP_WIDTH_M = 0.9;

/** Height of one lamp in metres. */
export const FLOODLIGHT_LAMP_HEIGHT_M = 0.55;

/** Margin kept between the lamps and the head edges in metres. */
export const FLOODLIGHT_LAMP_MARGIN_M = 0.35;

/** Lamp emissive intensity in the daylight preset. */
export const FLOODLIGHT_LAMP_GLOW_DAYLIGHT = 0.35;

/** Lamp emissive intensity in the golden-hour preset. */
export const FLOODLIGHT_LAMP_GLOW_GOLDEN = 1.1;

/** Lamp emissive intensity in the night preset. */
export const FLOODLIGHT_LAMP_GLOW_NIGHT = 3.0;

/** The lighting presets the lamp glow keys off. */
export type StadiumLightingMode = 'daylight' | 'golden' | 'night';

/** One floodlight tower: a yaw on the XZ plane plus its world position. */
export interface FloodlightTower {
  /** Radians, standard XZ polar angle. */
  yaw: number;
  /** Metres. */
  x: number;
  /** Metres. */
  z: number;
}

/** One lamp centre inside the head plane, relative to the head centre. */
export interface LampOffset {
  /** Local offset in the head plane, metres, 0 at the head centre. */
  x: number;
  y: number;
}

/**
 * The four towers on the diagonals: yaw PI/4, 3PI/4, 5PI/4 and 7PI/4, placed
 * on the FLOODLIGHT_RADIUS_M circle around the origin.
 */
export function floodlightTowers(): FloodlightTower[] {
  const towers: FloodlightTower[] = [];
  for (let i = 0; i < FLOODLIGHT_COUNT; i++) {
    const yaw = (Math.PI / 4) * (1 + 2 * i);
    towers.push({
      yaw,
      x: FLOODLIGHT_RADIUS_M * Math.cos(yaw),
      z: FLOODLIGHT_RADIUS_M * Math.sin(yaw),
    });
  }
  return towers;
}

/**
 * Lamp centres in metres for a cols x rows grid inside the head rectangle.
 * Row-major from the bottom row to the top row, left to right: x spreads
 * across the usable width (head width minus the margin on both sides) and y
 * across the usable height. A single column (or row) sits at 0 on that axis.
 * Any count that is not finite or <= 0 returns an empty list; a fractional
 * count floors to an integer.
 */
export function floodlightLamps(cols: number, rows: number): LampOffset[] {
  const nCols = normaliseCount(cols);
  const nRows = normaliseCount(rows);
  if (nCols <= 0 || nRows <= 0) {
    return [];
  }
  const usableW = FLOODLIGHT_HEAD_WIDTH_M - 2 * FLOODLIGHT_LAMP_MARGIN_M;
  const usableH = FLOODLIGHT_HEAD_HEIGHT_M - 2 * FLOODLIGHT_LAMP_MARGIN_M;
  const lamps: LampOffset[] = [];
  for (let r = 0; r < nRows; r++) {
    // Row-major, bottom row first: y mirrors row nRows - 1 - r about 0.
    const y = nRows === 1 ? 0 : (usableH * (r - (nRows - 1) / 2)) / nRows;
    for (let c = 0; c < nCols; c++) {
      // Column c mirrors column nCols - 1 - c about 0.
      const x = nCols === 1 ? 0 : (usableW * (c - (nCols - 1) / 2)) / nCols;
      lamps.push({ x, y });
    }
  }
  return lamps;
}

/** The lamp emissive intensity for a lighting mode; unknown modes get daylight. */
export function floodlightLampGlow(mode: StadiumLightingMode): number {
  if (mode === 'night') {
    return FLOODLIGHT_LAMP_GLOW_NIGHT;
  }
  if (mode === 'golden') {
    return FLOODLIGHT_LAMP_GLOW_GOLDEN;
  }
  return FLOODLIGHT_LAMP_GLOW_DAYLIGHT;
}

/** Floors a lamp count to a usable integer; anything invalid reads as 0. */
function normaliseCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) {
    return 0;
  }
  return Math.floor(count);
}