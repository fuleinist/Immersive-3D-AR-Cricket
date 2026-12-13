/**
 * Headless check for services/creaseCalibration.ts — the zero-slider crease
 * calibration (guard-hold auto size / shift, stance side, framing pill).
 *
 * Bundles the pure modules with esbuild (already a vite dependency) and
 * drives synthetic human poses through the SAME pipeline the renderer uses:
 * hip-anchored world landmarks (seated players go through
 * adaptSeatedLandmarks) -> Avatar's landmark map -> BatTransformSolver ->
 * blade segment in world space.
 *
 *   1. stance side   -> right-hander stands on -X, left-hander on +X
 *   2. framing       -> ready / raise-hands / step-in from visibility
 *   3. hold          -> 1.5 s of steady guard locks (progress 0..1); a moving
 *      wrist restarts the hold; a menu interaction pauses it for 1.5 s
 *   4. guard anchor  -> calibrated grip lands on x = 0 (+-2 cm), size clamped
 *   5. sweep         -> {RIGHT, LEFT} x {STANDING, SITTING}: the downswing
 *      blade covers x in [-0.11, +0.11] (all three stumps) at y in
 *      [0.15, 0.80] and the toe reaches y <= 0.18 (yorker height)
 *   6. control       -> the legacy stance side (+0.45 for right-handers),
 *      uncalibrated, does NOT cover the stump corridor
 *
 * Run: npm run verify:calibration
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache');

await build({
  entryPoints: {
    'crease-calibration.bundle': path.join(root, 'services', 'creaseCalibration.ts'),
    'bat-transform.bundle': path.join(root, 'services', 'batTransform.ts'),
    'tracking-mode.bundle': path.join(root, 'services', 'trackingMode.ts'),
    'shot-physics.bundle': path.join(root, 'services', 'shotPhysics.ts'),
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outdir: cacheDir,
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const load = (name) => import(pathToFileURL(path.join(cacheDir, `${name}.bundle.mjs`)).href);
const cal = await load('crease-calibration');
const { BatTransformSolver } = await load('bat-transform');
const { adaptSeatedLandmarks } = await load('tracking-mode');
const { CREASE_Z, STUMP_XS, BAT_BLADE_FRACTION } = await load('shot-physics');
const THREE = await import('three');
const { Stance } = { Stance: { RIGHT: 'RIGHT', LEFT: 'LEFT' } }; // enum values in types.ts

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

const DT = 1 / 30;
const VIS = 0.95;
const lm = (x, y, z, visibility = VIS) => ({ x, y, z, visibility });

// ---------------------------------------------------------------------------
// Synthetic human. Hip-anchored metres, y DOWN, user's right = -x (unmirrored
// image), z < 0 toward the camera (= toward the bowler once the avatar is
// rotated 180 degrees). Upper arm 0.30 m + forearm 0.27 m, shoulders 0.40 m.
// ---------------------------------------------------------------------------
const UPPER = 0.3;
const FORE = 0.27;
const SHOULDER_Y = -0.5;

const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((c) => c / n);
};

/**
 * One frame. lean: forward trunk lean (rad). reach: 0..1 arm extension along
 * `dir` (a unit direction from the shoulder). Guard = reach 0.
 */
const humanFrame = (stance, { lean, wristDir, extend }) => {
  const sgn = stance === Stance.RIGHT ? -1 : 1; // grip side in x
  const l = Array.from({ length: 33 }, () => lm(0, 0, 0, 0.9));
  const sY = SHOULDER_Y * Math.cos(lean);
  const sZ = -(-SHOULDER_Y) * Math.sin(lean); // forward lean moves shoulders toward -z
  l[11] = lm(0.2, sY, sZ); // L shoulder
  l[12] = lm(-0.2, sY, sZ); // R shoulder
  l[23] = lm(0.1, 0, 0);
  l[24] = lm(-0.1, 0, 0);
  l[0] = lm(0, sY - 0.25, sZ);
  const sh = [sgn * 0.2, sY, sZ];
  // Non-grip arm hangs relaxed at the side.
  const off = stance === Stance.RIGHT ? { e: 13, w: 15, s: 1 } : { e: 14, w: 16, s: -1 };
  l[off.e] = lm(off.s * 0.22, sY + 0.28, sZ - 0.05);
  l[off.w] = lm(off.s * 0.2, sY + 0.52, sZ - 0.12);
  // Grip arm: two-bone IK, so the segment lengths stay anatomical (0.30 + 0.27).
  const dir = unit(wristDir(sgn));
  const d = Math.min((UPPER + FORE) * extend, UPPER + FORE - 1e-4);
  const wrist = [sh[0] + dir[0] * d, sh[1] + dir[1] * d, sh[2] + dir[2] * d];
  const a = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
  const hint = [sgn * 0.6, 0.8, 0.2]; // elbows point out and down
  const dot = hint[0] * dir[0] + hint[1] * dir[1] + hint[2] * dir[2];
  const perp = unit(hint.map((c, i) => c - dot * dir[i]));
  const elbow = sh.map((c, i) => c + dir[i] * a + perp[i] * h);
  const gi = stance === Stance.RIGHT ? { e: 14, w: 16 } : { e: 13, w: 15 };
  l[gi.e] = lm(...elbow);
  l[gi.w] = lm(...wrist);
  for (const [i, y] of [[25, 0.45], [26, 0.45], [27, 0.95], [28, 0.95]]) l[i] = lm(i % 2 ? 0.18 : -0.18, y, 0);
  return l;
};

/** Natural chest-front swing: guard -> backlift -> downswing -> follow-through. */
const swingFrames = (stance) => {
  // Arm direction x: +s is outward (away from the body midline), -s inward.
  const guard = { lean: 0.05, extend: 0.62, wristDir: (s) => [-s * 0.15, 0.5, -0.85] };
  const back = { lean: 0.0, extend: 0.6, wristDir: (s) => [s * 0.45, -0.5, -0.4] };
  const mid = { lean: 0.45, extend: 0.9, wristDir: (s) => [s * 0.35, 0.7, -0.7] };
  const low = { lean: 0.85, extend: 1.0, wristDir: (s) => [-s * 0.2, 1.0, -0.3] };
  const follow = { lean: 0.6, extend: 0.85, wristDir: (s) => [-s * 0.6, 0.2, -0.8] };
  const mix = (a, b, t) => ({
    lean: a.lean + (b.lean - a.lean) * t,
    extend: a.extend + (b.extend - a.extend) * t,
    wristDir: (s) => a.wristDir(s).map((c, i) => c + (b.wristDir(s)[i] - c) * t),
  });
  const seq = [];
  const push = (a, b, n, tag) => {
    for (let i = 1; i <= n; i++) seq.push({ tag, pose: mix(a, b, i / n) });
  };
  for (let i = 0; i < 45; i++) seq.push({ tag: 'guard', pose: guard });
  push(guard, back, 8, 'backlift');
  push(back, mid, 3, 'down');
  push(mid, low, 3, 'down');
  push(low, follow, 6, 'follow');
  return seq.map(({ tag, pose }) => ({ tag, landmarks: humanFrame(stance, pose) }));
};

// ---------------------------------------------------------------------------
// Renderer pipeline mirror (components/Avatar.tsx): local = (x, -y, -z) * size,
// root group at (lateralBase + offsetX, size, CREASE_Z) rotated 180 deg about Y.
// ---------------------------------------------------------------------------
const toSeated = (frame) => {
  const image = frame.map((p) => ({ x: 0.5 + p.x, y: 0.3 + p.y, z: p.z, visibility: p.visibility }));
  return adaptSeatedLandmarks(image);
};

const runSwing = (stance, { sitting, size, offsetX, offsetY = 0, lateralBase }) => {
  const hand = stance === Stance.RIGHT ? 'right' : 'left';
  const solver = new BatTransformSolver();
  if (sitting) solver.thresholdScale = 0.7;
  const V = () => new THREE.Vector3();
  const joints = {
    lShoulder: V(), rShoulder: V(), lElbow: V(), rElbow: V(), lWrist: V(), rWrist: V(), lHip: V(), rHip: V(),
  };
  const key = { 11: 'lShoulder', 12: 'rShoulder', 13: 'lElbow', 14: 'rElbow', 15: 'lWrist', 16: 'rWrist', 23: 'lHip', 24: 'rHip' };
  const rootX = lateralBase + offsetX;
  const rootY = size + offsetY;
  const toWorld = (v) => ({ x: rootX - v.x, y: rootY + v.y, z: CREASE_Z - v.z });
  const pos = V();
  const quat = new THREE.Quaternion();
  const out = [];
  for (const { tag, landmarks } of swingFrames(stance)) {
    const frame = sitting ? toSeated(landmarks) : landmarks;
    for (const [i, name] of Object.entries(key)) {
      joints[name].set(frame[i].x * size, -frame[i].y * size, -frame[i].z * size);
    }
    solver.notePoseFrame(joints, hand, DT);
    assert.ok(solver.solve(joints, hand, pos, quat), 'solver failed');
    const toeLocal = new THREE.Vector3(0, BAT_BLADE_FRACTION * size, 0).applyQuaternion(quat).add(pos);
    out.push({ tag, frame, grip: toWorld(pos), toe: toWorld(toeLocal) });
  }
  return out;
};

/** PRO-mode blade half width (Avatar.tsx: batWidth 0.12 * size / 2). */
const BLADE_HALF_WIDTH = 0.06;

/** Union coverage of the blade face x within a y band, over the given frames. */
const coverage = (frames, yLo, yHi, size) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const { grip, toe } of frames) {
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      const y = grip.y + (toe.y - grip.y) * t;
      if (y < yLo || y > yHi) continue;
      const x = grip.x + (toe.x - grip.x) * t;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  return { lo: lo - BLADE_HALF_WIDTH * size, hi: hi + BLADE_HALF_WIDTH * size };
};

console.log('\n--- crease calibration ---');

report('stance side: right-hander on -X, left-hander on +X', () => {
  assert.ok(cal.lateralBaseFor(Stance.RIGHT) < 0);
  assert.ok(cal.lateralBaseFor(Stance.LEFT) > 0);
  assert.equal(cal.lateralBaseFor(Stance.RIGHT), -cal.lateralBaseFor(Stance.LEFT));
});

report('framing pill: ready / raise-hands / step-in', () => {
  const base = humanFrame(Stance.RIGHT, { lean: 0, extend: 0.6, wristDir: () => [0, 0.5, -0.85] });
  assert.equal(cal.framingStatus(base, Stance.RIGHT), 'ready');
  const noWrist = base.map((p, i) => (i === 16 ? { ...p, visibility: 0.2 } : p));
  assert.equal(cal.framingStatus(noWrist, Stance.RIGHT), 'raise-hands');
  const noShoulder = base.map((p, i) => (i === 11 ? { ...p, visibility: 0.2 } : p));
  assert.equal(cal.framingStatus(noShoulder, Stance.RIGHT), 'step-in');
  assert.equal(cal.framingStatus(null, Stance.RIGHT), 'step-in');
});

const guardFrame = (stance, jitter = 0) =>
  swingFrames(stance)[0].landmarks.map((p) => ({ ...p, x: p.x + jitter }));

report('hold: steady guard locks after 1.5 s, not before', () => {
  const c = new cal.CreaseCalibrator();
  const f = guardFrame(Stance.RIGHT);
  let frames = 0;
  while (!c.locked && frames < 200) {
    c.update(f, Stance.RIGHT, DT);
    frames += 1;
  }
  assert.ok(Math.abs(frames * DT - cal.HOLD_SECONDS) < 2 * DT, `locked after ${frames * DT}s`);
  const mid = new cal.CreaseCalibrator();
  for (let i = 0; i < 20; i++) mid.update(f, Stance.RIGHT, DT);
  assert.ok(mid.progress > 0.3 && mid.progress < 0.6, `progress ${mid.progress}`);
});

report('hold: a moving wrist restarts the hold', () => {
  const c = new cal.CreaseCalibrator();
  const f = guardFrame(Stance.RIGHT);
  for (let i = 0; i < 30; i++) c.update(f, Stance.RIGHT, DT);
  assert.ok(c.progress > 0.5);
  const moved = f.map((p, i) => (i === 16 ? { ...p, x: p.x - 0.3 } : p));
  c.update(moved, Stance.RIGHT, DT);
  assert.ok(c.progress < 0.1, `progress after move ${c.progress}`);
});

report('hold: losing the wrist or shoulders resets progress', () => {
  const c = new cal.CreaseCalibrator();
  const f = guardFrame(Stance.RIGHT);
  for (let i = 0; i < 30; i++) c.update(f, Stance.RIGHT, DT);
  c.update(f.map((p, i) => (i === 16 ? { ...p, visibility: 0.1 } : p)), Stance.RIGHT, DT);
  assert.equal(c.progress, 0);
  assert.equal(c.framing, 'raise-hands');
});

report('hold: menu interaction pauses the hold for 1.5 s', () => {
  const c = new cal.CreaseCalibrator();
  const f = guardFrame(Stance.RIGHT);
  for (let i = 0; i < 30; i++) c.update(f, Stance.RIGHT, DT);
  c.notifyInteraction();
  assert.equal(c.progress, 0);
  for (let i = 0; i < 40; i++) c.update(f, Stance.RIGHT, DT); // 1.33 s: still paused
  assert.equal(c.progress, 0);
  for (let i = 0; i < 90; i++) c.update(f, Stance.RIGHT, DT);
  assert.ok(c.locked, 'hold resumes after the pause');
});

report('result: null before any stable guard, then available for manual PLAY BALL', () => {
  const c = new cal.CreaseCalibrator();
  assert.equal(c.result(Stance.RIGHT, false), null);
  const f = guardFrame(Stance.RIGHT);
  for (let i = 0; i < 12; i++) c.update(f, Stance.RIGHT, DT);
  const r = c.result(Stance.RIGHT, false);
  assert.ok(r && r.size >= cal.SIZE_MIN && r.size <= cal.SIZE_MAX);
});

report('size: normalises reach and clamps', () => {
  const ref = cal.sizeForArm(UPPER + FORE);
  assert.ok(Math.abs(ref - cal.TARGET_REACH / (UPPER + FORE + BAT_BLADE_FRACTION)) < 1e-9);
  assert.ok(cal.sizeForArm(0.9) < ref && cal.sizeForArm(0.4) > ref, 'longer arm -> smaller avatar');
  assert.equal(cal.sizeForArm(5), cal.SIZE_MIN);
  assert.equal(cal.sizeForArm(0.05), cal.SIZE_MAX);
  assert.equal(cal.sizeForArm(NaN), cal.SIZE_MAX);
});

const CASES = [
  { stance: Stance.RIGHT, sitting: false },
  { stance: Stance.LEFT, sitting: false },
  { stance: Stance.RIGHT, sitting: true },
  { stance: Stance.LEFT, sitting: true },
];
const label = ({ stance, sitting }) => `${stance === Stance.RIGHT ? 'RHB' : 'LHB'} ${sitting ? 'sitting' : 'standing'}`;

const calibrate = ({ stance, sitting }) => {
  const c = new cal.CreaseCalibrator();
  const f = swingFrames(stance)[0].landmarks;
  for (let i = 0; i < 48; i++) c.update(sitting ? toSeated(f) : f, stance, DT);
  assert.ok(c.locked, 'guard did not lock');
  return c.result(stance, sitting);
};

for (const tc of CASES) {
  report(`guard anchor + sweep: ${label(tc)}`, () => {
    const r = calibrate(tc);
    const frames = runSwing(tc.stance, { sitting: tc.sitting, size: r.size, offsetX: r.offsetX, offsetY: r.offsetY, lateralBase: cal.lateralBaseFor(tc.stance) });
    const guard = frames[40];
    assert.ok(Math.abs(guard.grip.x) < 0.02, `guard grip x ${guard.grip.x.toFixed(3)}`);
    const down = frames.filter((f) => f.tag === 'down' || f.tag === 'follow');
    const cov = coverage(down, 0.15, 0.8, r.size);
    const need = STUMP_XS[2];
    assert.ok(cov.lo <= -need && cov.hi >= need, `blade x [${cov.lo.toFixed(3)}, ${cov.hi.toFixed(3)}] must cover [-0.11, 0.11]`);
    const minToeY = Math.min(...down.map((f) => f.toe.y));
    assert.ok(minToeY <= 0.18, `toe min y ${minToeY.toFixed(3)} > 0.18`);
    assert.ok(tc.sitting ? r.offsetY < 0 : r.offsetY === 0, `offsetY ${r.offsetY}`);
    console.log(`        size ${r.size.toFixed(2)} shift (${r.offsetX.toFixed(2)}, ${r.offsetY.toFixed(2)}) blade x [${cov.lo.toFixed(2)}, ${cov.hi.toFixed(2)}] toe min y ${minToeY.toFixed(2)}`);
  });
}

report('control: legacy stance side + no calibration misses the stump corridor', () => {
  let missed = 0;
  for (const tc of CASES.filter((c) => !c.sitting)) {
    const legacyBase = tc.stance === Stance.RIGHT ? 0.45 : -0.45;
    const frames = runSwing(tc.stance, { sitting: false, size: 0.8, offsetX: 0, lateralBase: legacyBase });
    const cov = coverage(frames.filter((f) => f.tag === 'down' || f.tag === 'follow'), 0.15, 0.8, 0.8);
    if (!(cov.lo <= -STUMP_XS[2] && cov.hi >= STUMP_XS[2])) missed += 1;
    console.log(`        legacy ${label(tc)}: blade x [${cov.lo.toFixed(2)}, ${cov.hi.toFixed(2)}]`);
  }
  assert.ok(missed >= 1, 'legacy layout unexpectedly covers the stumps for both stances');
});

if (failures > 0) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll crease calibration checks passed.');
