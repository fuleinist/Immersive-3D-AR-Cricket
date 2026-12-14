import { Armature, Gltf2, Pose, SkinMTX } from 'ossos';
import { quat, vec3, mat3 } from 'gl-matrix';
import { RIG_BONES } from './avatarRig';
import { IkPoseMapper } from './ikPoseMapper';

/**
 * Skinned avatar driver (issue #11).
 *
 * Reads the rig out of public/models/cricket-player.glb with Ossos, then poses
 * it from the same smoothed joint positions components/Avatar.tsx already builds
 * from the MediaPipe landmarks. The analytical pose is the starting point for
 * landmark IK and remains available for comparison via `?avatar=gltf&ik=off`.
 *
 * Torso and hips take a full frame (up from pelvis to shoulders, side from the
 * hip or shoulder line), so a side-on batting stance keeps its twist. Each limb
 * bone swings from its parent's frame by the shortest arc, so the limb follows
 * the landmark without a roll flip. IK then targets wrists and ankles while
 * keeping the same rest lengths.
 */

export interface Vec3Like { x: number; y: number; z: number }

/** Smoothed joints in avatar space (landmarks already multiplied by `size`). */
export interface AvatarJoints {
  nose: Vec3Like;
  lShoulder: Vec3Like; rShoulder: Vec3Like;
  lElbow: Vec3Like; rElbow: Vec3Like;
  lWrist: Vec3Like; rWrist: Vec3Like;
  lHip: Vec3Like; rHip: Vec3Like;
  lKnee: Vec3Like; rKnee: Vec3Like;
  lAnkle: Vec3Like; rAnkle: Vec3Like;
}

/** The skinned avatar is opt-in: `?avatar=gltf`. */
export const isSkinnedAvatarEnabled = (search: string): boolean =>
  new URLSearchParams(search).get('avatar') === 'gltf';

/** Split a binary glTF into its JSON and BIN chunks. */
export const parseGlb = (buf: ArrayBuffer): { json: any; bin: ArrayBuffer } => {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  let json: any = null;
  let bin: ArrayBuffer = new ArrayBuffer(0);
  for (let at = 12; at + 8 <= buf.byteLength;) {
    const len = dv.getUint32(at, true);
    const type = dv.getUint32(at + 4, true);
    const body = buf.slice(at + 8, at + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942) bin = body;
    at += 8 + len;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin };
};

/** Shorter than this (metres) a landmark segment has no usable direction. */
const MIN_SEGMENT = 1e-4;

const REST_LEFT = vec3.fromValues(-1, 0, 0);
const REST_RIGHT = vec3.fromValues(1, 0, 0);
const REST_DOWN = vec3.fromValues(0, -1, 0);

type Limb = {
  bone: number;
  parent: number; // bone index whose world rotation this swing is relative to
  rest: vec3;
  from: keyof AvatarJoints;
  to: keyof AvatarJoints;
};

export class OssosCharacter {
  readonly arm: Armature;
  readonly pose: Pose;
  private readonly i: Record<string, number> = {};
  private readonly limbs: Limb[];
  private readonly world: quat[];
  private readonly local: quat[];
  private readonly ik?: IkPoseMapper;
  private warnedAboutIK = false;
  private readonly t = {
    a: vec3.create(), b: vec3.create(), up: vec3.create(), side: vec3.create(),
    midHip: vec3.create(), midShoulder: vec3.create(), restWorld: vec3.create(),
    swing: quat.create(), basis: mat3.create(), conj: quat.create(),
    hipsRot: quat.create(), chestRot: quat.create(),
  };

  static fromGlb(buf: ArrayBuffer, search?: string): OssosCharacter {
    const { json, bin } = parseGlb(buf);
    return OssosCharacter.fromGltf(new Gltf2(json, bin), search);
  }

  static fromGltf(
    gltf: Pick<Gltf2, 'getSkin'>,
    search = typeof window === 'undefined' ? '' : window.location.search,
  ): OssosCharacter {
    const skin = gltf.getSkin();
    if (!skin) throw new Error('GLB has no skin');
    const arm = new Armature();
    for (const j of skin.joints) {
      arm.addBone(
        j.name ?? '',
        j.parentIndex ?? -1,
        (j.rotation ?? [0, 0, 0, 1]) as unknown as quat,
        (j.position ?? [0, 0, 0]) as unknown as vec3,
        (j.scale ?? [1, 1, 1]) as unknown as vec3,
      );
    }
    arm.bind(SkinMTX, 0.07);
    const useIK = isSkinnedAvatarEnabled(search) && new URLSearchParams(search).get('ik') !== 'off';
    return new OssosCharacter(arm, useIK);
  }

  private constructor(arm: Armature, useIK: boolean) {
    this.arm = arm;
    for (const { name } of RIG_BONES) {
      const idx = arm.names.get(name);
      if (idx === undefined) throw new Error(`Rig is missing bone "${name}"`);
      this.i[name] = idx;
    }
    this.pose = arm.newPose(true);
    this.world = arm.bones.map(() => quat.create());
    this.local = arm.bones.map(() => quat.create());

    const limb = (side: 'Left' | 'Right', rest: vec3, upper: string, lower: string, parent: string,
      a: keyof AvatarJoints, b: keyof AvatarJoints, c: keyof AvatarJoints): Limb[] => [
      { bone: this.i[side + upper], parent: this.i[parent], rest, from: a, to: b },
      { bone: this.i[side + lower], parent: this.i[side + upper], rest, from: b, to: c },
    ];
    this.limbs = [
      ...limb('Left', REST_LEFT, 'Arm', 'ForeArm', 'Spine1', 'lShoulder', 'lElbow', 'lWrist'),
      ...limb('Right', REST_RIGHT, 'Arm', 'ForeArm', 'Spine1', 'rShoulder', 'rElbow', 'rWrist'),
      ...limb('Left', REST_DOWN, 'UpLeg', 'Leg', 'Hips', 'lHip', 'lKnee', 'lAnkle'),
      ...limb('Right', REST_DOWN, 'UpLeg', 'Leg', 'Hips', 'rHip', 'rKnee', 'rAnkle'),
    ];
    if (useIK) {
      try {
        this.ik = new IkPoseMapper(arm, this.pose);
      } catch (error) {
        console.warn('Could not bind avatar IK; using analytical pose', error);
      }
    }
  }

  /**
   * Pose the rig from this frame's joints. `scale` is the avatar size: the
   * joints are in scaled space while the rig is at unit scale. Returns false and
   * leaves the last good pose untouched when any joint is not finite or a
   * segment has no length. Rebuild every local rotation before solving IK so
   * callers can blend the published pose without feedback into the next frame.
   */
  update(j: AvatarJoints, scale: number): boolean {
    if (!(scale > 0) || !Number.isFinite(scale) || !allFinite(j)) return false;
    const { a, b, up, side, midHip, midShoulder, swing, conj, hipsRot, chestRot } = this.t;

    set(midHip, j.lHip, j.rHip);
    set(midShoulder, j.lShoulder, j.rShoulder);
    vec3.sub(up, midShoulder, midHip);
    if (vec3.length(up) < MIN_SEGMENT) return false;
    vec3.normalize(up, up);

    vec3.set(side, j.rHip.x - j.lHip.x, j.rHip.y - j.lHip.y, j.rHip.z - j.lHip.z);
    if (!this.frame(hipsRot, up, side)) return false;
    vec3.set(side, j.rShoulder.x - j.lShoulder.x, j.rShoulder.y - j.lShoulder.y, j.rShoulder.z - j.lShoulder.z);
    if (!this.frame(chestRot, up, side)) return false;
    for (const l of this.limbs) {
      vec3.set(a, j[l.to].x - j[l.from].x, j[l.to].y - j[l.from].y, j[l.to].z - j[l.from].z);
      if (vec3.length(a) < MIN_SEGMENT) return false;
    }

    const w = this.world;
    const I = this.i;
    quat.copy(w[I.Hips], hipsRot);
    quat.slerp(w[I.Spine], hipsRot, chestRot, 0.5);
    quat.copy(w[I.Spine1], chestRot);
    quat.copy(w[I.Neck], chestRot);

    // Head: swing the chest frame so its up axis points from the shoulders at the nose.
    vec3.set(b, j.nose.x - midShoulder[0], j.nose.y - midShoulder[1], j.nose.z - midShoulder[2]);
    if (vec3.length(b) < MIN_SEGMENT) {
      quat.copy(w[I.Head], chestRot);
    } else {
      vec3.normalize(b, b);
      quat.rotationTo(swing, up, b);
      quat.multiply(w[I.Head], swing, chestRot);
    }

    for (const l of this.limbs) {
      const parent = w[l.parent];
      vec3.set(a, j[l.to].x - j[l.from].x, j[l.to].y - j[l.from].y, j[l.to].z - j[l.from].z);
      vec3.normalize(a, a);
      vec3.transformQuat(b, l.rest, parent);
      quat.rotationTo(swing, b, a);
      quat.multiply(w[l.bone], swing, parent);
    }
    // Hands and feet follow the bone above them.
    quat.copy(w[I.LeftHand], w[I.LeftForeArm]);
    quat.copy(w[I.RightHand], w[I.RightForeArm]);
    quat.copy(w[I.LeftFoot], w[I.LeftLeg]);
    quat.copy(w[I.RightFoot], w[I.RightLeg]);

    // World -> local, then publish into the Ossos pose.
    const bones = this.arm.bones;
    for (let k = 0; k < bones.length; k++) {
      const p = bones[k].pidx;
      if (p < 0) quat.copy(this.local[k], w[k]);
      else {
        quat.invert(conj, w[p]);
        quat.multiply(this.local[k], conj, w[k]);
      }
      quat.copy(this.pose.bones[k].local.rot, this.local[k]);
    }
    vec3.scale(this.pose.bones[I.Hips].local.pos, midHip, 1 / scale);
    this.pose.updateWorld();
    // The mapper only publishes a complete solution. Keep this frame's
    // analytical pose on failure and retry on the next valid frame.
    try {
      this.ik?.solve(this.pose, j, scale);
    } catch (error) {
      if (!this.warnedAboutIK) console.warn('Avatar IK failed; using analytical pose', error);
      this.warnedAboutIK = true;
    }
    return true;
  }

  /** Orthonormal frame with Y along `up` and X as close to `side` as it gets. */
  private frame(out: quat, up: vec3, side: vec3): boolean {
    const { a, basis } = this.t;
    vec3.scaleAndAdd(a, side, up, -vec3.dot(side, up));
    if (vec3.length(a) < MIN_SEGMENT) return false;
    vec3.normalize(a, a);
    // Columns: X, Y, Z = X x Y.
    basis[0] = a[0]; basis[1] = a[1]; basis[2] = a[2];
    basis[3] = up[0]; basis[4] = up[1]; basis[5] = up[2];
    basis[6] = a[1] * up[2] - a[2] * up[1];
    basis[7] = a[2] * up[0] - a[0] * up[2];
    basis[8] = a[0] * up[1] - a[1] * up[0];
    quat.fromMat3(out, basis);
    quat.normalize(out, out);
    return true;
  }
}

const set = (out: vec3, a: Vec3Like, b: Vec3Like): void => {
  vec3.set(out, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};

const allFinite = (j: AvatarJoints): boolean => {
  for (const k in j) {
    const p = j[k as keyof AvatarJoints];
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))) return false;
  }
  return true;
};
