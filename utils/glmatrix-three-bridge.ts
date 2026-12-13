import type * as THREE from 'three';
import type { Pose } from 'ossos';

/**
 * Copy an Ossos pose into Three.js bones (issue #11, phase 2).
 *
 * Both skeletons share the same hierarchy, so each bone takes the local
 * rotation and position of its Ossos twin and Three.js does the skinning on
 * the GPU. `bones` must be in the same order as the Ossos armature (the glTF
 * skin joint order). Allocation free.
 */
export function syncPoseToBones(pose: Pose, bones: readonly THREE.Bone[]): void {
  for (let i = 0; i < bones.length; i++) {
    const { rot, pos } = pose.bones[i].local;
    bones[i].quaternion.set(rot[0], rot[1], rot[2], rot[3]);
    bones[i].position.set(pos[0], pos[1], pos[2]);
  }
}
