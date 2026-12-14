import { Armature } from 'ossos';
import { Quaternion, Vector3 } from 'three';
import { RIG_BONES } from './avatarRig';
import { REPLAY_DURATION_MS, type GhostBat } from './replayRecorder';
import { CONTACT_S, type Stroke, type StrokeSampler } from './shotAnimation';

export function coachingArmature() {
  const arm = new Armature();
  for (const bone of RIG_BONES) arm.addBone(bone.name, bone.parent, undefined, bone.pos);
  return arm.bind();
}

// Hawk-Eye shows a static trajectory for the entire replay. Put the ideal
// contact key halfway through that window, independent of render cadence.
export function replayClipTime(elapsedMs: number, duration: number) {
  const t = Math.min(2, Math.max(0, 2 * elapsedMs / REPLAY_DURATION_MS));
  return t <= 1 ? t * CONTACT_S : CONTACT_S + (t - 1) * (duration - CONTACT_S);
}

export function coachingStroke(sampler: StrokeSampler, ghost: GhostBat, left: boolean, size: number) {
  if (!ghost.valid || !(size > 0)) return null;
  const height = ghost.sweetY / size;
  const stroke: Stroke = height < 0.22 ? 'defense' : height < 0.72 ? 'cover-drive' : height < 1.05 ? 'pull' : 'hook';
  const hand = left ? 'LeftHand' : 'RightHand';
  const grip = sampler.sample(stroke, CONTACT_S, left).get(hand).world;
  const facePitch = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
  // Fit the contact frame once. Preserve the authored movement on either
  // side of contact, including wrist rotation and the player's blade length.
  const origin = new Vector3(ghost.gripX, ghost.gripY, ghost.gripZ)
    .sub(new Vector3().fromArray(grip.pos).applyQuaternion(facePitch).multiplyScalar(size));
  const batOffset = new Quaternion().fromArray(grip.rot).premultiply(facePitch).invert()
    .multiply(new Quaternion(ghost.qx, ghost.qy, ghost.qz, ghost.qw));
  const duration = sampler.duration(stroke);
  const sample = (elapsedMs: number) => sampler.sample(stroke, replayClipTime(elapsedMs, duration), left);
  return { hand, stroke, origin, batOffset, blade: ghost.bladeLength / size, sample };
}
