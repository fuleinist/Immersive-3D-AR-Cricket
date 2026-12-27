/**
 * Sculpted low-poly willow bat - pure geometry and finish maths (issue #38,
 * Phase 4 slice). No renderer, no clock, no randomness: every helper here is
 * a deterministic function of its inputs so the blade silhouette, the spine
 * profile, the wood grain, the sweet-spot scuffs and the roughness can all be
 * unit-checked headlessly, and so two renders of the same bat always agree.
 *
 * Conventions, matching the bat-local frame Avatar.tsx solves in:
 *  - +y runs from the shoulder (t = 0, where the blade meets the grip) to
 *    the toe (t = 1, the tip of the blade);
 *  - +z is the hitting face (softly crowned), -z carries the back spine
 *    ridge;
 *  - u wraps once around the closed cross-section, v runs along the blade
 *    length (v = t).
 */

// ---------------------------------------------------------------------------
// Blade silhouette and spine constants
// ---------------------------------------------------------------------------

/** Blade length in bat-local metres, shoulder (y = 0) to toe (y = length). */
export const BAT_BLADE_LENGTH = 0.8;

/** Widest half-width of the blade, reached across the middle third. */
export const BAT_BLADE_MAX_HALF_WIDTH = 0.065;

/** Deepest half-thickness of the blade, reached at the spine ridge peak. */
export const BAT_BLADE_MAX_HALF_THICKNESS = 0.04;

// ---------------------------------------------------------------------------
// Grip constants (matte rubber, no metal)
// ---------------------------------------------------------------------------

/** Grip length in bat-local metres. */
export const BAT_GRIP_LENGTH = 0.35;

/** Grip radius in bat-local metres. */
export const BAT_GRIP_RADIUS = 0.025;

/** Matte rubber: almost fully rough, zero metalness. */
export const BAT_GRIP_ROUGHNESS = 0.85;
export const BAT_GRIP_METALNESS = 0;

/** Charcoal rubber colour for the grip. */
export const BAT_GRIP_COLOR = '#1f2937';

// ---------------------------------------------------------------------------
// Finish constants (willow albedo, scuffs, stickers, map sizes)
// ---------------------------------------------------------------------------

/** Pale willow base tone. */
export const BAT_WOOD_LIGHT = '#e6c88f';
/** Darker willow grain tone. */
export const BAT_WOOD_DARK = '#b9864a';
/** Red paint transfer left by ball strikes on the sweet spot. */
export const BAT_SCUFF_COLOR = '#b91c1c';
/** Sticker band colours, front to back: paper white, maker blue, badge red.
 *  The last two are the two bands rendered on the blade face. */
export const BAT_STICKER_COLORS = ['#f8fafc', '#1d4ed8', '#dc2626'];

/** Albedo / roughness atlas size in pixels. */
export const BAT_FINISH_WIDTH = 256;
export const BAT_FINISH_HEIGHT = 512;

/** Number of loft sections along the blade (rings of cross-section vertices). */
export const BAT_SECTION_COUNT = 12;

/** Sweet-spot scuff centre in atlas space: a quarter of the way around the
 *  cross-section (the face) and 55% of the way up the blade. */
export const BAT_SCUFF_U = 0.25;
export const BAT_SCUFF_V = 0.55;

// ---------------------------------------------------------------------------
// Small deterministic helpers
// ---------------------------------------------------------------------------

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Ken Perlin's smoothstep, C1-continuous at both ends. */
const smooth = (x: number): number => x * x * (3 - 2 * x);

/** Mix from a to b by t. */
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Integer-lattice hash -> [0, 1). Pure bit mixing: same lattice point always
 * yields the same value, which is what makes the grain deterministic.
 */
const latticeHash = (ix: number, iy: number): number => {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

/**
 * Bilinear value noise over the integer lattice with smoothstep interpolation.
 * Deterministic and bounded to [0, 1].
 */
const valueNoise = (x: number, y: number): number => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smooth(x - xi);
  const fy = smooth(y - yi);
  const a = latticeHash(xi, yi);
  const b = latticeHash(xi + 1, yi);
  const c = latticeHash(xi, yi + 1);
  const d = latticeHash(xi + 1, yi + 1);
  return mix(mix(a, b, fx), mix(c, d, fx), fy);
};

// ---------------------------------------------------------------------------
// Silhouette and spine profiles
// ---------------------------------------------------------------------------

/**
 * Blade half-width at normalised length t: the classic willow silhouette.
 * Narrow at the shoulder (t = 0), swelling to the full half-width by t = 0.45,
 * holding it through t = 0.75, then easing into the slightly narrower toe
 * (t = 1). Non-finite input clamps to 0; finite input outside [0, 1] clamps
 * to the nearest end so callers can never push the loft out of bounds.
 */
export const batHalfWidth = (t: number): number => {
  if (!Number.isFinite(t)) return 0;
  const x = clamp01(t);
  const shoulder = 0.048;
  const toe = 0.052;
  const full = BAT_BLADE_MAX_HALF_WIDTH;
  if (x <= 0.45) return mix(shoulder, full, smooth(x / 0.45));
  if (x >= 0.75) return mix(full, toe, smooth((x - 0.75) / 0.25));
  return full;
};

/**
 * Blade half-thickness at normalised length t: the spine profile. The ridge
 * peaks at BAT_BLADE_MAX_HALF_THICKNESS near t = 0.35 (just behind the sweet
 * spot, where the splice stiffens), and eases down to a thinner shoulder and
 * toe so the profile stays above both ends everywhere between them.
 * Non-finite input clamps to 0; finite input outside [0, 1] clamps to the
 * nearest end.
 */
export const batHalfThickness = (t: number): number => {
  if (!Number.isFinite(t)) return 0;
  const x = clamp01(t);
  const end = 0.03;
  const peak = BAT_BLADE_MAX_HALF_THICKNESS;
  const ridge = 0.35;
  if (x <= ridge) return mix(end, peak, smooth(x / ridge));
  return mix(peak, end, smooth((x - ridge) / (1 - ridge)));
};

// ---------------------------------------------------------------------------
// Finish fields (all deterministic, all bounded)
// ---------------------------------------------------------------------------

/**
 * Willow grain value in [0, 1] at atlas coordinates (u, v). Three octaves of
 * value noise: long vertical streaks (the grain lines themselves, stretched
 * along the blade), a slow mid-frequency variation across both axes, and a
 * fine speckle. Non-finite input returns 0.
 */
export const batWoodValue = (u: number, v: number): number => {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;
  const streak = valueNoise(u * 22, v * 3.5);
  const mid = valueNoise(u * 6 + 17.31, v * 2.5 + 9.17);
  const speckle = valueNoise(u * 61 + 3.71, v * 43 + 5.29);
  return clamp01(0.55 * streak + 0.3 * mid + 0.15 * speckle);
};

/**
 * Red scuff patch strength in [0, 1] around (BAT_SCUFF_U, BAT_SCUFF_V): an
 * elliptical falloff centred on the sweet spot, exactly 0 once the patch
 * radius is left, 1 at its centre. Non-finite input returns 0.
 */
export const batScuffAmount = (u: number, v: number): number => {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;
  const du = (u - BAT_SCUFF_U) / 0.09;
  const dv = (v - BAT_SCUFF_V) / 0.16;
  const d = Math.sqrt(du * du + dv * dv);
  if (d >= 1) return 0;
  const falloff = 1 - d;
  return clamp01(falloff * falloff * (3 - 2 * falloff));
};

/**
 * Willow roughness in [0.44, 0.8]: clean wood sits near 0.45 with a whisper
 * of grain-driven variation, and the scuffed patch climbs toward 0.8 (painted-
 * over ball marks are duller than the oiled blade). Non-finite input falls
 * back to the clean-wood base.
 */
export const batRoughness = (u: number, v: number): number => {
  const grain = batWoodValue(u, v);
  const clean = 0.44 + 0.04 * grain;
  const scuff = batScuffAmount(u, v);
  return clean + (0.8 - clean) * scuff;
};

// ---------------------------------------------------------------------------
// Blade loft
// ---------------------------------------------------------------------------

/**
 * One closed cross-section ring of 8 points, ordered counter-clockwise seen
 * from the toe. The face (+z) is softly crowned through three points; the
 * back (-z) carries the central spine ridge at full depth, flanked by
 * shallower shoulders so the ridge reads as a ridge. Every point stays
 * inside the half-width / half-thickness bounds of the section.
 */
const CROSS_SECTION: ReadonlyArray<readonly [number, number]> = [
  [1.0, 0.0], // right edge
  [0.72, 0.55], // face, right
  [0.0, 0.8], // face crown centre
  [-0.72, 0.55], // face, left
  [-1.0, 0.0], // left edge
  [-0.72, -0.55], // back, left
  [0.0, -1.0], // spine ridge centre (deepest -z)
  [0.72, -0.55], // back, right
];

const SECTION_POINTS = CROSS_SECTION.length;

/**
 * Loft the closed blade: `sections` segments along y from 0 to
 * BAT_BLADE_LENGTH, each ring an 8-point cross-section scaled by
 * batHalfWidth(t) and batHalfThickness(t). A ninth vertex duplicates the seam
 * point of every ring with u = 1 so the atlas wraps cleanly around the back.
 *
 * Returns plain number arrays: positions (xyz), uvs (uv) and triangle indices
 * (two triangles per quad side). Every coordinate is finite and inside the
 * width / thickness bounds.
 */
export interface BatBladeData {
  positions: number[];
  uvs: number[];
  indices: number[];
}

export const buildBatBladeData = (sections: number = BAT_SECTION_COUNT): BatBladeData => {
  const count = Number.isFinite(sections) && sections >= 1 ? Math.floor(sections) : BAT_SECTION_COUNT;
  const rings = count + 1;
  const perRing = SECTION_POINTS + 1; // seam duplicate
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < rings; s++) {
    const t = s / count;
    const y = t * BAT_BLADE_LENGTH;
    const w = batHalfWidth(t);
    const h = batHalfThickness(t);
    for (let k = 0; k < perRing; k++) {
      const pointIndex = k % SECTION_POINTS;
      const [xf, zf] = CROSS_SECTION[pointIndex];
      positions.push(xf * w, y, zf * h);
      uvs.push(k / SECTION_POINTS, t);
    }
  }

  for (let s = 0; s < count; s++) {
    for (let k = 0; k < SECTION_POINTS; k++) {
      const a = s * perRing + k;
      const b = s * perRing + k + 1;
      const c = (s + 1) * perRing + k + 1;
      const d = (s + 1) * perRing + k;
      indices.push(a, b, c, a, c, d);
    }
  }

  return { positions, uvs, indices };
};