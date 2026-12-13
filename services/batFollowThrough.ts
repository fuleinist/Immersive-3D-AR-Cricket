import { Armature, BoneSpring, type Pose } from 'ossos';
import { quat } from 'gl-matrix';

/**
 * Visual-only bat follow-through (issue #11, phase 1: Ossos BoneSpring).
 *
 * The solved bat transform stays rigid (see BatTransformSolver and the swept
 * collider). This module adds a cosmetic rotation about the grip: the blade
 * lags the grip while the bat swings, then overshoots and settles once the
 * swing stops. Ossos' implicit-Euler rotation spring does the work: a 2-bone
 * armature ("grip" -> "blade") whose grip is driven by the solved bat
 * quaternion, and a spring chain on the blade.
 *
 * The output is the blade rotation relative to the grip. The caller applies it
 * to a child group of the bat visual only, so the physics sample is unchanged.
 */

export interface Quat4 { x: number; y: number; z: number; w: number }

/** Spring stiffness (oscillations per second) and damping. Low damping gives a
 *  visible overshoot; 3 Hz keeps the settle under half a second. */
export const FOLLOW_THROUGH_OSC = 3;
export const FOLLOW_THROUGH_DAMP = 0.1;
/** Largest visual offset from the physics blade, in radians (~11.5 deg), so
 *  the drawn bat never strays far from the blade the collider tests. */
export const MAX_OFFSET_RAD = 0.2;
/** Longest step fed to the spring; a stalled frame must not blow it up. */
const MAX_STEP_SECONDS = 1 / 20;

export class BatFollowThrough {
  private readonly pose: Pose;
  private readonly spring: BoneSpring;
  private readonly grip = quat.create();
  private ready = false;

  constructor(bladeLength = 0.82) {
    const arm = new Armature();
    arm.addBone('grip', -1, [0, 0, 0, 1], [0, 0, 0], [1, 1, 1]);
    arm.addBone('blade', 0, [0, 0, 0, 1], [0, 0, 0], [1, 1, 1]);
    arm.bind(undefined, bladeLength);
    this.pose = arm.newPose(true);
    this.spring = new BoneSpring(arm).addRotChain('blade', ['blade'], FOLLOW_THROUGH_OSC, FOLLOW_THROUGH_DAMP);
  }

  /** Drop spring state; the next step() starts at rest on the new grip. */
  reset(): void {
    this.ready = false;
  }

  /**
   * Advance one render frame. `gripQuat` is the solved bat quaternion; the
   * blade offset (relative to the grip) is written to `out` and returned.
   */
  step(gripQuat: Quat4, dtSeconds: number, out: Quat4): Quat4 {
    quat.set(this.grip, gripQuat.x, gripQuat.y, gripQuat.z, gripQuat.w);
    this.pose.setLocalRot('grip', this.grip);
    this.pose.updateWorld(true);

    if (!this.ready) {
      this.spring.setRestPose(this.pose, true);
      this.ready = true;
      return setIdentity(out);
    }
    if (!(dtSeconds > 0)) return setIdentity(out);

    this.spring.updatePose(Math.min(dtSeconds, MAX_STEP_SECONDS), this.pose, false);
    const r = this.pose.bones[1].local.rot;
    return clampAngle(r[0], r[1], r[2], r[3], MAX_OFFSET_RAD, out);
  }
}

const setIdentity = (out: Quat4): Quat4 => {
  out.x = 0; out.y = 0; out.z = 0; out.w = 1;
  return out;
};

/** Write the unit quaternion (x,y,z,w) to `out`, limiting its angle to `max`. */
const clampAngle = (x: number, y: number, z: number, w: number, max: number, out: Quat4): Quat4 => {
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const half = Math.acos(Math.min(1, w));
  if (half * 2 <= max) {
    out.x = x; out.y = y; out.z = z; out.w = w;
    return out;
  }
  const s = Math.sin(half);
  if (s < 1e-6) return setIdentity(out);
  const k = Math.sin(max / 2) / s;
  out.x = x * k; out.y = y * k; out.z = z * k; out.w = Math.cos(max / 2);
  return out;
};
