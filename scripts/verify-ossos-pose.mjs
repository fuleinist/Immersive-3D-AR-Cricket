/** Offline landmark IK and analytical A/B checks. Run: npm run verify:ossos-pose */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const bundle = fileURLToPath(new URL('../node_modules/.cache/ossos-pose.mjs', import.meta.url));
await build({
  stdin: {
    contents: `
      export { OssosCharacter } from './services/ossosCharacter';
      export { BipedRig } from 'ossos';
      export { vec3, quat } from 'gl-matrix';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle,
});
const { OssosCharacter, BipedRig, vec3, quat } = await import(pathToFileURL(bundle));
const glb = readFileSync(new URL('../public/models/cricket-player.glb', import.meta.url));
const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
const character = (search = '?avatar=gltf') => OssosCharacter.fromGlb(buffer, search);
const point = (x, y, z) => ({ x, y, z });
const xyz = ({ x, y, z }) => [x, y, z];
const stance = () => ({
  nose: point(0, 0.85, 0.1),
  lShoulder: point(-0.2, 0.55, 0), rShoulder: point(0.2, 0.55, 0),
  lElbow: point(-0.4, 0.3, 0), rElbow: point(0.4, 0.3, 0),
  lWrist: point(-0.2, 0.15, 0), rWrist: point(0.2, 0.15, 0),
  lHip: point(-0.12, 0, 0), rHip: point(0.12, 0, 0),
  lKnee: point(-0.12, -0.4, 0.2), rKnee: point(0.12, -0.4, 0.2),
  lAnkle: point(-0.12, -0.8, 0), rAnkle: point(0.12, -0.8, 0),
});
const chains = [
  ['LeftArm', 'LeftForeArm', 'LeftHand', 'lWrist', 0.3, 0.27, 150],
  ['RightArm', 'RightForeArm', 'RightHand', 'rWrist', 0.3, 0.27, 150],
  ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'lAnkle', 0.45, 0.5, 145],
  ['RightUpLeg', 'RightLeg', 'RightFoot', 'rAnkle', 0.45, 0.5, 145],
];
const pos = (ch, name) => ch.pose.bones[ch.arm.names.get(name)].world.pos;
const snapshot = ch => ch.pose.bones.map(b => [b.local, b.world].map(
  t => [...t.pos, ...t.rot, ...t.scl],
));
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const close = (a, b, msg) => near(vec3.distance(a, b), 0, 0.002, msg);
function checkPose(ch, joints, scale = 1) {
  assert.equal(ch.update(joints, scale), true);
  for (const bone of ch.pose.bones) {
    near(quat.length(bone.local.rot), 1, 1e-5, bone.name);
    near(quat.length(bone.world.rot), 1, 1e-5, bone.name);
    assert.ok(bone.world.pos.every(Number.isFinite), bone.name);
  }
  for (const [root, mid, tip, key, a, b, limit] of chains) {
    const start = pos(ch, root), joint = pos(ch, mid), end = pos(ch, tip);
    near(vec3.distance(start, joint), a, 1e-5, root);
    near(vec3.distance(joint, end), b, 1e-5, mid);
    const upper = vec3.sub([], joint, start), lower = vec3.sub([], end, joint);
    const bend = vec3.angle(upper, lower) * 180 / Math.PI;
    assert.ok(bend >= 1.98 && bend <= limit + 0.02, `${mid} flexion ${bend}`);
    const ray = vec3.sub([], vec3.scale([], xyz(joints[key]), 1 / scale), start);
    if (vec3.length(ray) > 1e-4) {
      const reach = deg => Math.hypot(a + b * Math.cos(deg * Math.PI / 180), b * Math.sin(deg * Math.PI / 180));
      const length = Math.max(reach(limit), Math.min(reach(2), vec3.length(ray)));
      close(end, vec3.scaleAndAdd([], start, vec3.normalize([], ray), length), tip);
    } else near(bend, limit, 0.02, mid);
  }
}

const ik = character(), analytical = character('?avatar=gltf&ik=off');
const joints = stance();
checkPose(ik, joints);
assert.ok(pos(ik, 'LeftForeArm')[0] < -0.35 && pos(ik, 'RightForeArm')[0] > 0.35);
assert.ok(pos(ik, 'LeftLeg')[2] > 0.2 && pos(ik, 'RightLeg')[2] > 0.2);
assert.ok(analytical.update(joints, 1));
const original = character('');
assert.ok(original.update(joints, 1));
assert.deepEqual(snapshot(analytical), snapshot(original));
const error = ch => Math.max(...chains.map(([, , tip, key]) => vec3.distance(pos(ch, tip), xyz(joints[key]))));
assert.ok(error(analytical) > 0.01);
console.log(`PASS  stance max endpoint error: analytical ${error(analytical).toFixed(6)} m, IK ${error(ik).toFixed(6)} m`);

const baseline = new Map(chains.map(([, mid]) => [mid, vec3.clone(pos(ik, mid))]));
for (const scale of [0.25, 0.85, 3]) {
  for (const yaw of [-Math.PI, -1.2, 0, Math.PI / 2]) {
    const turn = quat.setAxisAngle([], [0, 1, 0], yaw);
    const hip = [0.32, -0.23, 1.7];
    const frame = stance();
    for (const [key, p] of Object.entries(frame)) {
      const v = vec3.transformQuat([], xyz(p), turn);
      frame[key] = point(...vec3.scale([], vec3.add([], hip, v), scale));
    }
    checkPose(ik, frame, scale);
    close(pos(ik, 'Hips'), hip, 'unscaled pelvis');
    for (const [, mid] of chains) {
      const expected = vec3.transformQuat([], baseline.get(mid), turn);
      close(pos(ik, mid), vec3.add([], expected, hip), mid);
    }
  }
}
console.log('PASS  translated, scaled and side-on poses retain joint planes');

for (const reach of [0, 0.001, 0.1, 0.45, 0.57, 0.95, 5]) {
  const frame = stance();
  for (const [root, , , key] of chains) {
    const start = frame[key[0] + (root.endsWith('Arm') ? 'Shoulder' : 'Hip')];
    frame[key] = point(start.x, start.y - reach, start.z);
  }
  frame.lKnee.z = -0.2;
  checkPose(ik, frame);
  assert.ok(pos(ik, 'LeftLeg')[2] > 0, 'no backwards knee');
}
console.log('PASS  coincident, folded and overextended targets respect flexion and fixed lengths');

// fakePose's straight legs have much narrower hip spacing than the GLB.
const narrow = stance(), standing = character();
for (const side of ['l', 'r']) {
  const x = side === 'l' ? -0.045 : 0.045;
  narrow[side + 'Hip'] = point(x, 0, 0);
  narrow[side + 'Knee'] = point(x, -0.288, 0);
  narrow[side + 'Ankle'] = point(x, -0.576, 0);
}
checkPose(standing, narrow);
assert.ok(pos(standing, 'LeftLeg')[0] < 0 && pos(standing, 'RightLeg')[0] > 0, 'knees must not cross');
assert.ok(pos(standing, 'LeftLeg')[2] > 0.3 && pos(standing, 'RightLeg')[2] > 0.3, 'knees flex forwards');
console.log('PASS  narrow synthetic stance bends forwards without crossing knees');

// The animated shoulder/hip roots differ from the tracking points in this crouch.
const sweep = stance();
sweep.lShoulder = point(-0.18, 0.47, 0.3);
sweep.rShoulder = point(0.19, 0.47, 0.04);
sweep.lAnkle = point(-0.43, -0.39, 0.27);
sweep.rAnkle = point(0.34, -0.47, -0.3);
for (let i = 0; i <= 80; i++) {
  const angle = Math.PI * i / 80;
  const x = -0.48 * Math.sin(2 * angle), y = 0.52 - 0.63 * Math.cos(angle);
  sweep.lWrist = point(x - 0.04, y, 0.43);
  sweep.rWrist = point(x + 0.04, y, 0.43);
  checkPose(ik, sweep);
}
console.log('PASS  81 crouched sweep and overhead frames with mismatched shoulder geometry');

const straight = character(), noisy = stance();
noisy.lWrist = point(-0.2, -0.1, 0);
noisy.rAnkle = point(0.12, -1, 0);
checkPose(straight, noisy);
const before = straight.pose.bones.map(b => quat.clone(b.local.rot));
for (const jitter of [0.002, -0.002, 0, 0.001]) {
  noisy.lElbow = point(-0.2, 0.25, jitter);
  noisy.rKnee = point(0.12 + jitter, -0.45, 0);
  checkPose(straight, noisy);
  straight.pose.bones.forEach((b, i) => near(Math.abs(quat.dot(b.local.rot, before[i])), 1, 1e-5, 'stable pole'));
}
const singular = stance();
singular.lWrist = point(-0.2, 0.55, 0.5);
singular.lElbow = point(-0.2, 0.55, 0.25);
singular.rWrist = point(0.65, 0.55, 0);
singular.rElbow = point(0.4, 0.55, 0.15);
checkPose(character(), singular);
console.log('PASS  near-straight jitter, parallel reference and opposite twist poles');

checkPose(ik, joints);
const clean = snapshot(ik);
for (const bone of ik.pose.bones) quat.rotateX(bone.local.rot, bone.local.rot, 0.6);
ik.pose.updateWorld();
checkPose(ik, joints);
assert.deepEqual(snapshot(ik), clean, 'post-update blend cannot accumulate');
assert.equal(ik.update(joints, Infinity), false);
assert.deepEqual(snapshot(ik), clean);
const resolve = BipedRig.prototype.resolveToPose;
const bind = BipedRig.prototype.useSolversForRetarget;
const warn = console.warn;
const warnings = [];
try {
  console.warn = (message, error) => warnings.push(error.message);
  BipedRig.prototype.useSolversForRetarget = () => { throw new Error('simulated bind failure'); };
  const unbound = character();
  assert.ok(unbound.update(joints, 1));
  assert.deepEqual(snapshot(unbound), snapshot(analytical));
  for (const throws of [false, true]) {
    BipedRig.prototype.resolveToPose = function (pose) {
      resolve.call(this, pose);
      pose.bones[this.legR.first().idx].local.rot[0] = NaN;
      pose.bones[0].local.pos[0] = 42;
      if (throws) throw new Error('simulated solver failure');
    };
    assert.ok(ik.update(joints, 1));
    assert.deepEqual(snapshot(ik), snapshot(analytical), 'restore full analytical frame');
  }
  assert.deepEqual(warnings, ['simulated bind failure', 'simulated solver failure']);
} finally {
  console.warn = warn;
  BipedRig.prototype.useSolversForRetarget = bind;
  BipedRig.prototype.resolveToPose = resolve;
}
checkPose(ik, joints);
console.log('PASS  external blending resets, invalid input holds, failed solves fall back and recover');
