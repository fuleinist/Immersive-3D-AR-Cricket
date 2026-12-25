/**
 * Pure pitch-wear helpers for the footmark wear patches and the chalk crease
 * texture (issue #38, Phase 3 slice).
 *
 * No React, no three.js, no DOM. Shared by components/CricketGround.tsx and
 * scripts/verify-pitch-wear.mjs. All distances are in metres. The pitch long
 * axis runs along z, centred on the origin; the popping creases sit at
 * z = +/-PITCH_WEAR_CREASE_Z_M and everything here mirrors about z = 0.
 */

/** Length of the pitch strip in metres. */
export const PITCH_WEAR_LENGTH_M = 20.12;

/** Width of the pitch strip in metres. */
export const PITCH_WEAR_WIDTH_M = 3.05;

/** Z of each popping crease in metres. */
export const PITCH_WEAR_CREASE_Z_M = 8.84;

/** X offset of the guard wear patch in metres. */
export const GUARD_WEAR_X_M = 0.55;

/** Radius of the guard wear patch in metres. */
export const GUARD_WEAR_RADIUS_M = 0.32;

/** X offset of the bowler landing wear patch in metres. */
export const BOWLER_WEAR_X_M = 0.22;

/** Radius of the bowler landing wear patch in metres. */
export const BOWLER_WEAR_RADIUS_M = 0.4;

/** X offset of the follow-through wear patch in metres. */
export const FOLLOW_THROUGH_X_M = -0.35;

/** Distance of the follow-through patch from the popping crease in metres. */
export const FOLLOW_THROUGH_Z_M = 1.6;

/** Radius of the follow-through wear patch in metres. */
export const FOLLOW_THROUGH_RADIUS_M = 0.55;

/** Opacity ceiling of the guard wear patch. */
export const GUARD_WEAR_STRENGTH = 1;

/** Opacity ceiling of the bowler landing wear patch. */
export const BOWLER_WEAR_STRENGTH = 0.8;

/** Opacity ceiling of the follow-through wear patch. */
export const FOLLOW_THROUGH_STRENGTH = 0.55;

/** Base colour of the chalk crease texture. */
export const CHALK_BASE_COLOR = '#f2f0e8';

/** Colour of the chalk speck grains. */
export const CHALK_SPECKLE_COLOR = '#cfc9b8';

/** Width of the chalk texture in pixels. */
export const CHALK_TEXTURE_WIDTH = 128;

/** Height of the chalk texture in pixels. */
export const CHALK_TEXTURE_HEIGHT = 32;

/** How far the bowler landing patch sits beyond the popping crease (m). */
const BOWLER_WEAR_BEYOND_M = 0.75;

/** Seed of the deterministic chalk speck generator. */
const SPECK_SEED = 0x9e3779b9;

/** Smallest and largest chalk speck radius, as a fraction of the texture
 *  height. */
const SPECK_RADIUS_MIN = 0.008;
const SPECK_RADIUS_MAX = 0.02;

/** Smallest and largest chalk speck alpha. */
const SPECK_ALPHA_MIN = 0.12;
const SPECK_ALPHA_MAX = 0.3;

/** One kind of footmark wear on the pitch surface. */
export type PitchWearKind = 'guard' | 'bowler' | 'follow-through';

/** One elliptical footmark wear patch in pitch coordinates (metres). */
export interface PitchWearPatch {
  kind: PitchWearKind;
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  strength: number;
}

/** One grain of chalk in the crease texture, u and v in [0, 1). */
export interface ChalkSpeck {
  u: number;
  v: number;
  radius: number;
  alpha: number;
}

/**
 * The six footmark wear patches: guard, bowler landing and follow-through at
 * both ends, mirrored about z = 0. A fresh array is built on every call.
 */
export function pitchWearPatches(): PitchWearPatch[] {
  const patches: PitchWearPatch[] = [];
  for (const sign of [1, -1]) {
    patches.push(
      {
        kind: 'guard',
        x: GUARD_WEAR_X_M,
        z: sign * PITCH_WEAR_CREASE_Z_M,
        radiusX: GUARD_WEAR_RADIUS_M,
        radiusZ: GUARD_WEAR_RADIUS_M,
        strength: GUARD_WEAR_STRENGTH,
      },
      {
        kind: 'bowler',
        x: BOWLER_WEAR_X_M,
        // The landing foot touches down just beyond the crease, towards the
        // stumps, but still inside the pitch.
        z: sign * (PITCH_WEAR_CREASE_Z_M + BOWLER_WEAR_BEYOND_M),
        radiusX: BOWLER_WEAR_RADIUS_M,
        radiusZ: BOWLER_WEAR_RADIUS_M,
        strength: BOWLER_WEAR_STRENGTH,
      },
      {
        kind: 'follow-through',
        x: FOLLOW_THROUGH_X_M,
        // The bowler runs towards the batting end, crosses the crease, and
        // follows through on the centre side. Placing it beyond the crease
        // would push the patch off the pitch.
        z: sign * (PITCH_WEAR_CREASE_Z_M - FOLLOW_THROUGH_Z_M),
        radiusX: FOLLOW_THROUGH_RADIUS_M,
        radiusZ: FOLLOW_THROUGH_RADIUS_M,
        strength: FOLLOW_THROUGH_STRENGTH,
      },
    );
  }
  return patches;
}

/**
 * Radial falloff of one wear patch. Strength is clamped into [0, 1]. A
 * non-finite radial gives 0; a radial at or beyond 1 gives 0; a radial at or
 * below 0 counts as the patch centre. The result is always in [0, 1].
 */
export function wearAlpha(strength: number, radial: number): number {
  const s = Math.min(1, Math.max(0, strength));
  if (!Number.isFinite(radial) || radial >= 1) return 0;
  const r = Math.max(0, radial);
  return Math.round(s * Math.pow(1 - r, 1.5) * 1e6) / 1e6;
}

/** Deterministic xorshift32 stream; the same seed always gives the same
 *  values. */
function speckRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

/**
 * Deterministic pseudo-random chalk grains for the crease texture. Any
 * non-positive or non-finite count gives an empty list. Calling with the same
 * count twice gives deep-equal results.
 */
export function chalkSpeckles(count: number): ChalkSpeck[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const rand = speckRandom(SPECK_SEED);
  const specks: ChalkSpeck[] = [];
  for (let i = 0; i < count; i++) {
    specks.push({
      u: rand(),
      v: rand(),
      radius: SPECK_RADIUS_MIN + rand() * (SPECK_RADIUS_MAX - SPECK_RADIUS_MIN),
      alpha: SPECK_ALPHA_MIN + rand() * (SPECK_ALPHA_MAX - SPECK_ALPHA_MIN),
    });
  }
  return specks;
}