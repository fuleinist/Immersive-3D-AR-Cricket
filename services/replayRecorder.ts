import {
  BAT_BLADE_FRACTION,
  CREASE_Z,
  GRAVITY,
  STUMP_PLANE_Z,
  STUMP_ZONE_HALF_X,
  STUMP_ZONE_MAX_Y,
  SWEET_SPOT_U,
  sweetSpotQuality,
} from './shotPhysics';

/**
 * Delivery and swing recorder for the post-ball Hawk-Eye replay (issue #16).
 *
 * No React, no three, no DOM, no Math.random, no Date.now. Shared by
 * components/Ball.tsx (records), components/Scene.tsx (analyses),
 * components/HawkEyeReplay.tsx (draws) and scripts/verify-replay-recorder.mjs.
 *
 * World convention (same as shotPhysics.ts): +z runs from the bowler toward the
 * batter, +y is up, +x is the leg side for a right-hander. Time is milliseconds
 * on the performance.now() clock, stored relative to a per-delivery origin so a
 * Float32Array keeps sub-millisecond resolution however long the page has been
 * open.
 *
 * Both tracks are preallocated Float32Array rings: recording a frame writes
 * numbers into the ring and allocates nothing. The analysis and snapshot steps
 * run once per delivery (outside the frame loop) and may allocate.
 */

/* ------------------------------------------------------------------ tuning */

/** 60 Hz x 2.0 s: release to crease. 120 x (x, y, z, t) floats = 1,920 bytes. */
export const BALL_SAMPLES = 120;
/** One second of bat poses around crease arrival. 60 x 7 floats = 1,680 bytes. */
export const BAT_SAMPLES = 60;
const BALL_STRIDE = 4;
const BAT_STRIDE = 7;

/** A frame faster than 60 Hz is decimated, so a 144 Hz display does not push the
 *  release out of the 2 s ring. 12 ms passes every 60 Hz frame with jitter. */
export const MIN_BALL_SPACING_MS = 12;

/** The timing and line search only look this far either side of the ball's
 *  arrival at the bat plane. A downswing lasts well under half a second. */
export const SWING_WINDOW_MS = 250;
/** Ball-to-bat arrival gap treated as "on time" (issue #16: +/- 35 ms). */
export const ON_TIME_MS = 35;
/** The blade only counts for the line test while its sweet spot is this close to
 *  the bat plane along the pitch axis, so a backlift behind the stumps cannot
 *  claim to have covered the line. */
export const LINE_PLANE_BAND_M = 0.45;
/** A sweet-spot travel below this is not a swing, so no timing is reported. */
export const MIN_SWING_TRAVEL_M = 0.12;

/** Ideal bat sweet spot: behind the ball on the back foot, out in front on a full ball. */
export const BACK_FOOT_Z = 0.05;
export const FRONT_FOOT_Z = -0.15;
/** A first bounce this close to the crease is a full ball: play it on the front foot. */
export const FULL_BALL_PITCH_M = 3.0;

/** Ghost-bat forward lean (grip toward the bowler) and sideways lean toward the shot. */
const GHOST_FORWARD_LEAN_RAD = 0.17;
const GHOST_SIDE_LEAN_RAD = 0.14;
/** Used for the ghost length until a real blade has been recorded (0.82 * 0.8 avatar). */
const DEFAULT_BLADE_LENGTH_M = BAT_BLADE_FRACTION * 0.8;

/** Post-ball window the replay lives in. */
export const REPLAY_DURATION_MS = 3500;
export const NEXT_BALL_DELAY_MS = 4000;
export const REPLAY_TAIL_MS = 300;
/** The boundary follow-cam owns the camera for this long (followCam.ts). */
export const BOUNDARY_FOLLOW_MS = 1900;

/** Callout pills are fixed-size screen text, so they read the same at any camera
 *  distance: 28 px is above the 24 px floor for a viewer standing 2.5 m away. */
export const CALLOUT_FONT_PX = 28;
/** Pill colours: dark text on a light fill, every pair above 7:1 (WCAG AAA). */
export const CALLOUT_COLORS = {
  good: { bg: '#6ee7b7', fg: '#022c22' },
  warn: { bg: '#fcd34d', fg: '#1c1100' },
  bad: { bg: '#fca5a5', fg: '#2a0505' },
} as const;

/* ------------------------------------------------------------------- types */

export interface ReplayDiagnostics {
  /** The ball reached the bat plane (or contacted the bat before it). */
  ballCrossed: boolean;
  /** The bat swung through the window, so the timing numbers mean something. */
  timingValid: boolean;
  /** A blade pose was close to the bat plane, so the line numbers mean something. */
  lineValid: boolean;
  hit: boolean;
  /** Bat peak minus ball arrival, ms. Negative = early, positive = late. */
  timingDeltaMs: number;
  /** Ball arrival at the bat plane, ms on the recorder's clock. */
  ballCrossMs: number;
  /** Time the bat sweet spot reached its forward-most point, ms. */
  batPeakMs: number;
  /** Ball minus closest bat point, world X, cm. Positive = ball on the +x side of the bat. */
  lineErrorXCm: number;
  /** Ball minus closest bat point, world Y, cm. Positive = ball above the blade. */
  lineErrorYCm: number;
  /** Straight-line gap, cm. */
  lineErrorCm: number;
  /** Sweet-spot quality at contact, 0-100; 0 when the ball was not hit. */
  sweetSpotPct: number;
}

export interface GhostBat {
  valid: boolean;
  gripX: number; gripY: number; gripZ: number;
  toeX: number; toeY: number; toeZ: number;
  /** Where the sweet spot sits: the ball's centre at the ideal contact plane. */
  sweetX: number; sweetY: number; sweetZ: number;
  /** Orientation of the blade in the Avatar's bat frame: local +Y grip to toe, +Z face. */
  qx: number; qy: number; qz: number; qw: number;
  bladeLength: number;
}

export interface ReplayInput {
  /** The ball met the bat. */
  hit: boolean;
  /** World contact point; only read when hit. */
  contactX: number; contactY: number; contactZ: number;
  /** World x sign of the side the ideal shot is played to: +1 leg, -1 off, 0 straight. */
  leanX: number;
  /** Bat plane the ball is timed against. */
  planeZ?: number;
}

export interface ReplaySnapshot {
  fieldReview?: import('./fieldingSim').FieldReview | null;
  fieldView?: boolean;
  /** x, y, z per point, oldest first. */
  ballPath: Float32Array;
  ballPoints: number;
  /** First bounce, or null when the track never touched the pitch. */
  bounce: { x: number; y: number; z: number; index: number } | null;
  /** Dotted continuation from the last ball sample to the stump plane. Empty when the
   *  ball already crossed it. */
  projection: Float32Array;
  projectionPoints: number;
  /** Where the ball is, or would be, at the stump plane. */
  stumpX: number; stumpY: number;
  wouldHitStumps: boolean;
  /** Blade poses inside the swing window: grip xyz then toe xyz per pose, oldest first. */
  blades: Float32Array;
  bladePoints: number;
  diagnostics: ReplayDiagnostics;
  ghost: GhostBat;
  /** Read the short follow-through only on demand, before the next reset. */
  inspectFrames?: () => import('./inspection').ContactFrame[];
}

export type CalloutTone = 'good' | 'warn' | 'bad';
export interface Callout { text: string; tone: CalloutTone }

/* -------------------------------------------------------------- factories */

export function createReplayDiagnostics(): ReplayDiagnostics {
  return {
    ballCrossed: false,
    timingValid: false,
    lineValid: false,
    hit: false,
    timingDeltaMs: 0,
    ballCrossMs: 0,
    batPeakMs: 0,
    lineErrorXCm: 0,
    lineErrorYCm: 0,
    lineErrorCm: 0,
    sweetSpotPct: 0,
  };
}

export function createGhostBat(): GhostBat {
  return {
    valid: false,
    gripX: 0, gripY: 0, gripZ: 0,
    toeX: 0, toeY: 0, toeZ: 0,
    sweetX: 0, sweetY: 0, sweetZ: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    bladeLength: DEFAULT_BLADE_LENGTH_M,
  };
}

/* ---------------------------------------------------------------- recorder */

export class ReplayRecorder {
  readonly ballTrack = new Float32Array(BALL_SAMPLES * BALL_STRIDE);
  readonly batTrack = new Float32Array(BAT_SAMPLES * BAT_STRIDE);

  private ballHead = 0;
  private ballN = 0;
  private batHead = 0;
  private batN = 0;
  private originMs = 0;
  private lastBallRel = Number.NEGATIVE_INFINITY;
  private lastBatRel = Number.NEGATIVE_INFINITY;
  followThrough: ReplayRecorder | null = null;

  /** Keep outgoing motion out of the delivery track and its first-bounce search. */
  startFollowThrough(): ReplayRecorder {
    const copy = new ReplayRecorder();
    copy.ballTrack.set(this.ballTrack);
    copy.batTrack.set(this.batTrack);
    copy.originMs = this.originMs;
    copy.ballHead = this.ballHead;
    copy.ballN = this.ballN;
    copy.batHead = this.batHead;
    copy.batN = this.batN;
    copy.lastBallRel = this.lastBallRel;
    copy.lastBatRel = this.lastBatRel;
    this.followThrough = copy;
    return copy;
  }

  get ballCount(): number { return this.ballN; }
  get batCount(): number { return this.batN; }
  /** The clock origin set by reset(): sample times are relative to it. */
  get origin(): number { return this.originMs; }

  /** Starts a new delivery. Counters go back to zero; the buffers are reused. */
  reset(originMs: number): void {
    this.followThrough = null;
    this.ballHead = 0;
    this.ballN = 0;
    this.batHead = 0;
    this.batN = 0;
    this.originMs = Number.isFinite(originMs) ? originMs : 0;
    this.lastBallRel = Number.NEGATIVE_INFINITY;
    this.lastBatRel = Number.NEGATIVE_INFINITY;
  }

  /** Records one ball centre. Returns false for a non-finite or too-close frame. */
  recordBall(x: number, y: number, z: number, tMs: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(tMs)) return false;
    const t = tMs - this.originMs;
    if (t - this.lastBallRel < MIN_BALL_SPACING_MS) return false;
    const o = this.ballHead * BALL_STRIDE;
    const b = this.ballTrack;
    b[o] = x;
    b[o + 1] = y;
    b[o + 2] = z;
    b[o + 3] = t;
    this.ballHead = (this.ballHead + 1) % BALL_SAMPLES;
    if (this.ballN < BALL_SAMPLES) this.ballN += 1;
    this.lastBallRel = t;
    return true;
  }

  /** Records one bat blade pose (grip and toe, world metres). A repeat of the same
   *  pose-frame timestamp is ignored. Returns true when stored. */
  recordBat(gx: number, gy: number, gz: number, tx: number, ty: number, tz: number, tMs: number): boolean {
    if (
      !Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz) ||
      !Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz) ||
      !Number.isFinite(tMs)
    ) return false;
    const t = tMs - this.originMs;
    if (t <= this.lastBatRel) return false;
    const o = this.batHead * BAT_STRIDE;
    const b = this.batTrack;
    b[o] = gx;
    b[o + 1] = gy;
    b[o + 2] = gz;
    b[o + 3] = tx;
    b[o + 4] = ty;
    b[o + 5] = tz;
    b[o + 6] = t;
    this.batHead = (this.batHead + 1) % BAT_SAMPLES;
    if (this.batN < BAT_SAMPLES) this.batN += 1;
    this.lastBatRel = t;
    return true;
  }

  /** Float offset of ball sample i (0 = oldest) in ballTrack. */
  ballBase(i: number): number {
    return (((this.ballHead - this.ballN + i) % BALL_SAMPLES + BALL_SAMPLES) % BALL_SAMPLES) * BALL_STRIDE;
  }

  /** Float offset of bat sample i (0 = oldest) in batTrack. */
  batBase(i: number): number {
    return (((this.batHead - this.batN + i) % BAT_SAMPLES + BAT_SAMPLES) % BAT_SAMPLES) * BAT_STRIDE;
  }
}

/* -------------------------------------------------------------- track maths */

interface BallPoint { x: number; y: number; t: number }
const scratchPoint: BallPoint = { x: 0, y: 0, t: 0 };

/** First crossing of plane z along the ball track, linearly interpolated. */
function ballAtZ(rec: ReplayRecorder, z: number, out: BallPoint): boolean {
  const n = rec.ballCount;
  const b = rec.ballTrack;
  for (let i = 0; i < n - 1; i += 1) {
    const a = rec.ballBase(i);
    const c = rec.ballBase(i + 1);
    const z0 = b[a + 2];
    const z1 = b[c + 2];
    if (z0 < z && z1 >= z) {
      const f = z1 === z0 ? 0 : (z - z0) / (z1 - z0);
      out.x = b[a] + (b[c] - b[a]) * f;
      out.y = b[a + 1] + (b[c + 1] - b[a + 1]) * f;
      out.t = b[a + 3] + (b[c + 3] - b[a + 3]) * f;
      return true;
    }
  }
  return false;
}

/** Shared by the live mark (only the newest triple) and frozen replay. */
export function isBounce(rec: ReplayRecorder, i: number): boolean {
  if (i < 1 || i + 1 >= rec.ballCount) return false;
  const b = rec.ballTrack;
  const y0 = b[rec.ballBase(i - 1) + 1];
  const y1 = b[rec.ballBase(i) + 1];
  const y2 = b[rec.ballBase(i + 1) + 1];
  return y1 <= y0 && y1 < y2 && y1 < 0.3;
}

function findBounceIndex(rec: ReplayRecorder): number {
  for (let i = 1; i < rec.ballCount - 1; i += 1) {
    if (isBounce(rec, i)) return i;
  }
  return -1;
}

/** Sweet-spot height-independent point of bat sample i: grip + u * (toe - grip). */
function sweetZ(bat: Float32Array, base: number): number {
  return bat[base + 2] + SWEET_SPOT_U * (bat[base + 5] - bat[base + 2]);
}

/** Vertex time of the parabola through three (t, z) points; falls back to t1. */
function parabolaVertexT(t0: number, z0: number, t1: number, z1: number, t2: number, z2: number): number {
  const num = (t1 - t0) * (t1 - t0) * (z1 - z2) - (t1 - t2) * (t1 - t2) * (z1 - z0);
  const den = (t1 - t0) * (z1 - z2) - (t1 - t2) * (z1 - z0);
  if (!Number.isFinite(den) || Math.abs(den) < 1e-9) return t1;
  const v = t1 - 0.5 * (num / den);
  return v < t0 || v > t2 || !Number.isFinite(v) ? t1 : v;
}

/** Squared XY distance from (px, py) to the segment a-b, plus the closest point. */
const closest = { x: 0, y: 0, d2: 0 };
function closestOnSegmentXY(px: number, py: number, ax: number, ay: number, bx: number, by: number): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let s = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  if (s < 0) s = 0;
  else if (s > 1) s = 1;
  closest.x = ax + dx * s;
  closest.y = ay + dy * s;
  const ex = px - closest.x;
  const ey = py - closest.y;
  closest.d2 = ex * ex + ey * ey;
}

/* ---------------------------------------------------------------- analysis */

/**
 * Quantitative swing diagnostics, valid on a MISS or a BOWLED as much as on a hit.
 *
 *  timingDeltaMs  bat sweet spot's forward-most point (parabola through the three
 *                 poses around the minimum) minus the ball's arrival at the bat plane.
 *  lineErrorXCm / lineErrorYCm / lineErrorCm  ball centre at the bat plane minus the
 *                 closest point on the blades swept through the window (XY projection).
 *  sweetSpotPct   for a hit, the quality the swept collider used for the contact.
 */
export function analyzeSwing(rec: ReplayRecorder, input: ReplayInput, out: ReplayDiagnostics): ReplayDiagnostics {
  const planeZ = input.planeZ ?? CREASE_Z;
  out.ballCrossed = false;
  out.timingValid = false;
  out.lineValid = false;
  out.hit = input.hit;
  out.timingDeltaMs = 0;
  out.ballCrossMs = 0;
  out.batPeakMs = 0;
  out.lineErrorXCm = 0;
  out.lineErrorYCm = 0;
  out.lineErrorCm = 0;
  out.sweetSpotPct = 0;

  const nBall = rec.ballCount;
  if (nBall < 2) return out;

  // Where and when the ball is at the bat plane. A hit before the plane uses the
  // contact point and the time of the last ball sample.
  let ballX: number;
  let ballY: number;
  let tBall: number;
  let reachedPlane = false;
  if (ballAtZ(rec, planeZ, scratchPoint)) {
    ballX = scratchPoint.x;
    ballY = scratchPoint.y;
    tBall = scratchPoint.t;
    reachedPlane = true;
  } else if (input.hit) {
    ballX = input.contactX;
    ballY = input.contactY;
    tBall = rec.ballTrack[rec.ballBase(nBall - 1) + 3];
  } else {
    return out;
  }
  if (input.hit) {
    ballX = input.contactX;
    ballY = input.contactY;
  }
  out.ballCrossed = true;
  out.ballCrossMs = tBall;

  const nBat = rec.batCount;
  if (nBat < 3) return out;
  const bat = rec.batTrack;

  // Window of poses around the ball's arrival.
  let lo = -1;
  let hi = -1;
  for (let i = 0; i < nBat; i += 1) {
    const t = bat[rec.batBase(i) + 6];
    if (Math.abs(t - tBall) <= SWING_WINDOW_MS) {
      if (lo < 0) lo = i;
      hi = i;
    }
  }
  if (lo < 0) return out;

  // Timing: the forward-most sweet-spot pose, refined with a parabola. Needs the
  // ball to have reached the plane (the time is only a gap if both times exist)
  // and a real swing.
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let minI = lo;
  for (let i = lo; i <= hi; i += 1) {
    const z = sweetZ(bat, rec.batBase(i));
    if (z < minZ) { minZ = z; minI = i; }
    if (z > maxZ) maxZ = z;
  }
  if (reachedPlane && maxZ - minZ >= MIN_SWING_TRAVEL_M) {
    const b1 = rec.batBase(minI);
    let peakT = bat[b1 + 6];
    if (minI > lo && minI < hi) {
      const b0 = rec.batBase(minI - 1);
      const b2 = rec.batBase(minI + 1);
      peakT = parabolaVertexT(bat[b0 + 6], sweetZ(bat, b0), bat[b1 + 6], minZ, bat[b2 + 6], sweetZ(bat, b2));
    }
    out.batPeakMs = peakT;
    out.timingDeltaMs = peakT - tBall;
    out.timingValid = true;
  }

  // Line: closest point on the blades near the bat plane.
  let bestD2 = Number.POSITIVE_INFINITY;
  let bestX = 0;
  let bestY = 0;
  for (let i = lo; i <= hi; i += 1) {
    const o = rec.batBase(i);
    if (Math.abs(sweetZ(bat, o) - planeZ) > LINE_PLANE_BAND_M) continue;
    closestOnSegmentXY(ballX, ballY, bat[o], bat[o + 1], bat[o + 3], bat[o + 4]);
    if (closest.d2 < bestD2) {
      bestD2 = closest.d2;
      bestX = closest.x;
      bestY = closest.y;
    }
  }
  if (bestD2 < Number.POSITIVE_INFINITY) {
    out.lineErrorXCm = (ballX - bestX) * 100;
    out.lineErrorYCm = (ballY - bestY) * 100;
    out.lineErrorCm = Math.sqrt(bestD2) * 100;
    out.lineValid = true;
  }

  // Sweet spot: where along the blade the ball met it, from the pose nearest the
  // last ball sample.
  if (input.hit) {
    const tLast = rec.ballTrack[rec.ballBase(nBall - 1) + 3];
    let nearest = nBat - 1;
    let nearestGap = Number.POSITIVE_INFINITY;
    for (let i = 0; i < nBat; i += 1) {
      const gap = Math.abs(bat[rec.batBase(i) + 6] - tLast);
      if (gap < nearestGap) { nearestGap = gap; nearest = i; }
    }
    const o = rec.batBase(nearest);
    const bx = bat[o + 3] - bat[o];
    const by = bat[o + 4] - bat[o + 1];
    const bz = bat[o + 5] - bat[o + 2];
    const len2 = bx * bx + by * by + bz * bz;
    if (len2 > 1e-9) {
      const u = ((input.contactX - bat[o]) * bx + (input.contactY - bat[o + 1]) * by + (input.contactZ - bat[o + 2]) * bz) / len2;
      out.sweetSpotPct = Math.round(sweetSpotQuality(u) * 100);
    }
  }
  return out;
}

/** Writes an orthonormal basis (columns x, y, z) into a quaternion. */
function basisToQuat(
  xx: number, xy: number, xz: number,
  yx: number, yy: number, yz: number,
  zx: number, zy: number, zz: number,
  out: GhostBat,
): void {
  const trace = xx + yy + zz;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    out.qw = 0.25 * s;
    out.qx = (yz - zy) / s;
    out.qy = (zx - xz) / s;
    out.qz = (xy - yx) / s;
  } else if (xx > yy && xx > zz) {
    const s = Math.sqrt(1 + xx - yy - zz) * 2;
    out.qw = (yz - zy) / s;
    out.qx = 0.25 * s;
    out.qy = (yx + xy) / s;
    out.qz = (zx + xz) / s;
  } else if (yy > zz) {
    const s = Math.sqrt(1 + yy - xx - zz) * 2;
    out.qw = (zx - xz) / s;
    out.qx = (yx + xy) / s;
    out.qy = 0.25 * s;
    out.qz = (zy + yz) / s;
  } else {
    const s = Math.sqrt(1 + zz - xx - yy) * 2;
    out.qw = (xy - yx) / s;
    out.qx = (zx + xz) / s;
    out.qy = (zy + yz) / s;
    out.qz = 0.25 * s;
  }
}

/**
 * The bat the player needed: the sweet spot (u = 0.62) squarely on the ball's real
 * path at z = +0.05 m, or at z = -0.15 m on a full ball, the blade pointing down
 * with a slight forward lean and leaning toward the side the shot should go.
 * Uses the player's own blade length so the ghost is the same bat.
 */
export function buildIdealGhostBat(rec: ReplayRecorder, input: ReplayInput, out: GhostBat): GhostBat {
  out.valid = false;
  const n = rec.ballCount;
  if (n < 2) return out;
  const b = rec.ballTrack;

  const bounceIndex = findBounceIndex(rec);
  const planeZ = input.planeZ ?? CREASE_Z;
  const full = bounceIndex >= 0 && planeZ - b[rec.ballBase(bounceIndex) + 2] < FULL_BALL_PITCH_M;
  const targetZ = full ? FRONT_FOOT_Z : BACK_FOOT_Z;

  // The ball's real (post-spin) path at the target plane; clamp to the track ends
  // when a hit or a short track never covered it.
  let x: number;
  let y: number;
  let z = targetZ;
  if (ballAtZ(rec, targetZ, scratchPoint)) {
    x = scratchPoint.x;
    y = scratchPoint.y;
  } else {
    const first = rec.ballBase(0);
    const last = rec.ballBase(n - 1);
    const o = targetZ < b[first + 2] ? first : last;
    x = b[o];
    y = b[o + 1];
    z = b[o + 2];
  }

  let length = DEFAULT_BLADE_LENGTH_M;
  if (rec.batCount > 0) {
    const o = rec.batBase(rec.batCount - 1);
    const bl = Math.hypot(
      rec.batTrack[o + 3] - rec.batTrack[o],
      rec.batTrack[o + 4] - rec.batTrack[o + 1],
      rec.batTrack[o + 5] - rec.batTrack[o + 2],
    );
    if (bl > 0.2 && bl < 1.5) length = bl;
  }

  // Grip-to-toe direction: down, toe back toward the stumps (grip leads), grip
  // leaning toward the shot side.
  let dx = -input.leanX * Math.sin(GHOST_SIDE_LEAN_RAD);
  let dy = -1;
  let dz = Math.sin(GHOST_FORWARD_LEAN_RAD);
  const dl = Math.hypot(dx, dy, dz);
  dx /= dl; dy /= dl; dz /= dl;

  out.sweetX = x;
  out.sweetY = y;
  out.sweetZ = z;
  out.bladeLength = length;
  out.gripX = x - dx * SWEET_SPOT_U * length;
  out.gripY = y - dy * SWEET_SPOT_U * length;
  out.gripZ = z - dz * SWEET_SPOT_U * length;
  out.toeX = out.gripX + dx * length;
  out.toeY = out.gripY + dy * length;
  out.toeZ = out.gripZ + dz * length;

  // Face normal: toward the bowler (-z), made perpendicular to the blade.
  let fx = 0;
  let fy = 0;
  let fz = -1;
  const fd = fx * dx + fy * dy + fz * dz;
  fx -= fd * dx; fy -= fd * dy; fz -= fd * dz;
  const fl = Math.hypot(fx, fy, fz);
  fx /= fl; fy /= fl; fz /= fl;
  // local +X = +Y x +Z
  const rx = dy * fz - dz * fy;
  const ry = dz * fx - dx * fz;
  const rz = dx * fy - dy * fx;
  basisToQuat(rx, ry, rz, dx, dy, dz, fx, fy, fz, out);
  out.valid = true;
  return out;
}

/* -------------------------------------------------------------- snapshot */

const PROJECTION_STEP_M = 0.12;
const MAX_PROJECTION_POINTS = 24;

/**
 * Freezes the recorded delivery into plain arrays for the replay to draw. Runs once
 * per delivery, after the outcome; it allocates, the frame loop never calls it.
 */
export function buildReplaySnapshot(rec: ReplayRecorder, input: ReplayInput): ReplaySnapshot {
  const diagnostics = analyzeSwing(rec, input, createReplayDiagnostics());
  const ghost = buildIdealGhostBat(rec, input, createGhostBat());

  const n = rec.ballCount;
  const b = rec.ballTrack;
  const ballPath = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const o = rec.ballBase(i);
    ballPath[i * 3] = b[o];
    ballPath[i * 3 + 1] = b[o + 1];
    ballPath[i * 3 + 2] = b[o + 2];
  }

  const bi = findBounceIndex(rec);
  const bounce = bi >= 0
    ? { x: ballPath[bi * 3], y: 0.01, z: ballPath[bi * 3 + 2], index: bi }
    : null;

  // Stump plane: the track's own crossing when there is one, otherwise a
  // ballistic projection from the last two samples.
  let stumpX = 0;
  let stumpY = 0;
  let wouldHit = false;
  let projection = new Float32Array(0);
  let projectionPoints = 0;
  if (ballAtZ(rec, STUMP_PLANE_Z, scratchPoint)) {
    stumpX = scratchPoint.x;
    stumpY = scratchPoint.y;
    wouldHit = Math.abs(stumpX) <= STUMP_ZONE_HALF_X && stumpY <= STUMP_ZONE_MAX_Y && stumpY >= 0;
  } else if (n >= 2) {
    const a = rec.ballBase(n - 2);
    const c = rec.ballBase(n - 1);
    const dt = (b[c + 3] - b[a + 3]) / 1000;
    const vz = dt > 0 ? (b[c + 2] - b[a + 2]) / dt : 0;
    if (vz > 0.5) {
      const vx = (b[c] - b[a]) / dt;
      const vy = (b[c + 1] - b[a + 1]) / dt;
      const total = (STUMP_PLANE_Z - b[c + 2]);
      const pts = Math.min(MAX_PROJECTION_POINTS, Math.max(0, Math.ceil(total / PROJECTION_STEP_M)));
      projection = new Float32Array(pts * 3);
      for (let k = 1; k <= pts; k += 1) {
        const z = b[c + 2] + (total * k) / pts;
        const t = (z - b[c + 2]) / vz;
        const x = b[c] + vx * t;
        const y = Math.max(0, b[c + 1] + vy * t - 0.5 * GRAVITY * t * t);
        projection[projectionPoints * 3] = x;
        projection[projectionPoints * 3 + 1] = y;
        projection[projectionPoints * 3 + 2] = z;
        projectionPoints += 1;
        stumpX = x;
        stumpY = y;
      }
      wouldHit = Math.abs(stumpX) <= STUMP_ZONE_HALF_X && stumpY <= STUMP_ZONE_MAX_Y;
    }
  }

  // Swept blades inside the swing window, around the ball's arrival.
  const nBat = rec.batCount;
  const bat = rec.batTrack;
  let count = 0;
  const blades = new Float32Array(nBat * 6);
  for (let i = 0; i < nBat; i += 1) {
    const o = rec.batBase(i);
    if (diagnostics.ballCrossed && Math.abs(bat[o + 6] - diagnostics.ballCrossMs) > SWING_WINDOW_MS) continue;
    for (let k = 0; k < 6; k += 1) blades[count * 6 + k] = bat[o + k];
    count += 1;
  }

  return {
    ballPath,
    ballPoints: n,
    bounce,
    projection,
    projectionPoints,
    stumpX,
    stumpY,
    wouldHitStumps: wouldHit,
    blades,
    bladePoints: count,
    diagnostics,
    ghost,
  };
}

/* -------------------------------------------------------- text and timing */

/**
 * Pill text for the replay, plain and short enough to read from 2.5 m. Only
 * numbers the recorder trusts become a pill.
 */
export function replayCallouts(d: ReplayDiagnostics, legSign: number): Callout[] {
  const pills: Callout[] = [];
  if (d.timingValid) {
    const ms = Math.round(Math.abs(d.timingDeltaMs));
    if (Math.abs(d.timingDeltaMs) <= ON_TIME_MS) pills.push({ text: 'TIMING ON POINT', tone: 'good' });
    else if (d.timingDeltaMs < 0) pills.push({ text: `EARLY BY ${ms} ms`, tone: 'bad' });
    else pills.push({ text: `LATE BY ${ms} ms`, tone: 'bad' });
  }
  if (d.hit) {
    if (d.sweetSpotPct > 0) pills.push({ text: `SWEET SPOT ${d.sweetSpotPct}%`, tone: d.sweetSpotPct >= 85 ? 'good' : 'warn' });
  } else if (d.lineValid) {
    const cm = Math.round(Math.abs(d.lineErrorXCm));
    if (cm >= 5) {
      const legSide = d.lineErrorXCm * legSign > 0;
      pills.push({ text: `BALL ${cm} cm ${legSide ? 'LEG' : 'OFF'} SIDE OF BAT`, tone: 'bad' });
    } else {
      pills.push({ text: 'ON THE LINE', tone: 'good' });
    }
  }
  return pills;
}

export interface ReplayTiming {
  /** Delay before the replay appears. */
  startDelayMs: number;
  durationMs: number;
  /** Delay before the next delivery (or the result card on the last ball). */
  nextBallDelayMs: number;
}

/**
 * The replay sits inside the post-ball window. A boundary first plays the follow-cam,
 * so the replay starts after it and the next ball waits for the replay to finish.
 */
export function replayTiming(boundary: boolean, replayOn: boolean, lastBall: boolean): ReplayTiming {
  const baseNext = lastBall ? 1500 : NEXT_BALL_DELAY_MS;
  if (!replayOn) return { startDelayMs: 0, durationMs: 0, nextBallDelayMs: baseNext };
  const startDelayMs = boundary ? BOUNDARY_FOLLOW_MS : 0;
  const nextBallDelayMs = Math.max(baseNext, startDelayMs + REPLAY_DURATION_MS + REPLAY_TAIL_MS);
  return { startDelayMs, durationMs: REPLAY_DURATION_MS, nextBallDelayMs };
}
