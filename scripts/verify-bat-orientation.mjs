/**
 * Headless sanity check for services/batTransform.ts — the grip-anchored
 * bat whose blade is framed by a two-segment arm hinge (forearm + upper
 * arm) and a phase-aware, research-pinned wrist cock (90° stance ->
 * 75° lag -> 15° impact; McErlain-Naylor et al. 2021, Peploe et al.
 * 2019). Replaced the old midWrist + two-wrist cross construction, then
 * the rigid 90°-to-forearm lock.
 *
 * Bundles the pure module with esbuild (already a vite dependency — no new
 * packages) and exercises the solver with synthetic joint sets:
 *
 *   1. grip anchor   -> bat position == selected wrist, exactly (both hands)
 *   2. 90 degrees    -> AT REST (swingBlend 0, straight arm) the blade is
 *      exactly perpendicular to the grip forearm — bit-identical idle —
 *      in a stance, arms-at-sides (forward fallback) and a raised drive
 *   3. correct side  -> grip on the stance side of the body midline;
 *      blade never below horizontal (up-reference side is deterministic)
 *   4. mirror        -> left-handed result == mirror of right-handed on a
 *      symmetric pose (deterministic sign, can never flip to the wrong
 *      side), and switching handedness flips the grip side exactly
 *   5. degenerate    -> collapsed forearm/shoulders/torso, non-finite
 *      joints -> solve() false, outputs untouched
 *   6. pipeline      -> standing world landmarks and seated-adapted
 *      landmarks keep anchor + 90° through the renderer's coordinate map
 *   7. swing         -> synthetic fast-downward wrist motion uncocks the
 *      blade below horizontal (angle == cock(blend) against the hinge,
 *      anchor intact); slow motion keeps the stance blade; backlift only
 *      cocks into lag; seated threshold scaling; reset and stall release
 *   8. hinge         -> tucked elbow: grip axis IS the forearm/upper-arm
 *      hinge (not the bare forearm), blade perpendicular to the hinge at
 *      rest, straight arm -> hinge bit-equals the forearm
 *   9. research pins -> full downswing ends at the measured impact cock
 *      (15° ± 2) via the measured lag zone (75° ± 2)
 *
 * Run: npm run verify:bat
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache');

await build({
  entryPoints: {
    'bat-transform.bundle': path.join(root, 'services', 'batTransform.ts'),
    'tracking-mode.bundle': path.join(root, 'services', 'trackingMode.ts'),
    'bat-contact.bundle': path.join(root, 'services', 'shotPhysics.ts'),
    'bat-smoothing.bundle': path.join(root, 'services', 'poseSmoothing.ts'),
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outdir: cacheDir,
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const { BatTransformSolver } = await import(pathToFileURL(path.join(cacheDir, 'bat-transform.bundle.mjs')).href);
const { adaptSeatedLandmarks } = await import(pathToFileURL(path.join(cacheDir, 'tracking-mode.bundle.mjs')).href);
const { BAT_BLADE_FRACTION, CREASE_Z, createSweptBatCollider, createImpactResult } =
  await import(pathToFileURL(path.join(cacheDir, 'bat-contact.bundle.mjs')).href);
const { LandmarkSmoother, WORLD_SPACE_ARM_SMOOTHING } =
  await import(pathToFileURL(path.join(cacheDir, 'bat-smoothing.bundle.mjs')).href);
const THREE = await import('three');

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

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const PERP_TOL = 1e-7;
const CLOSE_TOL = 1e-9;
const solver = new BatTransformSolver();

const solve = (joints, hand) => {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const ok = solver.solve(joints, hand, pos, quat);
  const axis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(quat);
  return { ok, pos, quat, batX: axis(1, 0, 0), batY: axis(0, 1, 0), batZ: axis(0, 0, 1) };
};

const wristOf = (joints, hand) => (hand === 'right' ? joints.rWrist : joints.lWrist);
const forearmOf = (joints, hand) =>
  new THREE.Vector3().subVectors(
    hand === 'right' ? joints.rWrist : joints.lWrist,
    hand === 'right' ? joints.rElbow : joints.lElbow,
  ).normalize();
const bodyUpOf = (j) =>
  new THREE.Vector3().addVectors(j.lShoulder, j.rShoulder)
    .sub(new THREE.Vector3().addVectors(j.lHip, j.rHip)).normalize();

// Mirrors of the solver's two-segment hinge and phase-aware cock — keep
// the formulas in lockstep with services/batTransform.ts.
const HINGE_MAX = 0.5, ELBOW_HINGE_START = 120, ELBOW_HINGE_FULL = 60;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const hingeOf = (joints, hand) => {
  const S = hand === 'right' ? joints.rShoulder : joints.lShoulder;
  const E = hand === 'right' ? joints.rElbow : joints.lElbow;
  const W = hand === 'right' ? joints.rWrist : joints.lWrist;
  const f = new THREE.Vector3().subVectors(W, E).normalize();
  const e = new THREE.Vector3().subVectors(E, S);
  if (e.lengthSq() < 1e-12) return f;
  e.normalize();
  const cosFlex = Math.max(-1, Math.min(1, -e.dot(f)));
  const flexDeg = (Math.acos(cosFlex) * 180) / Math.PI;
  const w = HINGE_MAX * clamp01((ELBOW_HINGE_START - flexDeg) / (ELBOW_HINGE_START - ELBOW_HINGE_FULL));
  if (w <= 0) return f;
  return f.lerp(e, w).normalize();
};
const COCK_STANCE = 90, COCK_LAG = 75, COCK_IMPACT = 15, LAG_BLEND_END = 0.3;
const smooth01 = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const cockDegOf = (blend) =>
  blend <= 0 ? COCK_STANCE
    : blend <= LAG_BLEND_END
      ? COCK_STANCE + (COCK_LAG - COCK_STANCE) * smooth01(blend / LAG_BLEND_END)
      : COCK_LAG + (COCK_IMPACT - COCK_LAG) * smooth01((blend - LAG_BLEND_END) / (1 - LAG_BLEND_END));
const degOf = (a, b) => (a.angleTo(b) * 180) / Math.PI;
const closeTo = (a, b, tol = CLOSE_TOL) =>
  Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol && Math.abs(a.z - b.z) < tol;

// ---------------------------------------------------------------------------
// Synthetic joint sets, avatar-local space, anatomically consistent:
// anatomical right = +x (landmark 12 side), up = +y, chest = -z.
// stance + arms-at-sides are symmetric about x = 0 for the mirror tests.
// ---------------------------------------------------------------------------

/** Mirror-symmetric batting stance: elbows bent, hands low in front. */
const stanceJoints = () => ({
  lShoulder: v(-0.20, 0.55, 0), rShoulder: v(0.20, 0.55, 0),
  lElbow: v(-0.24, 0.30, -0.06), rElbow: v(0.24, 0.30, -0.06),
  lWrist: v(-0.10, 0.12, -0.28), rWrist: v(0.10, 0.12, -0.28),
  lHip: v(-0.12, 0.0, -0.02), rHip: v(0.12, 0.0, -0.02),
});

/** Symmetric, forearms hanging straight down (up-reference degenerate). */
const armsAtSidesJoints = () => ({
  lShoulder: v(-0.20, 0.55, 0), rShoulder: v(0.20, 0.55, 0),
  lElbow: v(-0.23, 0.30, 0.0), rElbow: v(0.23, 0.30, 0.0),
  lWrist: v(-0.25, 0.06, -0.01), rWrist: v(0.25, 0.06, -0.01),
  lHip: v(-0.12, 0.0, 0.0), rHip: v(0.12, 0.0, 0.0),
});

/** Asymmetric raised-bat drive (right-handed backlift, hands high). */
const driveJoints = () => ({
  lShoulder: v(-0.20, 0.55, 0), rShoulder: v(0.20, 0.55, 0),
  lElbow: v(-0.24, 0.34, -0.10), rElbow: v(0.24, 0.60, 0.02),
  lWrist: v(-0.10, 0.20, -0.26), rWrist: v(0.16, 0.86, 0.18),
  lHip: v(-0.12, 0.0, 0.0), rHip: v(0.12, 0.0, 0.0),
});

const POSES = [
  ['stance', stanceJoints],
  ['arms at sides', armsAtSidesJoints],
  ['raised-bat drive', driveJoints],
];

// ---------------------------------------------------------------------------
console.log('\n--- grip anchor ---');
report('bat position is exactly the selected wrist (both hands, all poses)', () => {
  for (const [, make] of POSES) {
    const j = make();
    for (const hand of ['right', 'left']) {
      const r = solve(j, hand);
      assert.ok(r.ok, `${hand} solve failed`);
      assert.ok(r.pos.distanceTo(wristOf(j, hand)) < 1e-12,
        `${hand}: anchor drift ${r.pos.distanceTo(wristOf(j, hand))}`);
    }
  }
});

console.log('\n--- 90 degrees against the forearm (at rest: blend 0, straight arm) ---');
for (const [name, make] of POSES) {
  report(`${name}: blade axis exactly perpendicular to the grip forearm`, () => {
    // All three poses keep the elbow straighter than the hinge band and
    // run at swingBlend 0, so the hinge IS the forearm and the cock is
    // exactly 90° — the bit-identical idle path.
    for (const hand of ['right', 'left']) {
      const j = make();
      const r = solve(j, hand);
      assert.ok(r.ok, `${hand} solve failed`);
      const dot = r.batY.dot(forearmOf(j, hand));
      assert.ok(Math.abs(dot) < PERP_TOL, `${hand}: |blade.forearm| ${dot}`);
    }
  });
}
report('bat local X axis is the forearm axis (basis construction)', () => {
  const j = stanceJoints();
  for (const hand of ['right', 'left']) {
    const r = solve(j, hand);
    assert.ok(r.batX.distanceTo(forearmOf(j, hand)) < CLOSE_TOL,
      `${hand}: X != forearm`);
  }
});
report('arms at sides: near-vertical forearm falls back to chest-forward blade', () => {
  for (const hand of ['right', 'left']) {
    const j = armsAtSidesJoints();
    const r = solve(j, hand);
    assert.ok(r.ok, `${hand} solve failed`);
    const fwd = new THREE.Vector3().crossVectors(
      bodyUpOf(j),
      new THREE.Vector3().subVectors(j.rShoulder, j.lShoulder).normalize(),
    ).normalize();
    assert.ok(r.batY.dot(fwd) > 0.9, `${hand}: blade not forward (dot ${r.batY.dot(fwd)})`);
  }
});

console.log('\n--- correct side per handedness ---');
report('grip sits on the stance side of the body midline', () => {
  const j = stanceJoints();
  const mid = new THREE.Vector3().addVectors(j.lShoulder, j.rShoulder).multiplyScalar(0.5);
  const side = new THREE.Vector3().subVectors(j.rShoulder, j.lShoulder).normalize(); // anatomical right
  const dR = new THREE.Vector3().subVectors(solve(j, 'right').pos, mid).dot(side);
  const dL = new THREE.Vector3().subVectors(solve(j, 'left').pos, mid).dot(side);
  assert.ok(dR > 0, `right-handed grip not on the right side (${dR})`);
  assert.ok(dL < 0, `left-handed grip not on the left side (${dL})`);
});
report('blade never points below horizontal; plumb in stance and drive', () => {
  for (const [name, make] of POSES) {
    for (const hand of ['right', 'left']) {
      const j = make();
      const r = solve(j, hand);
      const dot = r.batY.dot(bodyUpOf(j));
      assert.ok(dot > -CLOSE_TOL, `${name} ${hand}: blade dips below horizontal (${dot})`);
      if (name !== 'arms at sides') {
        assert.ok(dot > 0.3, `${name} ${hand}: blade not plumb enough (${dot})`);
      }
    }
  }
});

console.log('\n--- mirror determinism ---');
report('left-handed result mirrors right-handed on a symmetric pose', () => {
  const j = stanceJoints(); // symmetric about x = 0
  const R = solve(j, 'right');
  const L = solve(j, 'left');
  // Reflection M = flip x. Polar vectors (anchor, forearm=X, blade=Y)
  // mirror as (-x, y, z); the face normal Z = X x Y picks up the
  // reflection's determinant sign and mirrors as (x, -y, -z).
  const mirrorPolar = (p) => v(-p.x, p.y, p.z);
  const mirrorAxial = (p) => v(p.x, -p.y, -p.z);
  assert.ok(closeTo(L.pos, mirrorPolar(R.pos)), `anchor ${JSON.stringify(L.pos)} vs mirrored ${JSON.stringify(R.pos)}`);
  assert.ok(closeTo(L.batX, mirrorPolar(R.batX)), 'forearm (X)');
  assert.ok(closeTo(L.batY, mirrorPolar(R.batY)), 'blade (Y)');
  assert.ok(closeTo(L.batZ, mirrorAxial(R.batZ)), 'face (Z)');
});
report('switching handedness flips the grip side exactly', () => {
  const j = stanceJoints();
  const R = solve(j, 'right').pos;
  const L = solve(j, 'left').pos;
  assert.ok(R.x > 0 && L.x < 0, `grips not on opposite sides (${R.x}, ${L.x})`);
  assert.ok(Math.abs(R.x + L.x) < 1e-12 && Math.abs(R.y - L.y) < 1e-12 && Math.abs(R.z - L.z) < 1e-12,
    `not an exact flip (${JSON.stringify(R)} vs ${JSON.stringify(L)})`);
});

console.log('\n--- degenerate frames ---');
report('collapsed forearm -> false, outputs untouched', () => {
  const j = stanceJoints();
  j.rWrist = j.rElbow.clone();
  const pos = v(9, 9, 9);
  const quat = new THREE.Quaternion(0.5, 0.5, 0.5, 0.5);
  assert.equal(solver.solve(j, 'right', pos, quat), false);
  assert.ok(pos.equals(v(9, 9, 9)), 'position mutated');
  assert.ok(quat.equals(new THREE.Quaternion(0.5, 0.5, 0.5, 0.5)), 'quaternion mutated');
});
report('non-finite joints -> false', () => {
  const j = stanceJoints();
  j.lShoulder.set(NaN, 0, 0);
  assert.equal(solver.solve(j, 'right', v(0, 0, 0), new THREE.Quaternion()), false);
});
report('collapsed shoulder line -> false', () => {
  const j = stanceJoints();
  j.rShoulder = j.lShoulder.clone();
  assert.equal(solver.solve(j, 'right', v(0, 0, 0), new THREE.Quaternion()), false);
});
report('collapsed torso (midShoulder == midHip) -> false', () => {
  const j = stanceJoints();
  j.lHip = v(-0.16, 0.55, 0);
  j.rHip = v(0.16, 0.55, 0);
  assert.equal(solver.solve(j, 'right', v(0, 0, 0), new THREE.Quaternion()), false);
});

// ---------------------------------------------------------------------------
console.log('\n--- renderer pipeline mapping (standing + seated) ---');
// Mirror Avatar.tsx getPos for 'world'-space frames (x, -y, -z) * size.
const SIZE = 0.85;
const mapWorld = (p) => v(p.x * SIZE, -p.y * SIZE, -p.z * SIZE);
const jointsFromLandmarks = (lms, map) => ({
  lShoulder: map(lms[11]), rShoulder: map(lms[12]),
  lElbow: map(lms[13]), rElbow: map(lms[14]),
  lWrist: map(lms[15]), rWrist: map(lms[16]),
  lHip: map(lms[23]), rHip: map(lms[24]),
});

/** 33 hip-anchored metric landmarks (MediaPipe world convention: anatomical
 *  right = smaller x — the solver derives side from the data either way). */
function worldLandmarks() {
  const l = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.95 }));
  l[11] = { x: 0.21, y: 0.55, z: 0, visibility: 0.95 };   // L shoulder (anatomical left)
  l[12] = { x: -0.21, y: 0.55, z: 0, visibility: 0.95 };  // R shoulder
  l[13] = { x: 0.26, y: 0.32, z: 0.08, visibility: 0.95 };
  l[14] = { x: -0.26, y: 0.32, z: 0.08, visibility: 0.95 };
  l[15] = { x: 0.12, y: 0.14, z: 0.30, visibility: 0.95 };
  l[16] = { x: -0.12, y: 0.14, z: 0.30, visibility: 0.95 };
  l[23] = { x: 0.12, y: 0, z: 0, visibility: 0.95 };
  l[24] = { x: -0.12, y: 0, z: 0, visibility: 0.95 };
  return l;
}

// As in Avatar, rotate the solved grip and blade into pitch space.
const pitchYaw = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), Math.PI);
function publishBat(collider, bat, pos, q, size, ms) {
  collider.beginFrame(bat.gripVisibility, ms);
  collider.swingBlend = bat.swingBlend;
  const grip = pos.clone().applyQuaternion(pitchYaw).add(v(0, size, CREASE_Z));
  const orientation = q.clone().premultiply(pitchYaw);
  const blade = v(0, 1, 0).applyQuaternion(orientation);
  const face = v(0, 0, 1).applyQuaternion(orientation);
  const { sample } = collider;
  Object.assign(sample.gripWorld, grip);
  Object.assign(sample.toeWorld, grip.clone().addScaledVector(blade, BAT_BLADE_FRACTION * size));
  Object.assign(sample.faceNormalWorld, face);
  return { blade, face };
}

// Replay a fixed delivery, independent of the solved blade.
function straightDrive(hand, line, speed, visibility = 0.95, support = 0.95) {
  const bat = new BatTransformSolver();
  const collider = createSweptBatCollider();
  const out = createImpactResult();
  const pos = v(), q = new THREE.Quaternion();
  const dt = 1 / 30;
  for (let frame = -5; frame <= 1; frame++) {
    const l = worldLandmarks();
    // World landmarks are Y-down, with the hip midpoint at zero.
    for (const k of [11, 12, 13, 14]) l[k].y *= -1;
    const w = hand === 'right' ? 16 : 15;
    const z = -0.25 - speed * frame * dt;
    l[w] = { x: 0, y: 0.06, z, visibility };
    l[hand === 'right' ? 15 : 16] = { x: 0.025, y: -0.05, z, visibility: support };
    const j = jointsFromLandmarks(l, mapWorld);
    bat.notePoseFrame(j, hand, dt, visibility, support);
    assert.ok(bat.solve(j, hand, pos, q));
    assert.ok(pos.distanceTo(mapWorld(l[w])) < CLOSE_TOL);
    const { blade, face } = publishBat(collider, bat, pos, q, SIZE, (frame + 5) * dt * 1000);
    assert.ok(blade.y < -0.95, `blade not down: ${blade.y}`);
    assert.ok(face.z < -0.95, `face not toward bowler: ${face.z}`);
    const ball = v(line, 0.36, CREASE_Z - 0.25 * SIZE + 18 * frame * dt);
    if (collider.test(dt, ball, v(0, 0, 18), 0.036, 0.06 * SIZE, 0.05 * SIZE, out)) {
      assert.ok(out.exitVelocity.z < 0, 'delivery must travel back up the pitch');
      return true;
    }
  }
  return false;
}

for (const hand of ['right', 'left']) {
  report(`${hand}: held and forward blade-down drives hit on line and miss off line`, () => {
    for (const speed of [0, 1.5]) {
      assert.equal(straightDrive(hand, 0, speed), true);
      assert.equal(straightDrive(hand, 0.3, speed), false);
      // Partial grip occlusion in shot 04, 21.50s: the upper hand is still clear.
      assert.equal(straightDrive(hand, 0, speed, 0.39, 0.63), true);
    }
  });
}

// KExVvhIESKA, 640x360 at 30 fps, centre square crop. MediaPipe Pose 0.10.21
// (complexity 1, smoothing on), tracking from frames 180, 322 and 600.
// Each clip spans contact -10 through +2. Rows store world XYZ in mm for
// shoulders, elbows, wrists and hips (L then R), then wrist visibility ×1000.
const strokes = JSON.parse(readFileSync(new URL('./fixtures/bat-strokes.json', import.meta.url), 'utf8'));
const jointIds = [11, 12, 13, 14, 15, 16, 23, 24];

function replayStroke(frame, x, y, z) {
  const dt = 1 / 30, size = 0.8;
  const smoother = new LandmarkSmoother(WORLD_SPACE_ARM_SMOOTHING);
  const bat = new BatTransformSolver(), collider = createSweptBatCollider();
  const out = createImpactResult();
  const pos = v(), q = new THREE.Quaternion();
  for (const [index, row] of strokes[frame].entries()) {
    assert.equal(row.length, jointIds.length * 3 + 2);
    const offset = index - 10;
    const ms = (frame + offset) * dt * 1000;
    const landmarks = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    jointIds.forEach((id, i) => {
      const k = i * 3;
      landmarks[id] = { x: row[k] / 1000, y: row[k + 1] / 1000, z: row[k + 2] / 1000 };
    });
    smoother.filter(landmarks, ms);
    const joints = jointsFromLandmarks(landmarks, p => v(p.x, -p.y, -p.z).multiplyScalar(size));
    const [leftVisibility, rightVisibility] = row.slice(-2);
    bat.notePoseFrame(joints, 'right', dt, rightVisibility / 1000, leftVisibility / 1000);
    assert.ok(bat.solve(joints, 'right', pos, q));
    publishBat(collider, bat, pos, q, size, ms);
    const ball = v(x, y, z + 18 * offset * dt);
    if (collider.test(dt, ball, v(0, 0, 18), 0.036, 0.06 * size, 0.05 * size, out)) {
      return { frame: frame + offset, u: out.u };
    }
  }
  return null;
}

// Frozen virtual deliveries in metres, independent of the solved bat.
// u measures distance along the bat, from grip (0) to toe (1).
for (const [frame, x, y, z, expectedU] of [
  [212, 0.18, 0.46, 0.02, 0.87],
  [365, 0.31, 0.79, -0.07, 0.40],
  [645, 0.18, 0.50, 0.11, 0.63],
]) {
  report(`recorded frame ${frame}: contact near u=${expectedU}, misses on both sides`, () => {
    const hit = replayStroke(frame, x, y, z);
    assert.equal(hit?.frame, frame, 'expected first contact on the recorded frame');
    assert.ok(Math.abs(hit.u - expectedU) < 0.05, `unexpected contact u=${hit.u}`);
    for (const dx of [-0.30, 0.30]) assert.equal(replayStroke(frame, x + dx, y, z), null);
  });
}

report('a missing, separated or raised grip cannot borrow visibility from the other hand', () => {
  const bat = new BatTransformSolver();
  const j = stanceJoints();
  const pos = v(), q = new THREE.Quaternion();
  for (const [top, visibility] of [
    [v(0.1, 0.23, -0.28), 0.05],
    [v(-0.25, 0.23, -0.28), 0.39],
    [v(0.1, 0.23, 0.1), 0.39],
    [v(0.1, 0, -0.28), 0.39],
  ]) {
    j.lWrist = top;
    bat.notePoseFrame(j, 'right', 1 / 30, visibility, 0.95);
    assert.ok(bat.solve(j, 'right', pos, q));
    assert.equal(bat.gripVisibility, visibility);
    assert.ok(q.angleTo(solve(j, 'right').quat) < 1e-7);
  }
});

report('depth dropout releases the blade gradually without preserving contact confidence', () => {
  const bat = new BatTransformSolver();
  const j = stanceJoints();
  const pos = v(), q = new THREE.Quaternion();
  j.lWrist.set(0.1, 0.23, -0.28);
  bat.notePoseFrame(j, 'right', 1 / 30, 0.39, 0.63);
  j.lWrist.z += 0.35;
  bat.notePoseFrame(j, 'right', 1 / 30, 0.39, 0.63);
  assert.ok(bat.solve(j, 'right', pos, q));
  assert.ok(v(0, 1, 0).applyQuaternion(q).y < -0.9);
  assert.equal(bat.gripVisibility, 0.39);
  bat.resetSwing();
  assert.ok(bat.solve(j, 'right', pos, q));
  assert.ok(q.angleTo(solve(j, 'right').quat) < 1e-7);
});

report('standing world landmarks: anchor + 90° survive the renderer mapping', () => {
  const lms = worldLandmarks();
  const j = jointsFromLandmarks(lms, mapWorld);
  for (const hand of ['right', 'left']) {
    const r = solve(j, hand);
    assert.ok(r.ok, `${hand} solve failed`);
    const w = hand === 'right' ? 16 : 15;
    assert.ok(r.pos.distanceTo(mapWorld(lms[w])) < 1e-12, `${hand}: anchor drift`);
    const dot = r.batY.dot(forearmOf(j, hand));
    assert.ok(Math.abs(dot) < PERP_TOL, `${hand}: |blade.forearm| ${dot}`);
  }
});

/** Seated-at-desk frame: normalized image landmarks, lower body occluded. */
function seatedImageLandmarks() {
  const l = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.3, z: 0, visibility: 0.95 }));
  l[11] = { x: 0.40, y: 0.30, z: 0, visibility: 0.95 };
  l[12] = { x: 0.60, y: 0.30, z: 0, visibility: 0.95 };
  l[13] = { x: 0.36, y: 0.42, z: -0.05, visibility: 0.95 };
  l[14] = { x: 0.64, y: 0.42, z: -0.05, visibility: 0.95 };
  l[15] = { x: 0.42, y: 0.52, z: -0.12, visibility: 0.95 };
  l[16] = { x: 0.58, y: 0.52, z: -0.12, visibility: 0.95 };
  l[23] = { x: 0.46, y: 1.20, z: 0, visibility: 0.1 };
  l[24] = { x: 0.54, y: 1.20, z: 0, visibility: 0.1 };
  l[25] = { x: 0.46, y: 1.38, z: 0, visibility: 0 };
  l[26] = { x: 0.54, y: 1.38, z: 0, visibility: 0 };
  l[27] = { x: 0.46, y: 1.56, z: 0, visibility: 0 };
  l[28] = { x: 0.54, y: 1.56, z: 0, visibility: 0 };
  return l;
}

report('seated-adapted landmarks: anchor + 90° + plumb blade survive', () => {
  const adapted = adaptSeatedLandmarks(seatedImageLandmarks());
  const j = jointsFromLandmarks(adapted, mapWorld);
  for (const hand of ['right', 'left']) {
    const r = solve(j, hand);
    assert.ok(r.ok, `${hand} solve failed`);
    const w = hand === 'right' ? 16 : 15;
    assert.ok(r.pos.distanceTo(mapWorld(adapted[w])) < 1e-12, `${hand}: anchor drift`);
    const dot = r.batY.dot(forearmOf(j, hand));
    assert.ok(Math.abs(dot) < PERP_TOL, `${hand}: |blade.forearm| ${dot}`);
    const up = r.batY.dot(bodyUpOf(j));
    assert.ok(up > 0.3, `${hand}: blade not plumb (${up})`);
  }
});

// ---------------------------------------------------------------------------
console.log('\n--- swing-aware blade (velocity-driven down blend) ---');

const DT = 1 / 30;
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Right-handed drive sequence on the stance body: grip elbow fixed, the
 * grip wrist sweeps from `from` to `to` over `frames` pose frames.
 */
const swingSeq = (frames, from, to) => {
  const seq = [];
  for (let f = 0; f < frames; f++) {
    const t = frames === 1 ? 1 : f / (frames - 1);
    const j = stanceJoints();
    j.rElbow = v(0.24, 0.35, -0.05);
    j.rWrist = v(lerp(from[0], to[0], t), lerp(from[1], to[1], t), lerp(from[2], to[2], t));
    seq.push(j);
  }
  return seq;
};

/** Feed a joint sequence at the pose cadence; collect per-frame results. */
const runSeq = (solver, seq, hand = 'right') => {
  const out = [];
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  for (const j of seq) {
    solver.notePoseFrame(j, hand, DT);
    const ok = solver.solve(j, hand, pos, quat);
    out.push({
      ok,
      pos: pos.clone(),
      batX: new THREE.Vector3(1, 0, 0).applyQuaternion(quat),
      batY: new THREE.Vector3(0, 1, 0).applyQuaternion(quat),
      blend: solver.swingBlend,
    });
  }
  return out;
};

report('fast downward wrist motion uncocks the blade below horizontal', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(8, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34]); // ~2.8 u/s down
  const r = runSeq(s, seq);
  assert.ok(r.every((f) => f.ok), 'solve failed mid-swing');
  for (let i = 0; i < seq.length; i++) {
    // Every frame: the blade sits at exactly the phase-aware cock angle
    // against the two-segment hinge (the forearm whenever the elbow is
    // straight that frame); at rest the basis X IS the hinge axis.
    const h = hingeOf(seq[i], 'right');
    const cock = degOf(r[i].batY, h);
    assert.ok(Math.abs(cock - cockDegOf(r[i].blend)) < 1e-4,
      `frame ${i}: cock ${cock} != ${cockDegOf(r[i].blend)} (blend ${r[i].blend})`);
    if (r[i].blend === 0) {
      assert.ok(r[i].batX.distanceTo(h) < 1e-9, `frame ${i}: rest grip axis != hinge`);
    }
  }
  assert.ok(r[0].batY.y > 0, `first frame blade should start up (${r[0].batY.y})`);
  const last = r[seq.length - 1];
  assert.ok(last.blend > 0.7, `blend should be high by the downswing (${last.blend})`);
  assert.ok(last.batY.y < -0.2, `final blade should point down (${last.batY.y})`);
  // Deep into the downswing the bat is well past perpendicular toward
  // the arm's extension — never the old rigid 90° lock.
  const lastCock = degOf(last.batY, hingeOf(seq[seq.length - 1], 'right'));
  assert.ok(lastCock < 45, `downswing cock should be toward impact (${lastCock})`);
  assert.ok(last.pos.distanceTo(seq[seq.length - 1].rWrist) < 1e-12, 'anchor drift mid-swing');
});

report('slow/stance motion keeps the blade up and bit-identical to no-swing', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(90, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34]); // same path over 3s
  const r = runSeq(s, seq);
  const last = r[seq.length - 1];
  assert.equal(last.blend, 0, `blend should stay 0 (${last.blend})`);
  assert.ok(last.batY.y > 0, `blade should stay up (${last.batY.y})`);
  const base = solve(seq[seq.length - 1], 'right'); // shared solver: no swing state
  assert.ok(closeTo(last.batY, base.batY), 'swing-path output drifted from the baseline');
});

report('fast backlift (pure upward wrist) tilts but never drops the blade', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(8, [0.16, 0.05, -0.30], [0.18, 0.70, -0.28]); // ~2.4 u/s up
  const r = runSeq(s, seq);
  const last = r[seq.length - 1];
  assert.ok(last.blend > 0.1, `speed-only swing should register (${last.blend})`);
  // SPEED_ONLY_CAP in batTransform.ts: speed without downward component
  // can only reach 0.5 blend.
  assert.ok(last.blend <= 0.5 + 1e-9, `backlift blend must stay capped (${last.blend})`);
  assert.ok(last.batY.y > 0, `blade must not point down on a backlift (${last.batY.y})`);
});

report('thresholdScale (seated) makes a slower arm-only swing register more', () => {
  const standing = new BatTransformSolver();
  const rStand = runSeq(standing, swingSeq(9, [0.18, 0.40, -0.30], [0.16, 0.10, -0.32])); // ~1.1 u/s
  const seated = new BatTransformSolver();
  seated.thresholdScale = 0.7;
  const rSit = runSeq(seated, swingSeq(9, [0.18, 0.40, -0.30], [0.16, 0.10, -0.32]));
  const bStand = rStand[rStand.length - 1].blend;
  const bSit = rSit[rSit.length - 1].blend;
  assert.ok(bSit > bStand + 0.02, `seated blend ${bSit} should clearly exceed standing ${bStand}`);
});

report('resetSwing returns to the exact stance baseline', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(8, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34]);
  runSeq(s, seq);
  s.resetSwing();
  assert.equal(s.swingBlend, 0);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  assert.ok(s.solve(seq[seq.length - 1], 'right', pos, quat));
  const batY = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
  const base = solve(seq[seq.length - 1], 'right');
  assert.ok(closeTo(batY, base.batY), 'post-reset output drifted from the baseline');
});

report('stalled pose stream (unchanged joints) releases the blend to stance', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(8, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34]);
  runSeq(s, seq);
  assert.ok(s.swingBlend > 0.5, `setup: blend should be high (${s.swingBlend})`);
  const still = seq[seq.length - 1];
  for (let i = 0; i < 45; i++) s.notePoseFrame(still, 'right', DT); // 1.5s stall
  assert.ok(s.swingBlend < 0.05, `blend should decay (${s.swingBlend})`);
});

report('left-handed swing mirrors: blade also sweeps down', () => {
  const s = new BatTransformSolver();
  const seq = swingSeq(8, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34]).map((j) => ({
    ...j,
    lElbow: v(-j.rElbow.x, j.rElbow.y, j.rElbow.z),
    lWrist: v(-j.rWrist.x, j.rWrist.y, j.rWrist.z),
  }));
  const r = runSeq(s, seq, 'left');
  const last = r[seq.length - 1];
  assert.ok(last.blend > 0.7, `left-handed blend (${last.blend})`);
  assert.ok(last.batY.y < -0.2, `left-handed blade should point down (${last.batY.y})`);
});

// ---------------------------------------------------------------------------
console.log('\n--- locomotion rejection (torso-relative swing velocity) ---');

/** Translate every joint of a pose by the same offset (whole-body motion). */
const translated = (j, dx, dy, dz) => {
  const out = {};
  for (const k of Object.keys(j)) out[k] = j[k].clone().add(v(dx, dy, dz));
  return out;
};

report('whole-body locomotion never raises swingBlend (common-mode rejection)', () => {
  const s = new BatTransformSolver();
  // 1.5s of vigorous shuffling: every joint translates together at peak
  // ~2.0 u/s lateral and ~1.1 u/s vertical — both ABOVE the swing ON
  // thresholds — with the arm perfectly still relative to the torso.
  // Without torso-relative rejection this reads as a continuous swing and
  // wobbles the blade by blend*theta (~0.3 rad here) at the shuffle rhythm.
  const seq = [];
  for (let f = 0; f < 45; f++) {
    const t = f * DT;
    const dx = 0.35 * Math.sin(2 * Math.PI * 0.9 * t);
    const dy = 0.10 * Math.sin(2 * Math.PI * 1.8 * t);
    seq.push(translated(stanceJoints(), dx, dy, 0));
  }
  const r = runSeq(s, seq);
  const maxBlend = Math.max(...r.map((f) => f.blend));
  assert.ok(maxBlend < 0.05, `locomotion raised blend to ${maxBlend}`);
});

report('arm motion relative to a moving torso still registers as a swing', () => {
  const s = new BatTransformSolver();
  // The fast-downswing sequence ON TOP OF vigorous whole-body locomotion:
  // the wrist's torso-relative path is unchanged, so the blend must still
  // rise — rejection must not deaden real swings played while moving.
  const seq = swingSeq(8, [0.18, 0.55, -0.30], [0.16, -0.10, -0.34])
    .map((j, f) => translated(j, 0.15 * Math.sin((2 * Math.PI * f) / 15), 0, 0));
  const r = runSeq(s, seq);
  const last = r[seq.length - 1];
  assert.ok(last.blend > 0.5, `relative swing under locomotion should register (${last.blend})`);
  assert.ok(last.batY.y < -0.1, `blade should still sweep down (${last.batY.y})`);
});

console.log('\n--- reference-band continuity (no fallback flapping) ---');

report('forearm swept through the up-parallel band: blade never jumps', () => {
  // Sweep the grip forearm from 35 deg off-vertical to straight down in
  // fine 0.5 deg steps, right through REF_BLEND_START..PARALLEL_LIMIT.
  // Geometry forces the blade through ~90 deg across the band (plumb ->
  // forward-horizontal), so a CONTINUOUS handoff still ramps ~12 deg per
  // step mid-band — but the old hard switch teleported the full ~90 deg
  // in a single frame whenever wrist noise straddled the threshold.
  const s = new BatTransformSolver();
  const j = stanceJoints();
  j.rElbow = v(0.24, 0.35, -0.05);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  let maxStep = 0;
  let prevY = null;
  let upDotAtRest = 0;
  for (let f = 0; f <= 70; f++) {
    const ang = ((35 - (35 * f) / 70) * Math.PI) / 180; // 0.5 deg per frame
    j.rWrist = v(0.24 + 0.3 * Math.sin(ang), 0.35 - 0.3 * Math.cos(ang), -0.05);
    assert.ok(s.solve(j, 'right', pos, quat), `solve failed at frame ${f}`);
    const batY = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    if (prevY) maxStep = Math.max(maxStep, (batY.angleTo(prevY) * 180) / Math.PI);
    prevY = batY.clone();
    if (f === 0) upDotAtRest = batY.y;
  }
  assert.ok(upDotAtRest > 0.3, `outside the band the blade stays plumb (${upDotAtRest})`);
  assert.ok(maxStep < 20, `blade jumped ${maxStep.toFixed(1)} deg between adjacent band frames (discontinuous switch was ~90)`);
  // Arm fully down (deep fallback): blade horizontal, leaning chest-forward.
  const fwd = new THREE.Vector3().crossVectors(bodyUpOf(j), new THREE.Vector3().subVectors(j.rShoulder, j.lShoulder).normalize()).normalize();
  assert.ok(prevY.dot(fwd) > 0.8, `fully-down arm should point the blade forward (${prevY.dot(fwd)})`);
});

console.log('\n--- two-segment hinge (elbow flex carries the blade) ---');

/** Symmetric tucked-elbow stance: interior elbow angle ~90°, hinge fully engaged. */
const tuckedJoints = () => ({
  lShoulder: v(-0.20, 0.55, 0), rShoulder: v(0.20, 0.55, 0),
  lElbow: v(-0.30, 0.38, -0.02), rElbow: v(0.30, 0.38, -0.02),
  lWrist: v(-0.16, 0.46, -0.24), rWrist: v(0.16, 0.46, -0.24),
  lHip: v(-0.12, 0.0, -0.02), rHip: v(0.12, 0.0, -0.02),
});

report('tucked elbow: grip axis is the forearm/upper-arm hinge, not the bare forearm', () => {
  const j = tuckedJoints();
  for (const hand of ['right', 'left']) {
    const r = solve(j, hand);
    assert.ok(r.ok, `${hand} solve failed`);
    const h = hingeOf(j, hand);
    assert.ok(r.batX.distanceTo(h) < 1e-9, `${hand}: grip axis != hinge`);
    assert.ok(r.batX.distanceTo(forearmOf(j, hand)) > 1e-3,
      `${hand}: hinge should visibly leave the forearm when the elbow is tucked`);
  }
});
report('tucked elbow at rest: blade exactly perpendicular to the hinge', () => {
  const j = tuckedJoints();
  for (const hand of ['right', 'left']) {
    const r = solve(j, hand);
    const dot = r.batY.dot(hingeOf(j, hand));
    assert.ok(Math.abs(dot) < PERP_TOL, `${hand}: |blade.hinge| ${dot}`);
    assert.ok(r.pos.distanceTo(wristOf(j, hand)) < 1e-12, `${hand}: anchor drift`);
  }
});
report('straight arm: hinge is bit-identical to the forearm axis', () => {
  for (const [name, make] of POSES) {
    const j = make();
    for (const hand of ['right', 'left']) {
      const r = solve(j, hand);
      assert.ok(r.ok, `${hand} solve failed`);
      assert.ok(r.batX.distanceTo(forearmOf(j, hand)) < CLOSE_TOL,
        `${name} ${hand}: hinge drifted from the forearm on a straight arm`);
    }
  }
});
report('elbow flex moves the grip axis even with the forearm held fixed', () => {
  // Chris's "bat moves with the upper arm AND lower arm": the grip axis
  // is the hinge (independent of the body reference), so rotating the
  // upper arm about the elbow must carry it even at a frozen forearm.
  const j = tuckedJoints();
  const axisBefore = solve(j, 'right').batX.clone();
  const forearmBefore = forearmOf(j, 'right');
  j.rShoulder = v(0.20, 0.42, 0.10); // rotate the upper arm about the elbow
  const r = solve(j, 'right');
  assert.ok(r.ok, 'solve failed');
  assert.ok(forearmOf(j, 'right').distanceTo(forearmBefore) < 1e-12, 'setup: forearm moved');
  assert.ok(degOf(axisBefore, r.batX) > 2,
    `grip axis ignored the upper arm (moved ${degOf(axisBefore, r.batX)} deg)`);
  assert.ok(Math.abs(r.batY.dot(hingeOf(j, 'right'))) < PERP_TOL, 'blade left the hinge plane');
});

console.log('\n--- research-pinned wrist cock (McErlain-Naylor 2021; Peploe 2019) ---');

/** Fast sustained downswing: ~2.6 u/s of downward wrist speed for 18
 *  pose frames — saturates the blend. Starts from a full backlift tuck
 *  (elbow ~30 deg: hinge fully engaged) and extends through impact. */
const fastDownswing = () => swingSeq(18, [0.18, 1.20, -0.30], [0.16, -0.30, -0.40]);

report('full downswing ends at the measured impact cock (15 deg +/- 2)', () => {
  const s = new BatTransformSolver();
  const seq = fastDownswing();
  const r = runSeq(s, seq);
  const last = r[r.length - 1];
  assert.ok(last.blend > 0.97, `blend should saturate (${last.blend})`);
  const cock = degOf(last.batY, hingeOf(seq[seq.length - 1], 'right'));
  // Interior wrist cocking at impact: 162.1 +/- 8.5 (M), 168.9 +/- 10.4
  // (F) -> 180 - 165 = 15 deg from the arm, the bat a near-extension.
  assert.ok(Math.abs(cock - 15) < 2, `impact cock ${cock} deg (research pin 15)`);
});
report('early downswing passes through the measured lag zone (75 deg +/- 2)', () => {
  const s = new BatTransformSolver();
  const seq = fastDownswing();
  const r = runSeq(s, seq);
  // The frame nearest blend 0.3 must sit at the lag peak: the studies'
  // minimum wrist cocking (~105 deg interior) during the downswing.
  let best = -1;
  for (let i = 0; i < r.length; i++) {
    if (best < 0 || Math.abs(r[i].blend - LAG_BLEND_END) < Math.abs(r[best].blend - LAG_BLEND_END)) best = i;
  }
  assert.ok(Math.abs(r[best].blend - LAG_BLEND_END) < 0.15, `no frame near the lag point (${r[best].blend})`);
  const cock = degOf(r[best].batY, hingeOf(seq[best], 'right'));
  assert.ok(Math.abs(cock - 75) < 2, `lag cock ${cock} deg (research pin 75)`);
});
report('uncocking span across the downswing matches the measured 57.5-61.9 deg', () => {
  // cock(0.3) - cock(1) = 75 - 15 = 60 deg: the studies' wrist
  // uncocking from minimum angle to impact (57.5 +/- 14.7 M /
  // 61.9 +/- 14.4 F) — the blade's whip contribution to bat speed.
  const span = cockDegOf(LAG_BLEND_END) - cockDegOf(1);
  assert.ok(span >= 57.5 && span <= 61.9, `uncocking span ${span} deg`);
});

console.log(failures === 0 ? '\nAll bat-orientation sanity checks passed.\n' : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
