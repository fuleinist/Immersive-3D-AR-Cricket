import { quat, vec3 } from 'gl-matrix';
import { Armature, Retarget, type Pose } from 'ossos';
import { QuaternionLinearInterpolant } from 'three';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { SPEED_ONLY_CAP } from './batTransform';
import { POSE_STALL_MS } from './shotPhysics';

export const STROKES = ['cover-drive', 'pull', 'hook', 'defense'] as const;
export type Stroke = typeof STROKES[number];
export const CONTACT_S = 0.4;
const DOWNSWING_S = 0.2;
const LIVE_S = 0.9;

function smooth(value: number) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

export const strokeEnvelope = (seconds: number) =>
  smooth(seconds / 0.15) * smooth((LIVE_S - seconds) / 0.36);

function index(arm: Armature, name: string): number {
  const i = arm.names.get(name);
  if (i === undefined) throw new Error(`Stroke rig is missing ${name}`);
  return i;
}

// Bake the original upper-body BVHs once. Ossos matches the source spine
// chain (Spine/Chest) to Spine/Spine1 and handles the bind-space rotations.
// Source offsets never become target translations or hip motion.
function bake(arm: Armature, text: string) {
  const loader = new BVHLoader();
  loader.animateBonePositions = false;
  const { skeleton, clip } = loader.parse(text);
  const source = new Armature();
  for (const bone of skeleton.bones) {
    if (bone.name === 'ENDSITE') continue;
    source.addBone(bone.name, bone.parent ? index(source, bone.parent.name) : -1,
      quat.create(), vec3.fromValues(bone.position.x, bone.position.y, bone.position.z));
  }
  source.bind();
  const rig = new Retarget().setClipArmature(source).setTargetArmature(arm);
  rig.bind();
  const times = clip.tracks[0].times;
  const inputs = clip.tracks.map(track => ({
    bone: rig.getClipPose().bones[index(source, track.name.replace(/\.quaternion$/, ''))],
    values: track.values,
  }));
  const outputs = [...rig.map.values()].map(link => ({
    right: link.toIndex,
    left: index(arm, link.toName.replace(/^(Left|Right)/, side => side === 'Left' ? 'Right' : 'Left')),
    values: new Float32Array(times.length * 4),
  }));
  if (outputs.length !== inputs.length || !times.length) throw new Error('Incomplete stroke mapping');
  for (let i = 0; i < times.length; i++) {
    const k = 4 * i;
    for (const { bone, values } of inputs) {
      quat.set(bone.local.rot, values[k], values[k + 1], values[k + 2], values[k + 3]);
    }
    rig.getClipPose(true);
    rig.applyRetarget();
    for (const track of outputs) track.values.set(rig.getTargetPose().bones[track.right].local.rot, k);
  }
  return {
    duration: clip.duration,
    tracks: outputs.map(({ left, right, values }) => {
      if (!values.every(Number.isFinite)) throw new Error('Invalid stroke key');
      return { left, right, curve: new QuaternionLinearInterpolant(times, values, 4) };
    }),
  };
}

/** Random-access full strokes for replay. Returned pose is reused; clone to retain it. */
export class StrokeSampler {
  private readonly clips = new Map<Stroke, ReturnType<typeof bake>>();
  private readonly bind: Pose;
  private readonly pose: Pose;

  static async load(arm: Armature, signal?: AbortSignal) {
    const clips = await Promise.all(STROKES.map(async name => {
      const response = await fetch(`/animations/${name}.bvh`, { signal });
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return [name, await response.text()] as const;
    }));
    return new StrokeSampler(arm, Object.fromEntries(clips));
  }

  constructor(arm: Armature, sources: Record<string, string>) {
    this.bind = arm.newPose(true);
    this.pose = arm.newPose(true);
    for (const name of STROKES) this.clips.set(name, bake(arm, sources[name]));
  }

  duration(stroke: Stroke): number {
    return this.clips.get(stroke).duration;
  }

  sample(stroke: Stroke, seconds: number, left: boolean): Pose {
    const clip = this.clips.get(stroke);
    const time = Math.min(clip.duration, Math.max(0, seconds));
    this.pose.copy(this.bind);
    for (const track of clip.tracks) {
      const rot = this.pose.bones[left ? track.left : track.right].local.rot;
      const q = track.curve.evaluate(time);
      // Reflect across the sagittal plane (the quaternion vector is axial).
      quat.set(rot, q[0], left ? -q[1] : q[1], left ? -q[2] : q[2], q[3]);
    }
    return this.pose.updateWorld();
  }
}

/** Visual layer only. Input is always the untouched current tracking/IK pose. */
export class ShotAnimation {
  private readonly visual: Pose;
  private readonly axis = vec3.create();
  private readonly twist = quat.create();
  private lastPose = -1;
  private armed = false;
  private start = -Infinity;
  private stroke: Stroke = 'cover-drive';
  private lastRender = -1;
  private fidget = 0;

  constructor(arm: Armature, private readonly sampler: StrokeSampler) {
    this.visual = arm.newPose(true);
  }

  reset() {
    this.lastPose = this.lastRender = -1;
    this.armed = false;
    this.start = -Infinity;
    this.fidget = 0;
  }

  /** Pose clock only. Height is measured in hip-to-shoulder spans above the hips. */
  notePose(ms: number, swingBlend: number, height: number): Stroke | null {
    if (ms < 0 || !Number.isFinite(ms) || !Number.isFinite(swingBlend) || !Number.isFinite(height)) {
      this.reset();
      return null;
    }
    if (ms === this.lastPose) return null;
    if (ms < this.lastPose || ms - this.lastPose > POSE_STALL_MS) this.reset();
    this.lastPose = ms;
    if (swingBlend < 0.2) this.armed = true;
    // The bat solver caps a fast lift here. Only a downswing can cross it.
    if (!this.armed || swingBlend <= SPEED_ONLY_CAP) return null;
    this.armed = false;
    if (ms - this.start < LIVE_S * 1000) return null;
    this.start = ms;
    this.stroke = height >= 1 ? 'hook' : height >= 0.7 ? 'pull' : height >= 0.25 ? 'cover-drive' : 'defense';
    return this.stroke;
  }

  apply(live: Pose, ms: number, left: boolean, betweenBalls: boolean): Pose {
    const pose = this.visual.copy(live);
    const elapsed = (ms - this.start) / 1000;
    const weight = strokeEnvelope(elapsed);
    const dt = this.lastRender < 0 ? 0 : Math.max(0, ms - this.lastRender);
    this.lastRender = ms;
    this.fidget += (Number(betweenBalls) - this.fidget) * (1 - Math.exp(-dt / 220));
    // A short weight shift in guard; a separate glance between deliveries.
    const idle = 1 - weight;
    const phase = (ms % 4400) / 1000;
    const step = smooth((phase - 0.3) / 0.3) * smooth((1.05 - phase) / 0.35);
    const leg = pose.get(left ? 'RightUpLeg' : 'LeftUpLeg').local.rot;
    quat.rotateZ(leg, leg, (left ? 1 : -1) * step * 0.045 * idle);
    const neck = pose.get('Neck').local.rot;
    quat.rotateZ(neck, neck, this.fidget * idle * 0.09 * Math.sin(ms * 0.004));

    if (weight > 0) {
      const clip = this.sampler.sample(this.stroke, DOWNSWING_S + elapsed, left);
      // Roll about the line from chest to grip-side shoulder. Its offset is
      // invariant about this axis; undo the roll on the upper arm so the
      // entire tracked grip chain stays fixed, even at maximum extension.
      const chest = pose.get('Spine1').local.rot;
      const arm = pose.get(left ? 'LeftArm' : 'RightArm').local;
      vec3.normalize(this.axis, arm.pos);
      const turn = clip.get('Spine1').world.rot;
      const projected = this.axis[0] * turn[0] + this.axis[1] * turn[1] + this.axis[2] * turn[2];
      const roll = 2 * Math.atan2(projected, turn[3]);
      quat.setAxisAngle(this.twist, this.axis, roll * weight * 0.42);
      quat.multiply(chest, chest, this.twist);
      quat.conjugate(this.twist, this.twist);
      quat.multiply(arm.rot, this.twist, arm.rot);
      const free = left ? 'RightArm' : 'LeftArm';
      const fore = left ? 'RightForeArm' : 'LeftForeArm';
      this.blend(pose, clip, free, weight * 0.3);
      this.blend(pose, clip, fore, weight * 0.3);
      this.blend(pose, clip, 'Neck', weight * 0.35);
    }
    return pose.updateWorld();
  }

  private blend(pose: Pose, clip: Pose, name: string, amount: number) {
    const rot = pose.get(name).local.rot;
    const target = clip.get(name).local.rot;
    // Fade at the 180° seam so a shortest-arc sign change cannot pop.
    const seam = smooth(Math.abs(quat.dot(rot, target)) / 0.15);
    quat.slerp(rot, rot, target, amount * seam);
  }
}
