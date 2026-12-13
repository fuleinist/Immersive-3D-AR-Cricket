/**
 * Headless sanity check for issue #14: the bowler run-up and release telegraph
 * (services/bowlerTimeline.ts) and the webcam latency lookahead in
 * services/shotPhysics.ts.
 *
 *   1. timeline    - three beats at 0.85 / 1.20 / 1.40 s, the hand sits on the
 *                    release point at the release, the arm only ever swings
 *                    forward, the release fires on exactly one frame
 *   2. release     - the ball launch point is the hand within 1 cm at phase 1.0
 *   3. bounce      - predictBouncePoint() lands within 8 cm of a cannon-es run
 *                    of the same ball on all 5 deliveries
 *   4. tells       - each delivery gets the cue data/coaching.ts talks about
 *   5. pitch ring  - fades in from 1.15 s, shrinks to the bounce, FULL vs GOOD
 *   6. latency     - a swing that lags 60 ms behind 160.7 km/h connects with the
 *                    lookahead on and is capped, gated and windowed as designed
 *
 * Run: npm run verify:bowler
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as CANNON from 'cannon-es';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'bowler-timeline');

/**
 * esbuild is the preferred path, but its in-process service spawns a child with
 * piped stdio, which some sandboxes refuse (spawn EPERM). The fallback is the
 * TypeScript compiler API, which runs in-process. The modules here only use
 * `import type`, so the transpiled output is importable on its own.
 */
async function loadModule(relPath) {
  const outfile = path.join(cacheDir, path.basename(relPath).replace(/\.ts$/, '.mjs'));
  try {
    const { build } = await import('esbuild');
    await build({
      entryPoints: [path.join(root, relPath)],
      bundle: true,
      format: 'esm',
      platform: 'node',
      outfile,
      logLevel: 'silent',
    });
  } catch (e) {
    const ts = await import('typescript');
    const source = await fs.readFile(path.join(root, relPath), 'utf8');
    const js = ts.transpileModule(source, {
      compilerOptions: { target: 'ES2022', module: 'ESNext' },
    }).outputText;
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(outfile, js);
  }
  return await import(pathToFileURL(outfile).href);
}

const tl = await loadModule('services/bowlerTimeline.ts');
const phys = await loadModule('services/shotPhysics.ts');
const { FAMOUS_DELIVERIES } = await loadModule('data/famousDeliveries.ts');

const {
  RUN_UP_END_S, GATHER_END_S, RELEASE_TIME_S, TIMELINE_END_S,
  RELEASE_Y, RELEASE_Z, RUN_UP_START_Z, RUN_UP_END_Z, SIGHTSCREEN_Z,
  BALL_LINEAR_DAMPING, RING_FADE_IN_START_S, RING_MAX_OPACITY, RING_MIN_SCALE,
  createBowlerClock, startBowlerClock, stopBowlerClock, bowlerElapsedS,
  bowlerPhaseAt, releasePhase, releaseCrossed, runUpStyle,
  createBowlerPose, bowlerPoseAt, releasePoint, releaseTell,
  createBouncePoint, predictBouncePoint, pitchLengthAt,
  createPitchRingState, pitchRingStateAt,
} = tl;

const {
  LATENCY_COMP_S, MAX_EXTRAP_M, MIN_EXTRAP_SWING_BLEND, EXTRAP_Z_MIN, EXTRAP_Z_MAX,
  POSE_HISTORY_SLOTS,
  createSweptBatCollider, createImpactResult, createVec3,
} = phys;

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

const byId = (id) => FAMOUS_DELIVERIES.find((d) => d.id === id);

/* ------------------------------------------------------------- group 1 */

console.log('\n--- timeline ---');

report('three beats: run-up to 0.85 s, gather to 1.20 s, release at 1.40 s', () => {
  assert.equal(RUN_UP_END_S, 0.85);
  assert.equal(GATHER_END_S, 1.2);
  assert.equal(RELEASE_TIME_S, 1.4);
  assert.equal(TIMELINE_END_S, 1.45);
  assert.equal(bowlerPhaseAt(0), 'RUN_UP');
  assert.equal(bowlerPhaseAt(0.849), 'RUN_UP');
  assert.equal(bowlerPhaseAt(0.85), 'GATHER');
  assert.equal(bowlerPhaseAt(1.199), 'GATHER');
  assert.equal(bowlerPhaseAt(1.2), 'RELEASE');
  assert.equal(bowlerPhaseAt(1.399), 'RELEASE');
  assert.equal(bowlerPhaseAt(1.4), 'FOLLOW_THROUGH');
  assert.equal(releasePhase(0), 0);
  assert.equal(releasePhase(RELEASE_TIME_S), 1);
  assert.equal(releasePhase(2), 1);
});

report('the bowler runs z = -22.5 to -19.2 in the run-up, in front of the sightscreen', () => {
  const pose = createBowlerPose();
  bowlerPoseAt(0, 0, 'BRISK', pose);
  assert.ok(Math.abs(pose.bodyZ - RUN_UP_START_Z) < 1e-12 && RUN_UP_START_Z === -22.5);
  bowlerPoseAt(RUN_UP_END_S, 0, 'BRISK', pose);
  assert.ok(Math.abs(pose.bodyZ - RUN_UP_END_Z) < 1e-12 && RUN_UP_END_Z === -19.2);
  assert.equal(SIGHTSCREEN_Z, -24);
  assert.ok(SIGHTSCREEN_Z < RUN_UP_START_Z - 1, 'the sightscreen must sit behind the whole run-up');
});

report('the body moves forward only, the arm swings forward only, with no jump at a beat boundary', () => {
  const pose = createBowlerPose();
  let prevZ = -Infinity, prevAngle = -Infinity;
  const prevHand = { x: 0, y: 0, z: 0 };
  let maxHandStep = 0;
  for (let t = 0; t <= TIMELINE_END_S + 1e-9; t += 0.001) {
    bowlerPoseAt(t, 0.3, 'BRISK', pose);
    assert.ok(pose.bodyZ >= prevZ - 1e-12, `bodyZ went backward at t = ${t.toFixed(3)}`);
    assert.ok(pose.armAngle >= prevAngle - 1e-12, `the arm went backward at t = ${t.toFixed(3)}`);
    if (t > 0) {
      const step = Math.hypot(pose.hand.x - prevHand.x, pose.hand.y - prevHand.y, pose.hand.z - prevHand.z);
      maxHandStep = Math.max(maxHandStep, step);
    }
    prevZ = pose.bodyZ;
    prevAngle = pose.armAngle;
    prevHand.x = pose.hand.x; prevHand.y = pose.hand.y; prevHand.z = pose.hand.z;
  }
  // The fastest the hand moves is the whip, about 22 m/s: 2.2 cm per ms.
  assert.ok(maxHandStep < 0.03, `hand jumped ${maxHandStep.toFixed(4)} m in 1 ms`);
});

report('the legs stop swinging once the front foot plants', () => {
  const pose = createBowlerPose();
  let runUpMax = 0;
  for (let t = 0; t < RUN_UP_END_S; t += 0.005) {
    bowlerPoseAt(t, 0, 'BRISK', pose);
    runUpMax = Math.max(runUpMax, Math.abs(pose.legSwing));
  }
  assert.ok(runUpMax > 0.5, `legs barely move in the run-up (max ${runUpMax.toFixed(2)} rad)`);
  for (let t = RUN_UP_END_S; t <= TIMELINE_END_S; t += 0.005) {
    bowlerPoseAt(t, 0, 'BRISK', pose);
    assert.equal(pose.legSwing, 0);
  }
  let smoothMax = 0;
  for (let t = 0; t < RUN_UP_END_S; t += 0.005) {
    bowlerPoseAt(t, 0, 'SMOOTH', pose);
    smoothMax = Math.max(smoothMax, Math.abs(pose.legSwing));
  }
  assert.ok(smoothMax < runUpMax, 'the spinners must walk in smoother than the pace bowlers');
});

report('spinners walk in smooth, Bumrah runs in brisk like express pace', () => {
  const style = Object.fromEntries(FAMOUS_DELIVERIES.map((d) => [d.id, runUpStyle(d.spin)]));
  assert.equal(style['warne-1993'], 'SMOOTH');
  assert.equal(style['murali-2004'], 'SMOOTH');
  assert.equal(style['wasim-1992'], 'BRISK');
  assert.equal(style['lee-2002'], 'BRISK');
  assert.equal(style['bumrah-2019'], 'BRISK');
});

report('the clock reads 0 until started and wall time since the start', () => {
  const clock = createBowlerClock();
  assert.equal(bowlerElapsedS(clock, 5000), 0);
  startBowlerClock(clock, 5000);
  assert.equal(bowlerElapsedS(clock, 5000), 0);
  assert.ok(Math.abs(bowlerElapsedS(clock, 6400) - 1.4) < 1e-12);
  stopBowlerClock(clock);
  assert.equal(bowlerElapsedS(clock, 6400), 0);
});

report('the release fires on exactly one frame at any frame rate and offset', () => {
  for (const hz of [24, 30, 60, 120, 144]) {
    const dt = 1 / hz;
    for (let p = 0; p < 20; p++) {
      let fired = 0, firedAt = -1, prev = -dt;
      for (let k = 0; k * dt < 2; k++) {
        const t = k * dt + (p / 20) * dt;
        if (releaseCrossed(prev, t)) { fired += 1; firedAt = t; }
        prev = t;
      }
      assert.equal(fired, 1, `${hz} Hz offset ${p}: fired ${fired} times`);
      assert.ok(firedAt >= RELEASE_TIME_S && firedAt - RELEASE_TIME_S < dt + 1e-9,
        `${hz} Hz offset ${p}: fired ${((firedAt - RELEASE_TIME_S) * 1000).toFixed(2)} ms late`);
    }
  }
  // At a 1 ms clock tick the drift between the clock and the release is under 1 ms.
  let prev = 0, firedAt = -1;
  for (let ms = 1; ms <= 2000; ms++) {
    const t = ms / 1000;
    if (releaseCrossed(prev, t)) firedAt = t;
    prev = t;
  }
  assert.ok(Math.abs(firedAt - RELEASE_TIME_S) < 0.001, `drift ${(firedAt - RELEASE_TIME_S) * 1000} ms`);
});

/* ------------------------------------------------------------- group 2 */

console.log('\n--- release point ---');

for (const d of FAMOUS_DELIVERIES) {
  report(`${d.id}: the hand is at the ball's launch point at phase 1.0 (< 1 cm)`, () => {
    const pose = createBowlerPose();
    bowlerPoseAt(RELEASE_TIME_S, d.releaseX, runUpStyle(d.spin), pose);
    const launch = releasePoint(d.releaseX, createVec3());
    assert.equal(releasePhase(RELEASE_TIME_S), 1);
    assert.equal(pose.phase, 'FOLLOW_THROUGH');
    const gap = Math.hypot(pose.hand.x - launch.x, pose.hand.y - launch.y, pose.hand.z - launch.z);
    assert.ok(gap < 0.01, `hand is ${(gap * 100).toFixed(3)} cm from the launch point`);
    assert.equal(launch.y, RELEASE_Y);
    assert.equal(launch.z, RELEASE_Z);
    assert.equal(launch.x, d.releaseX);
  });
}

/* ------------------------------------------------------------- group 3 */

console.log('\n--- predicted bounce vs cannon-es ---');

/** The same ball components/Ball.tsx builds, stepped finely so the first-contact
 *  position error from the time step stays under 3 cm. Swing is applied once per
 *  step, the way Ball.tsx applies it once per frame. */
function simulateFirstBounce(d, step = 1 / 960) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.8, 0) });
  const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(ground);
  const ball = new CANNON.Body({
    mass: 0.16,
    shape: new CANNON.Sphere(0.05),
    linearDamping: BALL_LINEAR_DAMPING,
    angularDamping: 0.1,
    position: new CANNON.Vec3(d.releaseX, RELEASE_Y, RELEASE_Z),
  });
  ball.velocity.set(d.line, d.dip, d.pace);
  world.addBody(ball);
  for (let i = 0; i < 4 / step; i++) {
    ball.velocity.x += d.swing * step;
    const before = ball.velocity.y;
    world.step(step);
    if (before < 0 && ball.velocity.y > 0) {
      return { x: ball.position.x, z: ball.position.z, t: (i + 1) * step };
    }
  }
  throw new Error(`${d.id}: no bounce within 4 s`);
}

const bounces = new Map();
for (const d of FAMOUS_DELIVERIES) {
  report(`${d.id}: predictBouncePoint() is within 8 cm of the cannon-es first bounce`, () => {
    const predicted = predictBouncePoint(
      { x: d.releaseX, y: RELEASE_Y, z: RELEASE_Z },
      { x: d.line, y: d.dip, z: d.pace },
      d.swing,
      createBouncePoint(),
    );
    bounces.set(d.id, predicted);
    const sim = simulateFirstBounce(d);
    const dx = predicted.x - sim.x, dz = predicted.z - sim.z;
    console.log(`        predicted (${predicted.x.toFixed(3)}, ${predicted.z.toFixed(3)}) t ${predicted.t.toFixed(3)} s, ` +
      `cannon (${sim.x.toFixed(3)}, ${sim.z.toFixed(3)}) t ${sim.t.toFixed(3)} s, miss ${(Math.hypot(dx, dz) * 100).toFixed(1)} cm`);
    assert.ok(Math.hypot(dx, dz) < 0.08, `off by ${(Math.hypot(dx, dz) * 100).toFixed(1)} cm`);
  });
}

report('with almost no damping the closed form is the vacuum parabola', () => {
  const d = byId('lee-2002');
  const p = predictBouncePoint(
    { x: d.releaseX, y: RELEASE_Y, z: RELEASE_Z },
    { x: d.line, y: d.dip, z: d.pace },
    d.swing,
    createBouncePoint(),
    1e-4,
  );
  const disc = d.dip * d.dip + 2 * 9.8 * (RELEASE_Y - 0.05);
  const t = (d.dip + Math.sqrt(disc)) / 9.8;
  assert.ok(Math.abs(p.t - t) < 1e-3, `t ${p.t} vs ${t}`);
  assert.ok(Math.abs(p.z - (RELEASE_Z + d.pace * t)) < 5e-3);
  assert.ok(Math.abs(p.x - (d.releaseX + d.line * t + 0.5 * d.swing * t * t)) < 5e-3);
});

report('a ball already on the pitch bounces at once', () => {
  const p = predictBouncePoint({ x: 1, y: 0.05, z: 2 }, { x: 0, y: -1, z: 5 }, 0, createBouncePoint());
  assert.equal(p.t, 0);
  assert.equal(p.x, 1);
  assert.equal(p.z, 2);
});

/* ------------------------------------------------------------- group 4 */

console.log('\n--- release tells ---');

report('each delivery gets the cue its coaching hint names', () => {
  const tells = Object.fromEntries(FAMOUS_DELIVERIES.map((d) => [d.id, releaseTell(d)]));
  assert.equal(tells['warne-1993'], 'LEG_BREAK');
  assert.equal(tells['murali-2004'], 'DOOSRA');
  assert.equal(tells['wasim-1992'], 'SWING');
  assert.equal(tells['bumrah-2019'], 'SLOWER_BALL');
  assert.equal(tells['lee-2002'], 'NONE');
});

/* ------------------------------------------------------------- group 5 */

console.log('\n--- pitch target ring ---');

report('the ring is hidden before 1.15 s, full at the release and gone at the bounce', () => {
  const ring = createPitchRingState();
  const bounceT = 0.5;
  pitchRingStateAt(RING_FADE_IN_START_S - 0.001, bounceT, ring);
  assert.equal(ring.visible, false);
  pitchRingStateAt(RING_FADE_IN_START_S + 0.001, bounceT, ring);
  assert.equal(ring.visible, true);
  assert.ok(ring.opacity > 0 && ring.opacity < 0.01);
  pitchRingStateAt(1.275, bounceT, ring);
  assert.ok(Math.abs(ring.opacity - RING_MAX_OPACITY / 2) < 1e-9, 'half way through the fade is half opacity');
  assert.equal(ring.scale, 1);
  pitchRingStateAt(RELEASE_TIME_S, bounceT, ring);
  assert.equal(ring.opacity, RING_MAX_OPACITY);
  assert.equal(ring.scale, 1);
  pitchRingStateAt(RELEASE_TIME_S + bounceT / 2, bounceT, ring);
  assert.ok(Math.abs(ring.scale - (1 + RING_MIN_SCALE) / 2) < 1e-9, 'shrinks linearly to the bounce');
  pitchRingStateAt(RELEASE_TIME_S + bounceT - 0.001, bounceT, ring);
  assert.ok(ring.visible && ring.scale > RING_MIN_SCALE);
  pitchRingStateAt(RELEASE_TIME_S + bounceT, bounceT, ring);
  assert.equal(ring.visible, false);
});

report('length colour: Bumrah\'s yorker is FULL, Lee\'s good length is GOOD', () => {
  const lengths = Object.fromEntries([...bounces].map(([id, b]) => [id, pitchLengthAt(b.z)]));
  console.log(`        bounce z: ${[...bounces].map(([id, b]) => `${id} ${b.z.toFixed(2)} ${lengths[id]}`).join(', ')}`);
  assert.equal(lengths['bumrah-2019'], 'FULL');
  assert.equal(lengths['lee-2002'], 'GOOD');
});

/* ------------------------------------------------------------- group 6 */

console.log('\n--- webcam latency lookahead ---');

const DT = 1 / 60;
const BALL_R = 0.05;
const BAT_HALF_W = 0.06;
const BAT_HALF_T = 0.05;
const BAT_BLADE = 0.82;
const BAT_PLANE_Z = 0.05;
const LEE_MS = 160.7 / 3.6;
const LAG_S = 0.060;
const SWING_VX = 3.5; // m/s across the line; 3.5 * 0.055 = 0.19 m, inside the 0.22 m cap

const lee = byId('lee-2002');
/** Lee at 160.7 km/h on the delivery's line; the ball crosses the bat plane at tArr. */
const leeBall = (t) => ({
  pos: { x: lee.releaseX + lee.line * t + 0.5 * lee.swing * t * t, y: 0.6, z: RELEASE_Z + LEE_MS * t },
  vel: { x: lee.line + lee.swing * t, y: 0, z: LEE_MS },
});
const tArr = (BAT_PLANE_Z - RELEASE_Z) / LEE_MS;
const xLine = leeBall(tArr).pos.x;

function writeBat(sample, x, gripY, z) {
  sample.gripWorld.x = x; sample.gripWorld.y = gripY; sample.gripWorld.z = z;
  sample.toeWorld.x = x; sample.toeWorld.y = gripY - BAT_BLADE; sample.toeWorld.z = z;
  sample.faceNormalWorld.x = 0; sample.faceNormalWorld.y = 0; sample.faceNormalWorld.z = -1;
  sample.rightAxisWorld.x = 1; sample.rightAxisWorld.y = 0; sample.rightAxisWorld.z = 0;
}

/**
 * One trial. The player's real bat moves across at vx and is exactly on the ball
 * at tArr. What the game sees is that bat lagS earlier. phase shifts the frame
 * clock against the ball, like the harness in verify-shot-physics.mjs.
 */
function latencyTrial({ phase, lagS, vx, swingBlend }) {
  const collider = createSweptBatCollider();
  collider.swingBlend = swingBlend;
  const out = createImpactResult();
  for (let k = 0; k < 150; k++) {
    const t = (k + phase) * DT;
    const published = xLine + vx * (t - lagS - tArr);
    collider.beginFrame(0.95, k * 16.7);
    writeBat(collider.sample, published, 0.9, BAT_PLANE_Z);
    const b = leeBall(t);
    if (collider.test(DT, b.pos, b.vel, BALL_R, BAT_HALF_W, BAT_HALF_T, out)) return out;
  }
  return null;
}

const sweep = (opts) => {
  let hits = 0;
  for (let p = 0; p < 20; p++) if (latencyTrial({ phase: p / 20, ...opts })) hits++;
  return hits;
};

report('constants: 55 ms lookahead, 0.22 m cap, swingBlend gate 0.35, z window [-0.6, 1.4]', () => {
  assert.equal(LATENCY_COMP_S, 0.055);
  assert.equal(MAX_EXTRAP_M, 0.22);
  assert.equal(MIN_EXTRAP_SWING_BLEND, 0.35);
  assert.equal(EXTRAP_Z_MIN, -0.6);
  assert.equal(EXTRAP_Z_MAX, 1.4);
  assert.ok(Math.abs(LEE_MS - 44.64) < 0.01);
  assert.ok(SWING_VX * LATENCY_COMP_S <= MAX_EXTRAP_M);
});

report('a swing in time with the ball connects at all 20 frame offsets with no lag', () => {
  assert.equal(sweep({ lagS: 0, vx: SWING_VX, swingBlend: 0.8 }), 20);
});

report('a swing that lags 60 ms misses at 160.7 km/h without the lookahead', () => {
  const hits = sweep({ lagS: LAG_S, vx: SWING_VX, swingBlend: 0 });
  assert.equal(hits, 0, `${hits}/20 connected with the lookahead off`);
});

report('the same 60 ms lag connects at all 20 frame offsets with the lookahead on', () => {
  const hits = sweep({ lagS: LAG_S, vx: SWING_VX, swingBlend: 0.8 });
  assert.equal(hits, 20, `${hits}/20 connected with the lookahead on`);
});

report('an exit velocity comes out of the compensated contact', () => {
  const hit = latencyTrial({ phase: 0, lagS: LAG_S, vx: SWING_VX, swingBlend: 0.8 });
  assert.ok(hit && hit.hit);
  const speed = Math.hypot(hit.exitVelocity.x, hit.exitVelocity.y, hit.exitVelocity.z);
  assert.ok(Number.isFinite(speed) && speed > 0);
  assert.ok(hit.quality >= 0.35 && hit.quality <= 1);
  assert.ok(hit.subStep >= 1 && hit.subStep <= 8);
});

report('phantom-hit guard: no lookahead below swingBlend 0.35 (backlift or twitch)', () => {
  assert.equal(sweep({ lagS: LAG_S, vx: SWING_VX, swingBlend: 0.35 }), 0, 'exactly 0.35 must not extrapolate');
  assert.equal(sweep({ lagS: LAG_S, vx: SWING_VX, swingBlend: 0.2 }), 0);
  assert.equal(sweep({ lagS: LAG_S, vx: SWING_VX, swingBlend: 0.36 }), 20);
});

report('the lookahead is capped at 0.22 m: a 8 m/s swing 60 ms late still misses', () => {
  // 8 m/s * 0.055 s = 0.44 m, clamped to 0.22 m, short of the 0.48 m the lag cost.
  assert.equal(sweep({ lagS: LAG_S, vx: 8, swingBlend: 0.8 }), 0);
});

report('the lookahead only runs while the ball is in z = [-0.6, 1.4]', () => {
  const trial = (batZ) => {
    const collider = createSweptBatCollider();
    collider.swingBlend = 0.8;
    const out = createImpactResult();
    // Published bat is 0.21 m off the ball's line, moving +x at 3.5 m/s.
    collider.beginFrame(0.95, 0);
    writeBat(collider.sample, -0.21 - SWING_VX * DT, 0.9, batZ);
    collider.beginFrame(0.95, 16.7);
    writeBat(collider.sample, -0.21, 0.9, batZ);
    const ballPos = { x: 0, y: 0.6, z: batZ + 0.2 };
    const ballVel = { x: 0, y: 0, z: LEE_MS };
    return collider.test(DT, ballPos, ballVel, BALL_R, BAT_HALF_W, BAT_HALF_T, out);
  };
  assert.equal(trial(0.05), true, 'inside the window the lookahead connects');
  assert.equal(trial(-3), false, 'the same swing outside the window does not');
  assert.equal(trial(2.5), false, 'nor past the stumps');
});

report('the pose history is a 4-slot ring', () => {
  assert.equal(POSE_HISTORY_SLOTS, 4);
});

report('one jumpy frame does not drive the lookahead: velocity comes from the pose history', () => {
  // The bat sits 0.2 m off the ball's line for three frames, then one frame jumps
  // 0.04 m. Read off that last frame alone it looks like 2.4 m/s and the 55 ms
  // lookahead (0.13 m) reaches the ball. Over the history it is 0.04 m in 3 frames.
  const trial = (jump) => {
    const collider = createSweptBatCollider();
    collider.swingBlend = 0.8;
    const out = createImpactResult();
    for (let k = 0; k < 3; k++) {
      collider.beginFrame(0.95, k * 16.7);
      writeBat(collider.sample, -0.2, 0.9, BAT_PLANE_Z);
    }
    collider.beginFrame(0.95, 3 * 16.7);
    writeBat(collider.sample, -0.2 + jump, 0.9, BAT_PLANE_Z);
    const ballPos = { x: 0, y: 0.6, z: BAT_PLANE_Z + 0.2 };
    const ballVel = { x: 0, y: 0, z: LEE_MS };
    return collider.test(DT, ballPos, ballVel, BALL_R, BAT_HALF_W, BAT_HALF_T, out);
  };
  assert.equal(trial(0.04), false, 'a single-frame jump is not a swing');
});

report('a steady swing still connects off the history: 3.5 m/s over four frames', () => {
  const collider = createSweptBatCollider();
  collider.swingBlend = 0.8;
  const out = createImpactResult();
  for (let k = 0; k < 4; k++) {
    collider.beginFrame(0.95, k * 16.7);
    writeBat(collider.sample, -0.21 + SWING_VX * DT * k, 0.9, BAT_PLANE_Z);
  }
  const ballPos = { x: 0, y: 0.6, z: BAT_PLANE_Z + 0.2 };
  const ballVel = { x: 0, y: 0, z: LEE_MS };
  assert.equal(collider.test(DT, ballPos, ballVel, BALL_R, BAT_HALF_W, BAT_HALF_T, out), true);
});

report('with the lookahead off the collider is the one verify:physics already checks', () => {
  const collider = createSweptBatCollider();
  assert.equal(collider.swingBlend, 0, 'default swingBlend must leave the lookahead off');
  let hits = 0;
  for (let p = 0; p < 20; p++) {
    const hit = latencyTrial({ phase: p / 20, lagS: 0, vx: 0, swingBlend: 0 });
    if (hit) hits++;
  }
  assert.equal(hits, 20);
});

console.log(failures === 0 ? '\nAll bowler timeline checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
