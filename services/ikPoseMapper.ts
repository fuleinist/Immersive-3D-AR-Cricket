import { BipedRig, LimbSolver, type Armature, type IKChain, type Pose } from 'ossos';
import { quat, vec3 } from 'gl-matrix';
import type { AvatarJoints } from './ossosCharacter';

const FORWARD = vec3.fromValues(0, 0, 1);
const BACK = vec3.fromValues(0, 0, -1);
const SIDE = vec3.fromValues(1, 0, 0);
const DOWN = vec3.fromValues(0, -1, 0);

// Flexion is zero at full extension. Stay just inside the straight-limb
// singularity and stop short of folding either joint back on itself.
const reachAt = (a: number, b: number, degrees: number) =>
  Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(degrees * Math.PI / 180));

function limb(arm: Armature, chain: IKChain, end: string,
  start: keyof AvatarJoints, middle: keyof AvatarJoints, target: keyof AvatarJoints, leg: boolean) {
  const tip = arm.names.get(end);
  const [a, b] = chain.links;
  const solver = chain.solver;
  if (tip === undefined || !(solver instanceof LimbSolver) || !(a.len > 0 && b.len > 0)) {
    throw new Error(`Invalid IK chain for ${end}`);
  }
  return {
    chain, solver, tip, start, middle, target, leg,
    min: reachAt(a.len, b.len, leg ? 145 : 150), max: reachAt(a.len, b.len, 2),
    axis: vec3.create(), pole: vec3.create(), previous: vec3.create(), goal: vec3.create(),
  };
}

type Limb = ReturnType<typeof limb>;

/** Remove the component along the reach axis; only the bend plane matters. */
function project(v: vec3, axis: vec3) {
  vec3.scaleAndAdd(v, v, axis, -vec3.dot(v, axis));
}

/** Solve the four two-link chains on top of the analytical torso and pelvis. */
export class IkPoseMapper {
  private readonly rig = new BipedRig();
  private readonly limbs: Limb[];
  private readonly candidate: Pose;
  private readonly reference = vec3.create();
  private readonly inverse = quat.create();

  constructor(arm: Armature, pose: Pose) {
    this.candidate = arm.newPose(true);
    const rig = this.rig;
    rig.armL = rig.add(arm, 'armL', ['LeftArm', 'LeftForeArm']);
    rig.armR = rig.add(arm, 'armR', ['RightArm', 'RightForeArm']);
    rig.legL = rig.add(arm, 'legL', ['LeftUpLeg', 'LeftLeg']);
    rig.legR = rig.add(arm, 'legR', ['RightUpLeg', 'RightLeg']);
    rig.bindPose(pose);
    // Ossos defaults to left = +X. Our MediaPipe-aligned GLB is the reverse.
    rig.armL.bindAltDirections(pose, [-1, 0, 0], BACK);
    rig.armR.bindAltDirections(pose, SIDE, BACK);
    rig.useSolversForRetarget(pose);
    this.limbs = [
      limb(arm, rig.armL, 'LeftHand', 'lShoulder', 'lElbow', 'lWrist', false),
      limb(arm, rig.armR, 'RightHand', 'rShoulder', 'rElbow', 'rWrist', false),
      limb(arm, rig.legL, 'LeftFoot', 'lHip', 'lKnee', 'lAnkle', true),
      limb(arm, rig.legR, 'RightFoot', 'rHip', 'rKnee', 'rAnkle', true),
    ];
  }

  private aim(l: Limb, pose: Pose, joints: AvatarJoints, scale: number) {
    const { axis, pole, goal, chain, leg } = l;
    const root = chain.first();
    // Measured shoulders/hips need not coincide with the actual rig roots.
    const origin = pose.bones[root.idx].world.pos;
    const parent = pose.bones[root.pidx].world.rot;
    const tip = joints[l.target], mid = joints[l.middle];
    vec3.set(axis, tip.x / scale, tip.y / scale, tip.z / scale);
    vec3.sub(axis, axis, origin);
    const distance = vec3.length(axis);
    if (distance < 1e-4) vec3.transformQuat(axis, DOWN, parent);
    else vec3.scale(axis, axis, 1 / distance);
    vec3.scaleAndAdd(goal, origin, axis, Math.min(l.max, Math.max(l.min, distance)));

    // Measure bend relative to the tracked limb first. Using the rig origin
    // here would turn a mismatch in hip width into an inward knee bend.
    const ref = this.reference;
    const start = joints[l.start];
    vec3.set(ref, tip.x - start.x, tip.y - start.y, tip.z - start.z);
    vec3.normalize(ref, ref);
    vec3.set(pole, (mid.x - start.x) / scale, (mid.y - start.y) / scale, (mid.z - start.z) / scale);
    project(pole, ref);
    project(pole, axis);
    vec3.transformQuat(ref, leg ? FORWARD : BACK, parent);
    project(ref, axis);
    // Near collinearity, carry the last bend plane with the torso/pelvis
    // instead of letting a millimetre of depth noise flip the limb.
    if (vec3.length(pole) < 0.03 * chain.length) {
      vec3.transformQuat(pole, l.previous, parent);
      project(pole, axis);
      if (vec3.length(pole) < 0.1) vec3.copy(pole, ref);
      if (vec3.length(pole) < 0.1) {
        vec3.transformQuat(pole, SIDE, parent);
        project(pole, axis);
      }
    }
    // Reflect backwards knees into the pelvis's forward hemisphere.
    // Elbows are free to cross the body during the swing.
    if (leg && vec3.length(ref) > 0.1 && vec3.dot(pole, ref) < 0) {
      vec3.normalize(ref, ref);
      vec3.scaleAndAdd(pole, pole, ref, -2 * vec3.dot(pole, ref));
    }
    vec3.normalize(pole, pole);
    l.solver.setTargetPos(goal, pole);
  }

  /** Publish pose and bend history together, only after every chain succeeds. */
  solve(analytical: Pose, joints: AvatarJoints, scale: number): boolean {
    const pose = this.candidate.copy(analytical);
    for (const l of this.limbs) this.aim(l, pose, joints, scale);
    this.rig.resolveToPose(pose);
    pose.updateWorld();
    for (const l of this.limbs) {
      const tip = pose.bones[l.tip].world.pos;
      if (vec3.distance(tip, l.goal) > 0.002) {
        // Ossos rotationTo can pick an arbitrary twist axis for opposite
        // poles. Nudge the pole by 0.23° and resolve just that chain.
        vec3.cross(this.reference, l.axis, l.pole);
        vec3.scaleAndAdd(this.reference, l.pole, this.reference, 0.004);
        l.solver.setTargetPos(l.goal, this.reference);
        l.chain.resolveToPose(pose);
        pose.updateWorld();
      }
      if (!(vec3.distance(tip, l.goal) <= 0.002)) return false;
    }
    for (const bone of pose.bones) {
      if (!(Math.abs(quat.squaredLength(bone.world.rot) - 1) < 1e-4)) return false;
    }
    for (const l of this.limbs) {
      quat.invert(this.inverse, pose.bones[l.chain.first().pidx].world.rot);
      vec3.transformQuat(l.previous, l.pole, this.inverse);
    }
    analytical.copy(pose);
    return true;
  }
}
