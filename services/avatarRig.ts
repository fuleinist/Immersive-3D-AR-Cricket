/**
 * Rest skeleton of the procedural cricket player (issue #11, phase 2).
 *
 * One source of truth shared by the GLB generator (scripts/build-avatar-glb.mjs)
 * and the runtime (services/ossosCharacter.ts). Bone names follow the Mixamo
 * convention so a later Ossos BipedRig.autoRig() pass can find them. "Left" and
 * "Right" are the MediaPipe sides: Left* bones sit at -X, matching how
 * components/Avatar.tsx maps landmarks 11/13/15/23/25/27 to local space.
 *
 * Rest pose: arms out along +/-X, legs down -Y, spine up +Y, facing +Z, every
 * bone rotation identity. Units are the same metres the landmark pipeline uses
 * before the avatar `size` scale, with the Hips bone at the origin.
 */

export interface RigBone {
  name: string;
  /** Index of the parent bone in RIG_BONES, -1 for the root. */
  parent: number;
  /** Rest translation relative to the parent. */
  pos: [number, number, number];
}

export const RIG_BONES: readonly RigBone[] = [
  { name: 'Hips', parent: -1, pos: [0, 0, 0] },
  { name: 'Spine', parent: 0, pos: [0, 0.15, 0] },
  { name: 'Spine1', parent: 1, pos: [0, 0.2, 0] },
  { name: 'Neck', parent: 2, pos: [0, 0.2, 0] },
  { name: 'Head', parent: 3, pos: [0, 0.2, 0] },
  { name: 'LeftArm', parent: 2, pos: [-0.2, 0.2, 0] },
  { name: 'LeftForeArm', parent: 5, pos: [-0.3, 0, 0] },
  { name: 'LeftHand', parent: 6, pos: [-0.27, 0, 0] },
  { name: 'RightArm', parent: 2, pos: [0.2, 0.2, 0] },
  { name: 'RightForeArm', parent: 8, pos: [0.3, 0, 0] },
  { name: 'RightHand', parent: 9, pos: [0.27, 0, 0] },
  { name: 'LeftUpLeg', parent: 0, pos: [-0.12, 0, 0] },
  { name: 'LeftLeg', parent: 11, pos: [0, -0.45, 0] },
  { name: 'LeftFoot', parent: 12, pos: [0, -0.5, 0] },
  { name: 'RightUpLeg', parent: 0, pos: [0.12, 0, 0] },
  { name: 'RightLeg', parent: 14, pos: [0, -0.45, 0] },
  { name: 'RightFoot', parent: 15, pos: [0, -0.5, 0] },
];

export const RIG_BONE_COUNT = RIG_BONES.length;
