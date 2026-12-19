/**
 * Contact-feedback models for issue #38 (Phase 5 slice: camera shake and
 * contact flash on middled shots).
 *
 * Pure: no React, no three, no DOM and no clock. The renderer passes the time
 * in and reads the state out, so the exact same code drives components/Scene.tsx
 * and the headless harness in scripts/verify-contact-feedback.mjs.
 *
 * Three behaviours live here:
 *  - contactFeedbackStrength maps the existing sweet-spot quality (0.35..1 from
 *    services/shotPhysics.ts) to a 0..1 feedback scale, zero at or below the
 *    middled threshold, so an edge snick gets nothing and a clean middle gets
 *    the full effect.
 *  - flashIntensity decays that scale to zero across the flash window.
 *  - ContactShakeGate runs a short deterministic micro shake: a fixed vector
 *    oscillation whose amplitude is bounded by CONTACT_SHAKE_MAX_M and decays
 *    to zero, so two runs with the same inputs produce identical offsets.
 */

/** Contact quality at or below this produces no feedback at all. */
export const CONTACT_QUALITY_MIN = 0.7;

/** Length of the camera-shake window (ms). */
export const CONTACT_SHAKE_MS = 180;

/** Largest camera translation the shake may write, in metres. */
export const CONTACT_SHAKE_MAX_M = 0.035;

/** Length of the contact-flash window (ms). */
export const CONTACT_FLASH_MS = 140;

/** Oscillation of the shake vector: radians per millisecond of elapsed time. */
const SHAKE_OMEGA_PER_MS = 0.15;

export interface ShakeOffset {
  x: number;
  y: number;
  z: number;
}

/**
 * Feedback strength for a contact quality. Zero for non-finite input and at or
 * below CONTACT_QUALITY_MIN, then linear from 0 at the threshold to 1 at
 * quality 1, clamped at 1 above.
 */
export const contactFeedbackStrength = (quality: number): number => {
  if (!Number.isFinite(quality)) return 0;
  if (quality <= CONTACT_QUALITY_MIN) return 0;
  return Math.min(1, (quality - CONTACT_QUALITY_MIN) / (1 - CONTACT_QUALITY_MIN));
};

/**
 * Flash intensity at `elapsedMs` after contact: the feedback strength fading
 * linearly to zero across CONTACT_FLASH_MS. Zero when the contact was not
 * middled, or when elapsedMs is non-finite, negative, or at/after the window.
 */
export const flashIntensity = (quality: number, elapsedMs: number): number => {
  const strength = contactFeedbackStrength(quality);
  if (strength <= 0) return 0;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= CONTACT_FLASH_MS) return 0;
  return strength * (1 - elapsedMs / CONTACT_FLASH_MS);
};

/**
 * One contact-shake window. `begin` arms it, `advance` writes the frame's
 * camera offset into a preallocated target and reports whether the shake is
 * live, and `consumeEnded` reports the single frame after the shake ended so
 * the caller can restore the base pose once.
 */
export class ContactShakeGate {
  private active = false;
  private startMs = 0;
  private strength = 0;
  private ended = false;

  /** Arms the shake. Returns whether it armed. */
  begin(quality: number, nowMs: number): boolean {
    this.strength = contactFeedbackStrength(quality);
    this.ended = false;
    this.active = this.strength > 0 && Number.isFinite(nowMs);
    this.startMs = this.active ? nowMs : 0;
    return this.active;
  }

  get isActive(): boolean {
    return this.active;
  }

  /**
   * Writes this frame's offset into `out` and returns whether the shake is
   * still active. When inactive the target is zeroed and false is returned.
   * While active the amplitude is
   * CONTACT_SHAKE_MAX_M * strength * (1 - elapsed / CONTACT_SHAKE_MS), so the
   * vector magnitude never exceeds CONTACT_SHAKE_MAX_M. At or past the window
   * the offset is zero, the gate deactivates and the one-shot end flag is set.
   */
  advance(nowMs: number, out: ShakeOffset): boolean {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    if (!this.active) return false;

    const now = Number.isFinite(nowMs) ? nowMs : this.startMs;
    const elapsed = Math.max(0, now - this.startMs);
    if (elapsed >= CONTACT_SHAKE_MS) {
      this.active = false;
      this.ended = true;
      return false;
    }

    const amp = CONTACT_SHAKE_MAX_M * this.strength * (1 - elapsed / CONTACT_SHAKE_MS);
    const phase = elapsed * SHAKE_OMEGA_PER_MS;
    out.x = amp * Math.cos(phase);
    out.y = amp * Math.sin(phase);
    out.z = 0;
    return true;
  }

  /** True on the first call after an active shake ended, and false after that. */
  consumeEnded(): boolean {
    if (!this.ended) return false;
    this.ended = false;
    return true;
  }

  reset(): void {
    this.active = false;
    this.startMs = 0;
    this.strength = 0;
    this.ended = false;
  }
}