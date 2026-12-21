/**
 * Pitch-impact feedback for issue #38 (Phase 5 slice: bounce dust puff and turf
 * skid decal). Pure: no React, no three, no DOM and no clock. The renderer
 * passes the elapsed time in and reads the state out.
 */

/** Downward ball speed at the first pitch contact must exceed this (m/s) for any puff. */
export const BOUNCE_DUST_MIN_MPS = 1.5;
/** At or above this downward speed the puff is at full size. */
export const BOUNCE_DUST_FULL_MPS = 8;
/** Lifetime of the dust puff (ms). */
export const BOUNCE_DUST_MS = 420;
/** Number of instanced dust particles in one puff. */
export const BOUNCE_DUST_PARTICLES = 10;
/** Largest horizontal spread of one particle at full strength (m). */
export const BOUNCE_DUST_SPREAD_M = 0.32;
/** Highest rise of one particle at full strength (m). */
export const BOUNCE_DUST_RISE_M = 0.18;
/** Particle half-size at the bounce, at zero and full strength (m). */
export const BOUNCE_DUST_MIN_SIZE_M = 0.012;
export const BOUNCE_DUST_MAX_SIZE_M = 0.035;
/** Lifetime of the turf skid decal (ms). */
export const BOUNCE_SKID_MS = 1200;
/** Skid decal length at the lightest and heaviest impacts (m). */
export const BOUNCE_SKID_MIN_M = 0.18;
export const BOUNCE_SKID_MAX_M = 0.6;
/** Skid decal half-width (m). */
export const BOUNCE_SKID_WIDTH_M = 0.09;
/** Skid decal opacity at elapsed 0 for a full-strength impact. */
export const BOUNCE_SKID_PEAK_OPACITY = 0.45;

/** One particle of the puff, relative to the bounce point. */
export interface DustParticle {
  x: number;
  y: number;
  z: number;
  size: number;
  opacity: number;
}

/** One bounce event: contact point, downward impact speed and start time. */
export interface BounceImpact {
  x: number;
  z: number;
  speed: number;
  startMs: number;
}

export const createDustParticle = (): DustParticle => ({ x: 0, y: 0, z: 0, size: 0, opacity: 0 });

/** 0 at or below BOUNCE_DUST_MIN_MPS, linear to 1 at BOUNCE_DUST_FULL_MPS, clamped above. */
export const bounceDustStrength = (impactSpeed: number): number => {
  if (!Number.isFinite(impactSpeed)) return 0;
  if (impactSpeed <= BOUNCE_DUST_MIN_MPS) return 0;
  return Math.min(1, (impactSpeed - BOUNCE_DUST_MIN_MPS) / (BOUNCE_DUST_FULL_MPS - BOUNCE_DUST_MIN_MPS));
};

const GOLDEN_ANGLE = 2.399963229728653;

/**
 * Writes particle `index` for a puff of `strength` at `elapsedMs` into out.
 * Returns false (and zeroes out) when the puff is spent: strength <= 0, index
 * out of range, or elapsedMs outside [0, BOUNCE_DUST_MS).
 */
export const dustParticle = (
  index: number,
  strength: number,
  elapsedMs: number,
  out: DustParticle,
): boolean => {
  const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0;
  const valid = s > 0
    && Number.isInteger(index) && index >= 0 && index < BOUNCE_DUST_PARTICLES
    && Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < BOUNCE_DUST_MS;
  if (!valid) {
    out.x = 0; out.y = 0; out.z = 0; out.size = 0; out.opacity = 0;
    return false;
  }
  const t = elapsedMs / BOUNCE_DUST_MS;
  const ease = 1 - (1 - t) * (1 - t);
  const angle = index * GOLDEN_ANGLE;
  const radius = BOUNCE_DUST_SPREAD_M * s * ease * (0.6 + 0.4 * ((index * 0.618) % 1));
  out.x = Math.cos(angle) * radius;
  out.z = Math.sin(angle) * radius;
  const rise = BOUNCE_DUST_RISE_M * s * (0.6 + 0.4 * ((index % 3) / 2));
  out.y = 4 * rise * t * (1 - t);
  out.size = (BOUNCE_DUST_MIN_SIZE_M + s * (BOUNCE_DUST_MAX_SIZE_M - BOUNCE_DUST_MIN_SIZE_M)) * (1 - 0.75 * t);
  out.opacity = s * (1 - t);
  return true;
};

/** 0 at or below the speed floor; otherwise MIN + strength * (MAX - MIN). */
export const skidDecalLength = (impactSpeed: number): number => {
  const s = bounceDustStrength(impactSpeed);
  if (s <= 0) return 0;
  return BOUNCE_SKID_MIN_M + s * (BOUNCE_SKID_MAX_M - BOUNCE_SKID_MIN_M);
};

/** Peak opacity at elapsed 0 for the impact speed, linear fade to 0 at BOUNCE_SKID_MS. */
export const skidDecalOpacity = (impactSpeed: number, elapsedMs: number): number => {
  const s = bounceDustStrength(impactSpeed);
  if (s <= 0) return 0;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= BOUNCE_SKID_MS) return 0;
  return BOUNCE_SKID_PEAK_OPACITY * s * (1 - elapsedMs / BOUNCE_SKID_MS);
};