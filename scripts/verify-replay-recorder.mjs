/**
 * Headless sanity check for issue #16: the delivery and swing recorder behind the
 * Hawk-Eye replay (services/replayRecorder.ts).
 *
 *   1. buffers      - the two preallocated rings stay under 4 KB together
 *   2. allocation   - recording 2 million frames triggers no garbage collection
 *   3. ring         - wrap keeps the newest samples, oldest first; 144 Hz is decimated
 *   4. timing       - an early swing (-80 ms) and a late swing (+60 ms) against Warne
 *                     '93, at three sample phases, read back within +/- 8 ms
 *   5. line         - a swing down the off-stump line against Warne '93 reports the
 *                     gap to the post-spin ball and the ghost bat sits on that ball
 *   6. hit/no-swing - sweet-spot percent on a hit; no swing means no timing claim
 *   7. callouts     - pill text, tone and the legibility constants
 *   8. coaching     - tips cite the measured timing and line on a MISS or OUT
 *   9. replay timing- the window around a normal ball and a boundary
 *
 * The ball for groups 4 and 5 is the cannon-es run of the same ball Ball.tsx
 * builds, stepped at 60 Hz with the same swing drift and bounce spin impulse.
 *
 * Run: npm run verify:replay
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PerformanceObserver } from 'node:perf_hooks';
import * as CANNON from 'cannon-es';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'replay-recorder');

/**
 * esbuild bundles the module and its imports. If its child process is refused
 * (spawn EPERM in some sandboxes) the TypeScript compiler API transpiles the file
 * in place instead; that fallback only works for modules without relative imports.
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
  } catch {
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

const rr = await loadModule('services/replayRecorder.ts');
const { contactFrames, retainLength } = await loadModule('services/inspection.ts');
{
  const rec = new rr.ReplayRecorder();
  rec.reset(1000);
  for (let i = 0; i < 4; i++) rec.recordBall(0, 1, i - 1, 1000 + 20 * i);
  const miss = contactFrames(rec, 22.6);
  assert.equal(miss[2].ms, 0);
  assert.equal(miss[2].blade, null);
  rec.recordBat(0, 1, 0, 0, 0, 0, 1010);
  rec.recordBat(2, 1, 0, 2, 0, 0, 1030);
  const hit = contactFrames(rec, 20, { x: 1, y: 0.5, z: 0 });
  assert.deepEqual(hit.map(f => f.ms), [-20, 0, 20, 40]);
  assert.equal(hit[1].blade.grip.x, hit[1].ball.x);
  assert.equal(hit[2].blade, null, 'no extrapolation');
  const tail = rec.startFollowThrough();
  tail.recordBall(0, 1, 3, 1080);
  assert.equal(rec.ballCount, 4);
  assert.equal(tail.ballCount, 5);
  rec.reset(2000);
  assert.equal(rec.followThrough, null);
  let lengths = [];
  for (let i = 0; i < 7; i++) lengths = retainLength(lengths, 'MISS', i === 6 ? null : { x: 0, z: -2 });
  assert.deepEqual(lengths.map(row => row.number), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(lengths[0].bounce, lengths[1].bounce);
  assert.equal(lengths[5].bounce, null);
}
const phys = await loadModule('services/shotPhysics.ts');
const tl = await loadModule('services/bowlerTimeline.ts');
const { FAMOUS_DELIVERIES } = await loadModule('data/famousDeliveries.ts');
const coaching = await loadModule('data/coaching.ts');
const { ShotResult } = await loadModule('types.ts');

const {
  BALL_SAMPLES, BAT_SAMPLES, ON_TIME_MS, CALLOUT_FONT_PX, CALLOUT_COLORS,
  ReplayRecorder, analyzeSwing, buildIdealGhostBat, buildReplaySnapshot,
  createReplayDiagnostics, createGhostBat, replayCallouts, replayTiming,
  REPLAY_DURATION_MS, BOUNDARY_FOLLOW_MS,
} = rr;
const { CREASE_Z, SWEET_SPOT_U, sweetSpotQuality, computeBounceSpinImpulse, createVec3 } = phys;
const { RELEASE_Y, RELEASE_Z, BALL_LINEAR_DAMPING } = tl;

{
  const rec = new ReplayRecorder();
  const input = { hit: false, contactX: 0, contactY: 0, contactZ: 0, leanX: 0 };
  for (const heights of [[1, 0.05, 0.3, 0.08, 0.4], [1, 0.9, 0.8]]) {
    rec.reset(0);
    let first = null;
    heights.forEach((height, i) => {
      rec.recordBall(0, height, i - 6, i * 20);
      if (first === null && rr.isBounce(rec, i - 1)) first = i - 1;
    });
    assert.equal(first, heights.length === 5 ? 1 : null);
    assert.equal(buildReplaySnapshot(rec, input).bounce?.index ?? null, first);
  }
}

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
const near = (a, b, tol, label) =>
  assert.ok(Math.abs(a - b) <= tol, `${label}: got ${a.toFixed(3)}, want ${b.toFixed(3)} +/- ${tol}`);

/* ------------------------------------------------------- the ball (cannon) */

/** The same ball Ball.tsx builds, stepped once per 60 Hz frame the way the render
 *  loop does: swing drift, the first-pitch spin impulse, then one sample. Runs until
 *  the ball is past the stumps. */
function simulateDelivery(d) {
  const radius = 0.05;
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.8, 0) });
  const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(ground);
  const ball = new CANNON.Body({
    mass: 0.16,
    shape: new CANNON.Sphere(radius),
    linearDamping: BALL_LINEAR_DAMPING,
    angularDamping: 0.1,
    position: new CANNON.Vec3(d.releaseX, RELEASE_Y, RELEASE_Z),
  });
  ball.velocity.set(d.line, d.dip, d.pace);
  world.addBody(ball);

  const dt = 1 / 60;
  const samples = [];
  const prevPos = { x: d.releaseX, y: RELEASE_Y, z: RELEASE_Z };
  const prevVel = { x: 0, y: 0, z: 0 };
  let pitched = false;
  const out = createVec3();
  for (let i = 1; i < 600; i += 1) {
    world.step(dt);
    const pos = ball.position;
    const vel = ball.velocity;
    if (!pitched && d.swing !== 0) vel.x += d.swing * dt;
    if (!pitched && prevVel.y < 0 && prevPos.y > radius && pos.y <= radius + 0.02) {
      pitched = true;
      computeBounceSpinImpulse(prevVel, d.spin, out);
      vel.set(out.x, out.y, out.z);
    }
    samples.push({ x: pos.x, y: pos.y, z: pos.z, t: i * dt * 1000 });
    prevPos.x = pos.x; prevPos.y = pos.y; prevPos.z = pos.z;
    prevVel.x = vel.x; prevVel.y = vel.y; prevVel.z = vel.z;
    if (pos.z > 2.0) break;
  }
  return samples;
}

/** Linear interpolation of the sim at plane z, written independently of the recorder. */
function simAtZ(samples, z) {
  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i], b = samples[i + 1];
    if (a.z < z && b.z >= z) {
      const f = (z - a.z) / (b.z - a.z);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, t: a.t + (b.t - a.t) * f };
    }
  }
  throw new Error(`the ball never reached z = ${z}`);
}

function recordBall(rec, samples) {
  rec.reset(0);
  for (const s of samples) assert.ok(rec.recordBall(s.x, s.y, s.z, s.t));
}

/**
 * A synthetic swing: a vertical blade whose sweet spot follows a parabola in z with
 * its forward-most point at peakMs, at x = lineX, sampled at 60 Hz from phase
 * phaseMs. Returns the blade poses; the caller records them.
 */
function swingPoses(peakMs, lineX, phaseMs, spanMs = 600) {
  const poses = [];
  const gripY = 1.0, toeY = 0.35;
  for (let t = peakMs - spanMs / 2 + phaseMs; t <= peakMs + spanMs / 2; t += 1000 / 60) {
    const k = (t - peakMs) / 150;
    const z = -0.2 + 0.35 * k * k;
    poses.push({ gx: lineX, gy: gripY, gz: z, tx: lineX, ty: toeY, tz: z, t });
  }
  return poses;
}

function recordPoses(rec, poses) {
  for (const p of poses) assert.ok(rec.recordBat(p.gx, p.gy, p.gz, p.tx, p.ty, p.tz, p.t));
}

const MISS_INPUT = { hit: false, contactX: 0, contactY: 0, contactZ: 0, leanX: 0 };

/* ------------------------------------------------------------- group 1 */

console.log('\n--- buffers ---');

report('two preallocated rings: 120 ball x 4 and 60 bat x 7 floats, under 4 KB', () => {
  const rec = new ReplayRecorder();
  assert.equal(BALL_SAMPLES, 120);
  assert.equal(BAT_SAMPLES, 60);
  assert.equal(rec.ballTrack.byteLength, 1920);
  assert.equal(rec.batTrack.byteLength, 1680);
  assert.ok(rec.ballTrack.byteLength + rec.batTrack.byteLength < 4096);
});

/* ------------------------------------------------------------- group 2 */

console.log('\n--- allocation ---');

/** Counts garbage collections around a loop. A loop that allocates nothing cannot
 *  fill the young generation, so it cannot trigger one. */
async function gcCount(loop) {
  let count = 0;
  const obs = new PerformanceObserver((list) => { count += list.getEntries().length; });
  obs.observe({ entryTypes: ['gc'] });
  loop();
  await new Promise((r) => setTimeout(r, 50));
  obs.disconnect();
  return count;
}

{
  const rec = new ReplayRecorder();
  rec.reset(0);
  const FRAMES = 2_000_000;
  const record = () => {
    for (let i = 0; i < FRAMES; i += 1) {
      const t = i * 16.7;
      rec.recordBall(i * 0.001, 1 + (i % 7) * 0.01, -18 + (i % 90) * 0.2, t);
      rec.recordBat(0, 1, (i % 50) * 0.01, 0, 0.4, (i % 50) * 0.01, t);
    }
  };
  const control = () => {
    const keep = [];
    for (let i = 0; i < FRAMES; i += 1) keep[i % 64] = { x: i, y: i, z: i, t: i };
  };
  // Warm up first: before the JIT inlines recordBall, an interpreted call boxes its
  // double arguments, which is a cost of the test loop and not of the recorder.
  for (let w = 0; w < 5; w += 1) record();
  // A stray collection from JIT tiering or the harness shows up in about 1 run in 20.
  // A recorder that allocates collects in every run, so the best of three is the signal.
  let recorded = Infinity;
  for (let run = 0; run < 3; run += 1) recorded = Math.min(recorded, await gcCount(record));
  const controlled = await gcCount(control);
  report(`recording 2,000,000 ball + bat frames triggers no garbage collection (control loop: ${controlled} collections)`, () => {
    assert.ok(controlled > 0, 'the control loop must trigger a collection or the check proves nothing');
    assert.equal(recorded, 0, `${recorded} garbage collections while recording`);
  });
}

/* ------------------------------------------------------------- group 3 */

console.log('\n--- ring buffer ---');

report('300 ball samples wrap: 120 newest kept, oldest first, ordered in time', () => {
  const rec = new ReplayRecorder();
  rec.reset(5_000_000);
  for (let i = 0; i < 300; i += 1) rec.recordBall(i, 1, 2, 5_000_000 + i * 20);
  assert.equal(rec.ballCount, BALL_SAMPLES);
  assert.equal(rec.ballTrack[rec.ballBase(0)], 180);
  assert.equal(rec.ballTrack[rec.ballBase(119)], 299);
  for (let i = 1; i < rec.ballCount; i += 1) {
    assert.ok(rec.ballTrack[rec.ballBase(i) + 3] > rec.ballTrack[rec.ballBase(i - 1) + 3]);
  }
  near(rec.ballTrack[rec.ballBase(119) + 3], 299 * 20, 0.01, 'time keeps sub-ms resolution at a 5,000 s clock');
});

report('200 bat poses wrap: 60 newest kept; a repeated pose timestamp is ignored', () => {
  const rec = new ReplayRecorder();
  rec.reset(0);
  for (let i = 0; i < 200; i += 1) rec.recordBat(i, 1, 0, i, 0.4, 0, i * 16);
  assert.equal(rec.batCount, BAT_SAMPLES);
  assert.equal(rec.batTrack[rec.batBase(0)], 140);
  assert.equal(rec.recordBat(0, 1, 0, 0, 0.4, 0, 199 * 16), false);
  assert.equal(rec.batCount, BAT_SAMPLES);
});

report('a 144 Hz frame stream is decimated to about 60 Hz so release stays in the ring', () => {
  const rec = new ReplayRecorder();
  rec.reset(0);
  let stored = 0;
  for (let i = 0; i < 144; i += 1) if (rec.recordBall(i, 1, 2, (i * 1000) / 144)) stored += 1;
  assert.ok(stored >= 60 && stored <= 75, `${stored} stored from 144 frames in 1 s`);
});

report('non-finite input is rejected and leaves the ring untouched', () => {
  const rec = new ReplayRecorder();
  rec.reset(0);
  assert.equal(rec.recordBall(NaN, 1, 2, 0), false);
  assert.equal(rec.recordBat(0, 1, 0, 0, 0.4, Infinity, 0), false);
  assert.equal(rec.ballCount, 0);
  assert.equal(rec.batCount, 0);
});

/* ------------------------------------------------------------- group 4 */

console.log('\n--- timing against Warne 93 ---');

const warne = byId('warne-1993');
const warneBall = simulateDelivery(warne);
const warneCross = simAtZ(warneBall, CREASE_Z);
console.log(`        Warne '93: ball reaches the bat plane at ${warneCross.t.toFixed(1)} ms, x ${warneCross.x.toFixed(3)} m, y ${warneCross.y.toFixed(3)} m`);

for (const [label, offsetMs] of [['early', -80], ['late', 60], ['on time', 10]]) {
  for (const phase of [0, 5.5, 11]) {
    report(`${label} swing (${offsetMs} ms), pose phase ${phase} ms: timingDeltaMs within 8 ms`, () => {
      const rec = new ReplayRecorder();
      recordBall(rec, warneBall);
      recordPoses(rec, swingPoses(warneCross.t + offsetMs, -0.11, phase));
      const d = analyzeSwing(rec, MISS_INPUT, createReplayDiagnostics());
      assert.ok(d.timingValid, 'timing was not reported');
      near(d.timingDeltaMs, offsetMs, 8, 'timingDeltaMs');
      near(d.ballCrossMs, warneCross.t, 1, 'ballCrossMs');
    });
  }
}

/* ------------------------------------------------------------- group 5 */

console.log('\n--- line and ghost bat against Warne 93 ---');

const offStumpX = -0.11;

report('a swing down the off-stump line: lineErrorXCm is the gap to the post-spin ball', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  recordPoses(rec, swingPoses(warneCross.t - 20, offStumpX, 0));
  const d = analyzeSwing(rec, MISS_INPUT, createReplayDiagnostics());
  assert.ok(d.lineValid);
  const wantX = (warneCross.x - offStumpX) * 100;
  console.log(`        ball x ${(warneCross.x * 100).toFixed(1)} cm, bat x ${(offStumpX * 100).toFixed(1)} cm, expect gap ${wantX.toFixed(1)} cm, got ${d.lineErrorXCm.toFixed(1)} cm`);
  near(d.lineErrorXCm, wantX, 1, 'lineErrorXCm');
  assert.ok(d.lineErrorCm >= Math.abs(d.lineErrorXCm) - 1e-6);
  assert.equal(d.lineErrorYCm, 0, 'the blade spans the ball height, so no vertical gap');
});

report('a swing across the line (bat at x = +0.20) reports the 27 cm gap on the other side', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  recordPoses(rec, swingPoses(warneCross.t - 20, 0.2, 0));
  const d = analyzeSwing(rec, MISS_INPUT, createReplayDiagnostics());
  near(d.lineErrorXCm, (warneCross.x - 0.2) * 100, 1, 'lineErrorXCm');
  assert.ok(d.lineErrorXCm < -20, 'ball is on the -x side of the bat');
  assert.equal(replayCallouts(d, 1)[1].text, `BALL ${Math.round(Math.abs(d.lineErrorXCm))} cm OFF SIDE OF BAT`);
});

const warneBounce = warneBall.findIndex((s, i) => i > 0 && i < warneBall.length - 1 &&
  s.y <= warneBall[i - 1].y && s.y < warneBall[i + 1].y && s.y < 0.3);

function ghostChecks(g) {
  // Sweet spot is u = 0.62 along grip -> toe, the blade points down, and its length is kept.
  near(g.gripX + SWEET_SPOT_U * (g.toeX - g.gripX), g.sweetX, 1e-5, 'sweet spot X along the blade');
  near(g.gripY + SWEET_SPOT_U * (g.toeY - g.gripY), g.sweetY, 1e-5, 'sweet spot Y along the blade');
  near(g.gripZ + SWEET_SPOT_U * (g.toeZ - g.gripZ), g.sweetZ, 1e-5, 'sweet spot Z along the blade');
  near(Math.hypot(g.toeX - g.gripX, g.toeY - g.gripY, g.toeZ - g.gripZ), g.bladeLength, 1e-5, 'blade length');
  assert.ok(g.gripY > g.toeY, 'grip above toe');
}

report("ghost bat on Warne '93: sweet spot sits on the real post-spin ball path at the ideal plane", () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  const g = buildIdealGhostBat(rec, MISS_INPUT, createGhostBat());
  assert.ok(g.valid);
  const bounceZ = warneBall[warneBounce].z;
  const full = CREASE_Z - bounceZ < 3.0;
  const targetZ = full ? -0.15 : 0.05;
  const sim = simAtZ(warneBall, targetZ);
  console.log(`        first bounce at z ${bounceZ.toFixed(2)} m (${full ? 'full: front foot' : 'short: back foot'}); ghost sweet spot (${g.sweetX.toFixed(3)}, ${g.sweetY.toFixed(3)}, ${g.sweetZ.toFixed(2)}), ball (${sim.x.toFixed(3)}, ${sim.y.toFixed(3)})`);
  near(g.sweetZ, targetZ, 1e-6, 'sweetZ');
  near(g.sweetX, sim.x, 0.01, 'sweetX');
  near(g.sweetY, sim.y, 0.01, 'sweetY');
  ghostChecks(g);
  // The ghost's blade reaches the ball: distance from the ball centre to the blade segment.
  const bx = g.toeX - g.gripX, by = g.toeY - g.gripY, bz = g.toeZ - g.gripZ;
  const px = sim.x - g.gripX, py = sim.y - g.gripY, pz = targetZ - g.gripZ;
  const s = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  const dist = Math.hypot(px - bx * s, py - by * s, pz - bz * s);
  assert.ok(dist < 0.01, `ball is ${(dist * 100).toFixed(2)} cm from the ghost blade`);
});

report('a short ball (bounce 6 m from the crease) puts the ghost on the back foot at z = +0.05', () => {
  const rec = new ReplayRecorder();
  rec.reset(0);
  for (let i = 0; i < 40; i += 1) {
    const z = -8 + i * 0.22;
    const y = z < -6 ? 0.05 + (-6 - z) * 0.3 : 0.05 + (z + 6) * 0.2;
    rec.recordBall(-0.05, y, z, i * 16.7);
  }
  const g = buildIdealGhostBat(rec, MISS_INPUT, createGhostBat());
  assert.ok(g.valid);
  near(g.sweetZ, 0.05, 1e-6, 'sweetZ');
  ghostChecks(g);
});

report('a full ball (bounce 1.2 m from the crease) puts the ghost out in front at z = -0.15', () => {
  const rec = new ReplayRecorder();
  rec.reset(0);
  // Hand-built yorker-ish track: 20 m/s along z, bounce at z = -1.1.
  for (let i = 0; i < 40; i += 1) {
    const z = -2.3 + i * 0.12 * 1;
    const y = z < -1.1 ? 0.05 + (-1.1 - z) * 0.45 : 0.05 + (z + 1.1) * 0.3;
    rec.recordBall(0.05, y, z, i * 16.7);
  }
  const ghost = buildIdealGhostBat(rec, MISS_INPUT, createGhostBat());
  assert.ok(ghost.valid);
  near(ghost.sweetZ, -0.15, 1e-6, 'sweetZ');
});

report('ghost orientation: local +Y points grip to toe, local +Z faces the bowler', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  const g = buildIdealGhostBat(rec, { ...MISS_INPUT, leanX: 1 }, createGhostBat());
  const rotate = (x, y, z) => {
    // v' = q v q^-1, expanded
    const { qx, qy, qz, qw } = g;
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    return [x + qw * tx + (qy * tz - qz * ty), y + qw * ty + (qz * tx - qx * tz), z + qw * tz + (qx * ty - qy * tx)];
  };
  const dir = [g.toeX - g.gripX, g.toeY - g.gripY, g.toeZ - g.gripZ].map((v) => v / g.bladeLength);
  const y = rotate(0, 1, 0);
  near(y[0], dir[0], 1e-4, 'local Y x');
  near(y[1], dir[1], 1e-4, 'local Y y');
  near(y[2], dir[2], 1e-4, 'local Y z');
  const z = rotate(0, 0, 1);
  assert.ok(z[2] < -0.9, `face normal z ${z[2].toFixed(2)} should face the bowler`);
  near(Math.hypot(g.qx, g.qy, g.qz, g.qw), 1, 1e-5, 'unit quaternion');
});

report('snapshot: ball path, bounce marker, stump point and swing window are filled', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  recordPoses(rec, swingPoses(warneCross.t - 20, offStumpX, 0, 900));
  const s = buildReplaySnapshot(rec, MISS_INPUT);
  assert.equal(s.ballPoints, rec.ballCount);
  assert.equal(s.ballPath.length, s.ballPoints * 3);
  assert.ok(s.bounce && s.bounce.z < CREASE_Z, 'a bounce before the crease');
  assert.ok(s.bounce.index > 0 && s.bounce.index < s.ballPoints - 1);
  const stump = simAtZ(warneBall, phys.STUMP_PLANE_Z);
  near(s.stumpX, stump.x, 0.005, 'stumpX');
  assert.equal(s.projectionPoints, 0, 'the ball crossed the stump plane, nothing to project');
  assert.ok(s.bladePoints > 5 && s.bladePoints < rec.batCount, 'blades are windowed around the ball arrival');
});

report('a ball hit before the stumps gets a dotted projection to the stump plane', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall.filter((s) => s.z < 0.3));
  const s = buildReplaySnapshot(rec, { ...MISS_INPUT, hit: true, contactX: 0, contactY: 0.4, contactZ: 0.28 });
  assert.ok(s.projectionPoints > 3, `${s.projectionPoints} projection points`);
  const lastZ = s.projection[(s.projectionPoints - 1) * 3 + 2];
  near(lastZ, phys.STUMP_PLANE_Z, 1e-4, 'projection ends at the stump plane');
});

/* ------------------------------------------------------------- group 6 */

console.log('\n--- hit and no-swing ---');

report('hit on the sweet spot reads 100%, a toe hit reads lower, a hit has no early/late claim before the plane', () => {
  const run = (u) => {
    const rec = new ReplayRecorder();
    rec.reset(0);
    // Ball arrives in front of the crease at z = -0.1.
    for (let i = 0; i < 30; i += 1) rec.recordBall(0, 1.2 - i * 0.01, -3.0 + i * 0.1, i * 16.7);
    const tLast = 29 * 16.7;
    for (let i = 0; i < 12; i += 1) {
      const t = tLast - 11 * 16.7 + i * 16.7;
      rec.recordBat(0, 1.0, -0.1, 0, 0.35, -0.1, t);
    }
    const cy = 1.0 + u * (0.35 - 1.0);
    return buildReplaySnapshot(rec, { hit: true, contactX: 0, contactY: cy, contactZ: -0.1, leanX: 0 }).diagnostics;
  };
  const sweet = run(SWEET_SPOT_U);
  const toe = run(0.98);
  assert.equal(sweet.sweetSpotPct, 100);
  assert.equal(toe.sweetSpotPct, Math.round(sweetSpotQuality(0.98) * 100));
  assert.ok(toe.sweetSpotPct < sweet.sweetSpotPct);
  assert.equal(sweet.timingValid, false);
});

report('a still bat is not a swing: no timing, the line is still measured; no bat data: nothing claimed', () => {
  const rec = new ReplayRecorder();
  recordBall(rec, warneBall);
  const still = [];
  for (let t = warneCross.t - 300; t < warneCross.t + 300; t += 1000 / 60) {
    still.push({ gx: 0.2, gy: 1.0, gz: 0.1, tx: 0.2, ty: 0.35, tz: 0.1, t });
  }
  recordPoses(rec, still);
  const d = analyzeSwing(rec, MISS_INPUT, createReplayDiagnostics());
  assert.equal(d.timingValid, false);
  assert.equal(d.lineValid, true);
  near(d.lineErrorXCm, (warneCross.x - 0.2) * 100, 1, 'lineErrorXCm');

  const empty = new ReplayRecorder();
  recordBall(empty, warneBall);
  const e = analyzeSwing(empty, MISS_INPUT, createReplayDiagnostics());
  assert.equal(e.ballCrossed, true);
  assert.equal(e.timingValid, false);
  assert.equal(e.lineValid, false);
  assert.deepEqual(replayCallouts(e, 1), []);
});

/* ------------------------------------------------------------- group 7 */

console.log('\n--- callouts ---');

report('pill text and tone', () => {
  const mk = (over) => ({ ...createReplayDiagnostics(), ...over });
  assert.deepEqual(replayCallouts(mk({ timingValid: true, timingDeltaMs: -55 }), 1), [{ text: 'EARLY BY 55 ms', tone: 'bad' }]);
  assert.deepEqual(replayCallouts(mk({ timingValid: true, timingDeltaMs: 41.6 }), 1), [{ text: 'LATE BY 42 ms', tone: 'bad' }]);
  assert.equal(replayCallouts(mk({ timingValid: true, timingDeltaMs: ON_TIME_MS }), 1)[0].text, 'TIMING ON POINT');
  assert.deepEqual(replayCallouts(mk({ hit: true, sweetSpotPct: 94 }), 1), [{ text: 'SWEET SPOT 94%', tone: 'good' }]);
  assert.equal(replayCallouts(mk({ lineValid: true, lineErrorXCm: 16 }), 1)[0].text, 'BALL 16 cm LEG SIDE OF BAT');
  assert.equal(replayCallouts(mk({ lineValid: true, lineErrorXCm: 16 }), -1)[0].text, 'BALL 16 cm OFF SIDE OF BAT', 'a left-hander flips the sides');
  assert.equal(replayCallouts(mk({ lineValid: true, lineErrorXCm: -2 }), 1)[0].text, 'ON THE LINE');
});

/** WCAG relative luminance contrast ratio. */
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

report('legibility from 2.5 m: 28 px text (>= 24 px) and AAA contrast on every tone', () => {
  assert.ok(CALLOUT_FONT_PX >= 24, `${CALLOUT_FONT_PX} px`);
  for (const [tone, { bg, fg }] of Object.entries(CALLOUT_COLORS)) {
    const ratio = contrast(bg, fg);
    console.log(`        ${tone}: ${fg} on ${bg} = ${ratio.toFixed(1)}:1`);
    assert.ok(ratio >= 7, `${tone} contrast ${ratio.toFixed(1)}:1`);
  }
});

/* ------------------------------------------------------------- group 7b */

console.log('\n--- coaching tips cite the swing numbers ---');

report('a MISS or OUT tip cites the measured timing and line; an unmeasured swing cites nothing', () => {
  const base = { delivery: warne, result: ShotResult.MISS, speed: 0, distance: 0 };
  const tips = coaching.getCoachingTips({ ...base, timingDeltaMs: -55.4, lineErrorXCm: 16.2, legSign: 1 });
  assert.ok(tips.some((t) => t.includes('55 ms early') && t.includes('16 cm to the leg side')), tips.join(' | '));
  assert.ok(coaching.getCoachingTips({ ...base, timingDeltaMs: 62, lineErrorXCm: -9, legSign: 1 })
    .some((t) => t.includes('62 ms late') && t.includes('9 cm to the off side')));
  assert.ok(coaching.getCoachingTips({ ...base, lineErrorXCm: 16, legSign: -1 })
    .some((t) => t.includes('16 cm to the off side')), 'a left-hander flips the sides');
  assert.ok(coaching.getCoachingTips({ ...base, result: ShotResult.OUT, timingDeltaMs: 10 })
    .some((t) => t.includes('within 10 ms')));
  assert.ok(!coaching.getCoachingTips(base).some((t) => /\d+ ms|\d+ cm/.test(t)));
  assert.ok(coaching.getCoachingTips({ ...base, timingDeltaMs: -55, lineErrorXCm: 16 }).length <= 3);
});

report('swingNumbers() drops what the recorder does not trust', () => {
  const d = { ...createReplayDiagnostics(), timingValid: true, timingDeltaMs: -40, lineValid: true, lineErrorXCm: 12, hit: true };
  assert.deepEqual(coaching.swingNumbers(d, 1), { timingDeltaMs: -40, lineErrorXCm: undefined, legSign: 1 });
  assert.deepEqual(coaching.swingNumbers(undefined, -1), { timingDeltaMs: undefined, lineErrorXCm: undefined, legSign: -1 });
});

report('the ghost leans to the leg side against the leg-break, off against away swing, straight otherwise', () => {
  assert.equal(coaching.getIdealShotLean(warne), 1);
  assert.equal(coaching.getIdealShotLean(byId('lee-2002')), 0);
  assert.equal(coaching.getIdealShotLean(byId('wasim-1992')), 0);
});

/* ------------------------------------------------------------- group 8 */

console.log('\n--- replay window ---');

report('a normal ball keeps the 4 s gap and shows the replay for 3.5 s; a boundary waits for the follow-cam', () => {
  assert.deepEqual(replayTiming(false, true, false), { startDelayMs: 0, durationMs: REPLAY_DURATION_MS, nextBallDelayMs: 4000 });
  const b = replayTiming(true, true, false);
  assert.equal(b.startDelayMs, BOUNDARY_FOLLOW_MS);
  assert.ok(b.startDelayMs >= 1800, 'starts after the 1.8 s follow-cam');
  assert.ok(b.nextBallDelayMs >= b.startDelayMs + b.durationMs, 'the next ball waits for the replay');
  assert.deepEqual(replayTiming(false, false, false), { startDelayMs: 0, durationMs: 0, nextBallDelayMs: 4000 });
  assert.deepEqual(replayTiming(true, false, true), { startDelayMs: 0, durationMs: 0, nextBallDelayMs: 1500 });
  assert.ok(replayTiming(false, true, true).nextBallDelayMs >= REPLAY_DURATION_MS);
});

console.log(failures === 0 ? '\nAll replay recorder checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
