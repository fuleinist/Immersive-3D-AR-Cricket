import type { Armature, Pose } from 'ossos';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RIG_BONES } from './avatarRig';
import { disposeModel } from '../utils/disposeModel';

/** ?skin=player selects public/avatars/player.glb, never a URL or arbitrary path. */
export function readyPlayerMeUrl(search: string): string | null {
  const skins = new URLSearchParams(search).getAll('skin');
  if (skins.length !== 1) return null;
  const match = /^([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})(?:\.glb)?$/.exec(skins[0]);
  return match ? `/avatars/${match[1]}.glb` : null;
}

export interface AvatarModel {
  scene: THREE.Group;
  sync(pose: Pose): void;
  dispose(): void;
}

// Reject dependent files before GLTFLoader resolves buffers or images.
// Embedded texture bufferViews are loaded via object URLs created by Three.
function localLoader() {
  const manager = new THREE.LoadingManager().setURLModifier(url => {
    if (!url.startsWith('blob:')) throw new Error('External avatar resource');
    return url;
  });
  return new GLTFLoader(manager).register(({ json }) => {
    for (const resource of [...json.buffers, ...(json.images ?? [])]) {
      if ('uri' in resource) throw new Error('Avatar must be self-contained');
    }
    return { name: 'LocalAvatar' };
  });
}

const position = (bone: THREE.Bone) => bone.getWorldPosition(new THREE.Vector3());
const rotation = (node: THREE.Object3D) => node.getWorldQuaternion(new THREE.Quaternion());

/** Bind before attaching the custom skin to any transformed scene parent. */
function bind(model: THREE.Group, arm: Armature): AvatarModel {
  const bones = new Map<string, THREE.Bone>();
  model.updateMatrixWorld(true);
  model.traverse(node => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.frustumCulled = false;
    }
    if (node instanceof THREE.SkinnedMesh) {
      for (const bone of node.skeleton.bones) bones.set(bone.name.replace(/^mixamorig[:_]?/i, ''), bone);
    }
  });
  const get = (name: string) => {
    const bone = bones.get(name);
    if (!bone) throw new Error(`Missing avatar bone: ${name}`);
    return bone;
  };

  // Match the landmark rig's Left = -X convention without mirroring the mesh.
  const swap = position(get('LeftUpLeg')).x > position(get('RightUpLeg')).x;
  const targets = RIG_BONES.map(({ name }) => get(swap
    ? name.replace(/^(Left|Right)/, side => side === 'Left' ? 'Right' : 'Left')
    : name));
  const rest = targets.map(position);
  const mapped = new Set<THREE.Object3D>(targets);
  const corrections = targets.map(() => new THREE.Quaternion());
  let sourceLegs = 0, targetLegs = 0;
  for (const [i, { name, parent, pos }] of RIG_BONES.entries()) {
    let ancestor = targets[i].parent;
    while (ancestor && !mapped.has(ancestor)) ancestor = ancestor.parent;
    if (ancestor !== (targets[parent] ?? null)) throw new Error(`Invalid avatar hierarchy: ${name}`);
    if (!/^(Left|Right)(ForeArm|Hand|Leg|Foot)$/.test(name)) continue;
    const from = rest[i].clone().sub(rest[parent]);
    const to = new THREE.Vector3(...pos);
    if (!(from.lengthSq() > 1e-10)) throw new Error(`Invalid avatar segment: ${name}`);
    if (/(Leg|Foot)$/.test(name)) {
      sourceLegs += to.length();
      targetLegs += from.length();
    }
    corrections[parent].setFromUnitVectors(from.normalize(), to.normalize());
  }

  // Convert A-pose to T-pose in world space. The animated parent's rotation
  // cancels in local space, leaving two constant factors around each local
  // rotation. Unmapped clavicles, twist bones and fingers stay at rest.
  const links = RIG_BONES.flatMap(({ name, parent }, i) => {
    if (/(Hand|Foot)$/.test(name)) return [];
    const target = targets[i];
    const index = arm.names.get(name);
    if (!target.parent || index === undefined) throw new Error(`Invalid bone: ${name}`);
    const before = rotation(target.parent).invert();
    if (parent >= 0) before.multiply(corrections[parent].clone().invert());
    const after = corrections[i].clone().multiply(rotation(target));
    return [{ target, index, before, after }];
  });
  const scale = sourceLegs / targetLegs;
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid avatar scale');
  const offset = model.position.clone().sub(rest[0]).multiplyScalar(scale);
  model.scale.multiplyScalar(scale);
  const scene = new THREE.Group();
  scene.add(model);
  return {
    scene,
    sync(pose) {
      const hips = pose.bones[links[0].index].local.pos;
      model.position.fromArray(hips).add(offset);
      for (const { target, index, before, after } of links) {
        target.quaternion.fromArray(pose.bones[index].local.rot).premultiply(before).multiply(after);
      }
    },
    dispose: () => disposeModel(model),
  };
}

/** The local skin only replaces the presentation mesh, not the tracking rig. */
export async function loadReadyPlayerMe(search: string, arm: Armature, signal?: AbortSignal): Promise<AvatarModel | null> {
  const url = readyPlayerMeUrl(search);
  if (!url || signal?.aborted) return null;
  let model: THREE.Group | undefined;
  try {
    const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal });
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    const header = new DataView(data);
    if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
        header.getUint32(8, true) !== data.byteLength) return null;
    model = (await localLoader().parseAsync(data, '')).scene;
    if (!signal?.aborted) return bind(model, arm);
  } catch {
    // An incompatible optional skin must never disable the bundled avatar.
  }
  if (model) disposeModel(model);
  return null;
}
