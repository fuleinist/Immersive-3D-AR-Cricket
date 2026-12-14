/** npm run verify:shot-animation — actual GLB, BVHs, Ossos and swing solver. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const bundle = fileURLToPath(new URL('../node_modules/.cache/shot-animation.mjs', import.meta.url));
await build({
  stdin: {
    contents: `
      export * from './services/shotAnimation';
      export { OssosCharacter } from './services/ossosCharacter';
      export { BatTransformSolver } from './services/batTransform';
      export { Retarget } from 'ossos';
      export { quat, vec3 } from 'gl-matrix';
      export { Vector3 } from 'three';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle,
});
const { StrokeSampler, ShotAnimation, strokeEnvelope, CONTACT_S, STROKES,
  OssosCharacter, BatTransformSolver, Retarget, quat, vec3, Vector3 } = await import(pathToFileURL(bundle));
const glb = readFileSync(new URL('../public/models/cricket-player.glb', import.meta.url));
const { arm } = OssosCharacter.fromGlb(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));
assert.deepEqual(STROKES, ['cover-drive', 'pull', 'hook', 'defense']);
const clips = Object.fromEntries(STROKES.map(name => [
  name, readFileSync(new URL(`../public/animations/${name}.bvh`, import.meta.url), 'utf8'),
]));
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const pos = (pose, name) => pose.get(name).world.pos;
const snapshot = pose => pose.bones.map(b => [...b.local.rot, ...b.world.pos]);
const apply = Retarget.prototype.applyRetarget;
let mapped = 0;
Retarget.prototype.applyRetarget = function () {
  assert.equal(this.map.get('spine_x').fromName, 'Chest');
  assert.equal(this.map.get('spine_x').toName, 'Spine1');
  mapped++;
  apply.call(this);
};
let sampler;
try {
  sampler = new StrokeSampler(arm, clips);
} finally {
  Retarget.prototype.applyRetarget = apply;
}
assert.equal(mapped, 4 * 12, 'bake all four clips through Ossos, not a direct quaternion copy');
const contacts = {};
for (const stroke of STROKES) {
  near(sampler.duration(stroke), 1.1);
  for (let i = 0; i <= 22; i++) {
    const t = i / 20;
    const right = sampler.sample(stroke, t, false).clone();
    const left = sampler.sample(stroke, t, true);
    for (const bone of right.bones) near(quat.length(bone.local.rot), 1);
    const a = pos(right, 'RightHand'), b = pos(left, 'LeftHand');
    near(a[0], -b[0]); near(a[1], b[1]); near(a[2], b[2]);
    assert.ok(vec3.distance(a, pos(right, 'LeftHand')) < 0.12, `${stroke} two-hand grip at ${t}`);
    near(vec3.length(pos(right, 'Hips')), 0);
    near(pos(right, 'LeftFoot')[1], -0.95);
  }
  const pose = sampler.sample(stroke, CONTACT_S, false);
  contacts[stroke] = [...pos(pose, 'RightHand')];
  assert.ok(contacts[stroke][2] > 0.25, `${stroke} extends in front at contact`);
  assert.deepEqual(snapshot(sampler.sample(stroke, -2, false)), snapshot(sampler.sample(stroke, 0, false)));
  assert.deepEqual(snapshot(sampler.sample(stroke, 5, true)), snapshot(sampler.sample(stroke, sampler.duration(stroke), true)));
}
assert.ok(contacts.hook[1] > contacts.pull[1] && contacts.pull[1] > contacts['cover-drive'][1]);
assert.ok(contacts.defense[2] < contacts['cover-drive'][2]);
console.log('PASS  four retargeted BVHs, two-hand contacts, mirrored random access and fixed lower body');

for (const [height, name] of [[0, 'defense'], [0.5, 'cover-drive'], [0.8, 'pull'], [1.2, 'hook']]) {
  const shot = new ShotAnimation(arm, sampler);
  assert.equal(shot.notePose(0, 0, height), null);
  assert.equal(shot.notePose(33, 0.5, height), null);
  assert.equal(shot.notePose(33, 0.95, height), null, 'stale timestamp');
  assert.equal(shot.notePose(66, 0.7, height), name);
  assert.equal(shot.notePose(99, 0.1, height), null);
  assert.equal(shot.notePose(132, 0.9, height), null, 'cooldown');
  for (let t = 165; t < 1200; t += 33) assert.equal(shot.notePose(t, 0.9, height), null);
  assert.equal(shot.notePose(1220, 0, height), null);
  assert.equal(shot.notePose(1253, 0.9, height), name);
  assert.equal(shot.notePose(10, 0.95, height), null, 'clock reversal');
  assert.equal(shot.notePose(500, 0.95, height), null, 'first sample after a gap');
  assert.equal(shot.notePose(NaN, 0.95, height), null);
}
console.log('PASS  shot selection, fresh timestamps, speed-only cap, cooldown, rearming and stream reset');

for (const lose of [shot => shot.reset(), shot => shot.notePose(-1, 0, 0), shot => shot.notePose(260, 0.8, 0.5)]) {
  const shot = new ShotAnimation(arm, sampler);
  const live = arm.newPose(true);
  shot.notePose(0, 0, 0.5);
  assert.equal(shot.notePose(33, 0.8, 0.5), 'cover-drive');
  assert.notDeepEqual(snapshot(shot.apply(live, 220, false, false)), snapshot(live));
  lose(shot);
  assert.deepEqual(snapshot(shot.apply(live, 270, false, false)), snapshot(live));
  assert.equal(shot.notePose(275, 0.9, 0.5), null, 'must see a resting sample before another shot');
}
console.log('PASS  reset, loss and stalled stream cancel an active shot without a phantom restart');

for (const renders of [1, 4]) {
  const shot = new ShotAnimation(arm, sampler);
  const solver = new BatTransformSolver();
  const joints = {
    lShoulder: new Vector3(-0.2, 0.55, 0), rShoulder: new Vector3(0.2, 0.55, 0),
    rElbow: new Vector3(0.2, 0.3, 0.1), rWrist: new Vector3(0.1, 0, 0.3),
  };
  const live = arm.newPose(true), starts = [];
  for (let frame = 0; frame < 60; frame++) {
    joints.rWrist.y = 0.15 * Math.max(0, 6 - Math.abs(frame - 6));
    solver.notePoseFrame(joints, 'right', 1 / 30);
    const time = frame * 1000 / 30;
    if (shot.notePose(time, solver.swingBlend, joints.rWrist.y / 0.55)) starts.push(frame);
    for (let r = 0; r < renders; r++) shot.apply(live, time + r * 1000 / (30 * renders), false, false);
  }
  assert.equal(starts.length, 1);
  assert.ok(starts[0] > 6 && starts[0] <= 12);
}
console.log('PASS  real BatTransformSolver triggers once on the downswing at 30 and 120 Hz');

near(strokeEnvelope(0.0001), 0);
near(strokeEnvelope(0.2), 1);
near(strokeEnvelope(0.8999), 0);
near(strokeEnvelope(1), 0);
for (const height of [0, 0.5, 0.8, 1.2]) for (const left of [false, true]) {
  const live = arm.newPose(true);
  live.setLocalPos('Hips', [0.4, -0.2, 1.3]).rotLocal('Hips', 53, 'y').rotLocal('Spine', -10, 'x');
  live.rotLocal('LeftArm', 40, 'z').rotLocal('RightArm', -52, 'z').updateWorld();
  const base = snapshot(live), hand = left ? 'LeftHand' : 'RightHand';
  const shot = new ShotAnimation(arm, sampler);
  shot.notePose(70, 0, height);
  shot.notePose(100, 0.9, height);
  const poseAt = ms => shot.apply(live, ms, left, false);
  assert.deepEqual(snapshot(poseAt(100)), base);
  const contact = snapshot(poseAt(300));
  assert.notDeepEqual(contact, base);
  assert.deepEqual(snapshot(poseAt(300)), contact, 'no render accumulation');
  let previous = poseAt(100).clone();
  for (let t = 110; t <= 1000; t += 10) {
    const pose = poseAt(t);
    near(vec3.distance(pos(pose, hand), pos(live, hand)), 0);
    near(vec3.distance(pos(pose, 'Hips'), pos(live, 'Hips')), 0);
    for (const b of pose.bones) {
      assert.ok(Math.abs(quat.dot(previous.get(b.name).local.rot, b.local.rot)) > 0.985, `pop at ${t} ${b.name}`);
    }
    previous = pose.clone();
  }
  assert.deepEqual(snapshot(poseAt(1100)), base);
  assert.deepEqual(snapshot(live), base, 'never write into live pose');
  shot.reset();
  assert.deepEqual(snapshot(poseAt(300)), base);
}
console.log('PASS  smooth blend, both grips and translated root pinned, no accumulation, exact live return');

const idle = new ShotAnimation(arm, sampler);
const live = arm.newPose(true);
const guard = idle.apply(live, 500, false, false).clone();
assert.notDeepEqual([...pos(guard, 'LeftFoot')], [...pos(live, 'LeftFoot')]);
assert.deepEqual([...pos(guard, 'Head')], [...pos(live, 'Head')]);
idle.apply(live, 600, false, true);
const waiting = idle.apply(live, 1100, false, true);
assert.notDeepEqual([...pos(waiting, 'Head')], [...pos(live, 'Head')]);
near(vec3.distance(pos(waiting, 'RightHand'), pos(live, 'RightHand')), 0);
console.log('PASS  stance shuffle and distinct between-delivery fidget preserve the grip');
