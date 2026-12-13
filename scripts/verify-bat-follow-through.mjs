/**
 * Headless check for services/batFollowThrough.ts - the Ossos BoneSpring that
 * adds a visual-only follow-through to the bat (issue #11, phase 1).
 *
 * The bat transform itself must stay rigid (verify:bat, verify:jitter). This
 * harness checks the cosmetic layer on top of it:
 *
 *   1. rest          -> a still grip gives the identity offset, exactly
 *   2. lag           -> during a fast swing the blade trails the grip
 *   3. overshoot     -> after the grip stops the blade swings past rest, on the
 *                       opposite side to the lag
 *   4. settle        -> the offset decays back to ~0 within 1 s
 *   5. clamp         -> the offset never exceeds MAX_OFFSET_RAD, even for a
 *                       violent swing
 *   6. determinism   -> two instances fed the same stream match bit for bit
 *   7. reset         -> reset() returns the next step to the identity offset
 *   8. robustness    -> dt = 0, NaN-free output, and a stalled frame are safe
 *
 * Run: npm run verify:follow-through
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache');

await build({
  entryPoints: { 'bat-follow-through.bundle': path.join(root, 'services', 'batFollowThrough.ts') },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outdir: cacheDir,
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const { BatFollowThrough, MAX_OFFSET_RAD } = await import(
  pathToFileURL(path.join(cacheDir, 'bat-follow-through.bundle.mjs')).href
);

let failures = 0;
const report = (name, fn) => {
  try {
    fn();
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
};

const DT = 1 / 60;
const aboutZ = (angle) => ({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) });
/** Signed rotation angle about Z of a quaternion offset (rest = 0). */
const signedAngleZ = (q) => 2 * Math.atan2(q.z, q.w);
const angleOf = (q) => 2 * Math.acos(Math.min(1, Math.abs(q.w)));

/** Swing the grip at `rate` rad/s for `swingFrames`, then hold; return offsets. */
const runSwing = (fx, rate, swingFrames, holdFrames) => {
  const out = { x: 0, y: 0, z: 0, w: 1 };
  const offsets = [];
  let angle = 0;
  for (let i = 0; i < swingFrames + holdFrames; i++) {
    if (i < swingFrames) angle += rate * DT;
    fx.step(aboutZ(angle), DT, out);
    offsets.push({ ...out });
  }
  return offsets;
};

report('1 rest: a still grip gives the identity offset', () => {
  const fx = new BatFollowThrough();
  const out = { x: 9, y: 9, z: 9, w: 9 };
  for (let i = 0; i < 120; i++) fx.step(aboutZ(0.7), DT, out);
  assert.deepEqual(out, { x: 0, y: 0, z: 0, w: 1 });
});

report('2 lag: the blade trails a swinging grip', () => {
  const offsets = runSwing(new BatFollowThrough(), 8, 20, 0);
  const lag = signedAngleZ(offsets[15]);
  assert(lag < -0.03, `blade does not trail the grip (offset ${lag.toFixed(4)} rad)`);
});

report('3 overshoot: the blade swings past rest after the grip stops', () => {
  const offsets = runSwing(new BatFollowThrough(), 8, 20, 40);
  const lag = signedAngleZ(offsets[19]);
  const after = offsets.slice(20).map(signedAngleZ);
  const peak = Math.max(...after);
  assert(lag < 0, `no lag before the stop (${lag.toFixed(4)})`);
  assert(peak > 0.01, `no overshoot after the stop (peak ${peak.toFixed(4)} rad)`);
});

report('4 settle: the offset decays to ~0 within 1 s', () => {
  const offsets = runSwing(new BatFollowThrough(), 8, 20, 60);
  const final = angleOf(offsets[offsets.length - 1]);
  assert(final < 1e-3, `still moving after 1 s (${final.toFixed(5)} rad)`);
});

report('5 clamp: offset never exceeds MAX_OFFSET_RAD', () => {
  const offsets = runSwing(new BatFollowThrough(), 40, 10, 40);
  let worst = 0;
  for (const q of offsets) {
    assert(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-4, 'offset is not a unit quaternion');
    worst = Math.max(worst, angleOf(q));
  }
  assert(worst <= MAX_OFFSET_RAD + 1e-4, `offset ${worst.toFixed(4)} rad exceeds ${MAX_OFFSET_RAD}`);
  assert(worst > MAX_OFFSET_RAD * 0.9, `violent swing never reached the clamp (${worst.toFixed(4)})`);
});

report('6 determinism: same stream gives identical offsets', () => {
  const a = runSwing(new BatFollowThrough(), 8, 20, 30);
  const b = runSwing(new BatFollowThrough(), 8, 20, 30);
  assert.deepEqual(a, b);
});

report('7 reset: the next step is the identity offset', () => {
  const fx = new BatFollowThrough();
  runSwing(fx, 8, 20, 0);
  fx.reset();
  const out = { x: 0, y: 0, z: 0, w: 0 };
  fx.step(aboutZ(2), DT, out);
  assert.deepEqual(out, { x: 0, y: 0, z: 0, w: 1 });
});

report('8 robustness: dt = 0, a stalled frame and 3D rotations stay finite', () => {
  const fx = new BatFollowThrough();
  const out = { x: 0, y: 0, z: 0, w: 1 };
  fx.step(aboutZ(0), DT, out);
  fx.step(aboutZ(1), 0, out);
  assert.deepEqual(out, { x: 0, y: 0, z: 0, w: 1 });
  fx.step(aboutZ(2), 5, out); // 5 s stall, clamped internally
  for (let i = 0; i < 60; i++) {
    const t = i * 0.2;
    const s = Math.sin(t / 2), n = Math.hypot(1, 2, 3);
    fx.step({ x: (s * 1) / n, y: (s * 2) / n, z: (s * 3) / n, w: Math.cos(t / 2) }, DT, out);
    for (const k of ['x', 'y', 'z', 'w']) assert(Number.isFinite(out[k]), `non-finite ${k} at frame ${i}`);
    assert(angleOf(out) <= MAX_OFFSET_RAD + 1e-4, `offset over clamp at frame ${i}`);
  }
});

process.exitCode = failures ? 1 : 0;
