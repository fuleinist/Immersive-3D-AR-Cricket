import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const outfile = fileURLToPath(new URL('../node_modules/.cache/coaching-replay.mjs', import.meta.url));
await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `
      export * from './services/coachingReplay';
      export { STROKES, StrokeSampler, CONTACT_S } from './services/shotAnimation';
      export { ReplayRecorder, REPLAY_DURATION_MS, buildReplaySnapshot } from './services/replayRecorder';
      export { Vector3, Quaternion } from 'three';`,
  },
  bundle: true, platform: 'node', format: 'esm', outfile,
});
const { coachingArmature, coachingStroke, replayClipTime, STROKES, StrokeSampler, CONTACT_S,
  ReplayRecorder, REPLAY_DURATION_MS, buildReplaySnapshot, Vector3, Quaternion } = await import(pathToFileURL(outfile));
const sampler = new StrokeSampler(coachingArmature(), Object.fromEntries(STROKES.map(name => [
  name, readFileSync(new URL(`../public/animations/${name}.bvh`, import.meta.url), 'utf8'),
])));
const end = sampler.duration('cover-drive');
assert.equal(replayClipTime(-5, end), 0);
assert.equal(replayClipTime(REPLAY_DURATION_MS / 2, end), CONTACT_S);
assert.equal(replayClipTime(REPLAY_DURATION_MS + 1, end), end);
console.log('PASS  one stroke within the replay window with contact at halfway');

const rec = new ReplayRecorder();
const input = { hit: false, contactX: 0, contactY: 0, contactZ: 0, leanX: 1 };
assert.equal(coachingStroke(sampler, buildReplaySnapshot(rec, input).ghost, false, 1), null);
const facePitch = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
for (const left of [true, false]) {
  for (const [height, stroke] of [[0.15, 'defense'], [0.5, 'cover-drive'], [0.85, 'pull'], [1.2, 'hook']]) {
    const size = 0.8;
    rec.reset(0);
    rec.recordBall(-0.13, height * size, -1, 100);
    rec.recordBall(0.22, height * size, 1, 200);
    const { ghost } = buildReplaySnapshot(rec, { ...input, leanX: left ? -1 : 1 });
    const coach = coachingStroke(sampler, ghost, left, size);
    assert.equal(coach.stroke, stroke);
    assert.equal(coach.hand, left ? 'LeftHand' : 'RightHand');
    const frame = ms => {
      const hand = coach.sample(ms).get(coach.hand).world;
      const grip = new Vector3(...hand.pos).multiplyScalar(size).applyQuaternion(facePitch).add(coach.origin);
      const rot = facePitch.clone().multiply(new Quaternion(...hand.rot)).multiply(coach.batOffset);
      return { grip, toe: new Vector3(0, ghost.bladeLength, 0).applyQuaternion(rot).add(grip) };
    };
    const contact = frame(REPLAY_DURATION_MS / 2);
    assert.ok(contact.grip.distanceTo(new Vector3(ghost.gripX, ghost.gripY, ghost.gripZ)) < 1e-5);
    assert.ok(contact.toe.distanceTo(new Vector3(ghost.toeX, ghost.toeY, ghost.toeZ)) < 1e-5);
    assert.ok(frame(0).toe.distanceTo(contact.toe) > 0.05);
    assert.deepEqual(frame(REPLAY_DURATION_MS / 2), contact);
  }
}
console.log('PASS  four BVH strokes match the recorded ideal grip and toe for both hands; invalid ghost skipped');
