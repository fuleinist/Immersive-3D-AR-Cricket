/**
 * Pure bowler timeline for issue #14: the run-up and release telegraph.
 *
 * No React, no three, no DOM. components/Bowler.tsx, components/Ball.tsx and
 * components/PitchTargetRing.tsx read the same clock and the same pose
 * function, and scripts/verify-bowler-timeline.mjs runs them headless.
 *
 * Three beats before release (RELEASE_TIME_S = 1.40 s):
 *   RUN_UP  0.00 - 0.85 s  approach from z = -22.5 to z = -19.2
 *   GATHER  0.85 - 1.20 s  plant and coil: the cue to start the backlift
 *   RELEASE 1.20 - 1.40 s  arm over the top, ball leaves the hand at 1.40 s
 * then FOLLOW_THROUGH to TIMELINE_END_S = 1.45 s.
 *
 * World convention is the scene's: +z runs from the bowler toward the batter,
 * +y is up, -x is the off side for a right-hander.
 */

import type { Vec3 } from './shotPhysics';

/* ------------------------------------------------------------------ timing */

export const RUN_UP_END_S = 0.85;
export const GATHER_END_S = 1.20;
export const RELEASE_TIME_S = 1.40;
export const TIMELINE_END_S = 1.45;

export type BowlerPhase = 'RUN_UP' | 'GATHER' | 'RELEASE' | 'FOLLOW_THROUGH';

/* ---------------------------------------------------------------- geometry */

/** Where the ball leaves the hand: [releaseX, RELEASE_Y, RELEASE_Z]. */
export const RELEASE_Y = 2.05;
export const RELEASE_Z = -18.5;

export const RUN_UP_START_Z = -22.5;
export const RUN_UP_END_Z = -19.2;

/** Matte off-white sightscreen behind the bowler's arm. */
export const SIGHTSCREEN_Z = -24;
export const SIGHTSCREEN_WIDTH = 9;
export const SIGHTSCREEN_HEIGHT = 4.5;

/** Bowling arm: a rigid segment pivoting at the shoulder in the y-z plane. */
export const ARM_LENGTH = 0.7;
export const SHOULDER_Y = 1.45;

/** Arm angle in radians, measured forward from straight up (0 = overhead,
 *  +PI/2 = horizontal toward the batter, +-PI = straight down). It only ever
 *  increases, so the arm swings down, back, over the top and through. */
const ARM_TUCKED = -1.25 * Math.PI;
const ARM_COILED = -(5 / 6) * Math.PI;
const ARM_RELEASE = Math.acos((RELEASE_Y - SHOULDER_Y) / ARM_LENGTH);
const ARM_FOLLOW_THROUGH = ARM_RELEASE + 0.75;

/** Shoulder z at release: the release point sits ARM_LENGTH * sin(angle) ahead. */
const SHOULDER_Z_RELEASE = RELEASE_Z - ARM_LENGTH * Math.sin(ARM_RELEASE);
const SHOULDER_Z_GATHER_END = SHOULDER_Z_RELEASE - 0.06;
const SHOULDER_Z_END = SHOULDER_Z_RELEASE + 0.3;

/** Linear damping of the ball body (components/Ball.tsx uses this value). */
export const BALL_LINEAR_DAMPING = 0.05;

/** Ball-centre height at the first pitch contact (the harness' BALL_R). */
export const PITCH_CONTACT_Y = 0.05;

/** A ball that pitches at or beyond this z is a full length (yorker). */
export const FULL_LENGTH_MIN_Z = -2.0;

/* ----------------------------------------------------------------- the clock */

/** Wall-clock start of the current delivery. Everything else derives from it,
 *  so the bowler, the ball and the ring cannot disagree about "now". */
export interface BowlerClock {
  running: boolean;
  startMs: number;
}

export function createBowlerClock(): BowlerClock {
  return { running: false, startMs: 0 };
}

export function startBowlerClock(clock: BowlerClock, nowMs: number): void {
  clock.running = true;
  clock.startMs = nowMs;
}

export function stopBowlerClock(clock: BowlerClock): void {
  clock.running = false;
}

/** Seconds since the run-up began; 0 while the clock is stopped. */
export function bowlerElapsedS(clock: BowlerClock, nowMs: number): number {
  return clock.running ? Math.max(0, (nowMs - clock.startMs) / 1000) : 0;
}

/* ------------------------------------------------------------------- phases */

export function bowlerPhaseAt(t: number): BowlerPhase {
  if (t < RUN_UP_END_S) return 'RUN_UP';
  if (t < GATHER_END_S) return 'GATHER';
  if (t < RELEASE_TIME_S) return 'RELEASE';
  return 'FOLLOW_THROUGH';
}

/** 0 at the start of the run-up, exactly 1 from the release on. */
export function releasePhase(t: number): number {
  return Math.min(1, Math.max(0, t / RELEASE_TIME_S));
}

/** True on the one frame whose clock reading first reaches the release. */
export function releaseCrossed(prevT: number, t: number): boolean {
  return prevT < RELEASE_TIME_S && t >= RELEASE_TIME_S;
}

/* --------------------------------------------------------------------- pose */

export type RunUpStyle = 'BRISK' | 'SMOOTH';

/** Pace bowlers (Bumrah's slower ball included) sprint in with the same run-up
 *  as express pace; the two spinners walk in on a smooth angle. */
export function runUpStyle(spin: readonly [number, number, number]): RunUpStyle {
  return Math.abs(spin[2]) >= 10 ? 'SMOOTH' : 'BRISK';
}

export interface BowlerPose {
  phase: BowlerPhase;
  /** Shoulder z (the body is a column through this point). */
  bodyZ: number;
  /** Bowling arm angle, see ARM_TUCKED above. */
  armAngle: number;
  /** Bowling hand, world metres. */
  hand: Vec3;
  /** Leg swing in radians; 0 once the front foot plants. */
  legSwing: number;
}

export function createBowlerPose(): BowlerPose {
  return { phase: 'RUN_UP', bodyZ: RUN_UP_START_Z, armAngle: ARM_TUCKED, hand: { x: 0, y: 0, z: 0 }, legSwing: 0 };
}

const smooth = (u: number) => u * u * (3 - 2 * u);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const clamp01 = (u: number) => Math.min(1, Math.max(0, u));

/**
 * The bowler at clock time t. Writes into out and returns it. At
 * t = RELEASE_TIME_S the hand is exactly [releaseX, RELEASE_Y, RELEASE_Z].
 */
export function bowlerPoseAt(t: number, releaseX: number, style: RunUpStyle, out: BowlerPose): BowlerPose {
  const time = Math.max(0, t);
  out.phase = bowlerPhaseAt(time);

  let armAngle: number;
  let bodyZ: number;
  if (time < RUN_UP_END_S) {
    bodyZ = lerp(RUN_UP_START_Z, RUN_UP_END_Z, time / RUN_UP_END_S);
    armAngle = ARM_TUCKED;
  } else if (time < GATHER_END_S) {
    const u = smooth((time - RUN_UP_END_S) / (GATHER_END_S - RUN_UP_END_S));
    bodyZ = lerp(RUN_UP_END_Z, SHOULDER_Z_GATHER_END, u);
    armAngle = lerp(ARM_TUCKED, ARM_COILED, u);
  } else if (time < RELEASE_TIME_S) {
    // Accelerating arm: the whip is slow at the top of the coil, fastest at release.
    const u = (time - GATHER_END_S) / (RELEASE_TIME_S - GATHER_END_S);
    bodyZ = lerp(SHOULDER_Z_GATHER_END, SHOULDER_Z_RELEASE, u);
    armAngle = lerp(ARM_COILED, ARM_RELEASE, u * u);
  } else {
    const u = clamp01((time - RELEASE_TIME_S) / (TIMELINE_END_S - RELEASE_TIME_S));
    bodyZ = lerp(SHOULDER_Z_RELEASE, SHOULDER_Z_END, u);
    armAngle = lerp(ARM_RELEASE, ARM_FOLLOW_THROUGH, u);
  }

  const brisk = style === 'BRISK';
  const stride = Math.sin(2 * Math.PI * (brisk ? 2.8 : 1.6) * Math.min(time, RUN_UP_END_S));
  out.legSwing = time < RUN_UP_END_S ? stride * (brisk ? 0.75 : 0.35) : 0;

  out.bodyZ = bodyZ;
  out.armAngle = armAngle;
  out.hand.x = releaseX;
  out.hand.y = SHOULDER_Y + ARM_LENGTH * Math.cos(armAngle);
  out.hand.z = bodyZ + ARM_LENGTH * Math.sin(armAngle);
  return out;
}

/** The ball's launch point for a delivery. */
export function releasePoint(releaseX: number, out: Vec3): Vec3 {
  out.x = releaseX;
  out.y = RELEASE_Y;
  out.z = RELEASE_Z;
  return out;
}

/* ------------------------------------------------------------ release tells */

/** The one visual cue data/coaching.ts tells the player to look for. */
export type ReleaseTell = 'LEG_BREAK' | 'DOOSRA' | 'SLOWER_BALL' | 'SWING' | 'NONE';

export interface TellInput {
  dip: number;
  swing: number;
  spin: readonly [number, number, number];
}

/** Same thresholds as data/coaching.ts, so the cue and the advice agree. */
export function releaseTell(d: TellInput): ReleaseTell {
  if (d.spin[2] >= 10) return 'LEG_BREAK';
  if (d.spin[2] <= -10) return 'DOOSRA';
  if (Math.abs(d.spin[0]) >= 10 && d.dip >= -1.0) return 'SLOWER_BALL';
  if (Math.abs(d.swing) >= 0.5) return 'SWING';
  return 'NONE';
}

/* ------------------------------------------------------------ bounce point */

export interface BouncePoint {
  /** Seconds after release. */
  t: number;
  x: number;
  z: number;
}

export function createBouncePoint(): BouncePoint {
  return { t: 0, x: 0, z: 0 };
}

/**
 * Where the ball first pitches. Closed form for the model components/Ball.tsx
 * runs: gravity, cannon's per-step linear damping (v *= (1 - d)^dt, i.e. a
 * drag rate k = -ln(1 - d)) and the constant lateral swing acceleration.
 *
 *   y(t) = y0 + (vy0 + g / k)(1 - e^-kt) / k - g t / k
 *   z(t) = z0 + vz0 (1 - e^-kt) / k
 *   x(t) = x0 + vx0 (1 - e^-kt) / k + (a / k)(t - (1 - e^-kt) / k)
 *
 * The contact time solves y(t) = PITCH_CONTACT_Y by Newton's method.
 */
export function predictBouncePoint(
  pos0: Vec3,
  vel0: Vec3,
  swingAccel: number,
  out: BouncePoint,
  damping: number = BALL_LINEAR_DAMPING,
  gravity: number = 9.8,
): BouncePoint {
  const k = -Math.log(1 - damping);
  const drift = vel0.y + gravity / k;
  const yAt = (t: number) => pos0.y + (drift * (1 - Math.exp(-k * t))) / k - (gravity * t) / k;
  const vyAt = (t: number) => drift * Math.exp(-k * t) - gravity / k;

  let t = 0;
  if (pos0.y > PITCH_CONTACT_Y) {
    // The vacuum solution is the starting guess; damping only moves it a little.
    const disc = vel0.y * vel0.y + 2 * gravity * (pos0.y - PITCH_CONTACT_Y);
    t = (vel0.y + Math.sqrt(disc)) / gravity;
    for (let i = 0; i < 8; i++) {
      const dt = (yAt(t) - PITCH_CONTACT_Y) / vyAt(t);
      t -= dt;
      if (Math.abs(dt) < 1e-9) break;
    }
  }

  const travel = (1 - Math.exp(-k * t)) / k;
  out.t = t;
  out.z = pos0.z + vel0.z * travel;
  out.x = pos0.x + vel0.x * travel + (swingAccel / k) * (t - travel);
  return out;
}

export type PitchLength = 'FULL' | 'GOOD';

/** FULL (yorker or full toss length) shows amber; everything else cyan. */
export function pitchLengthAt(bounceZ: number): PitchLength {
  return bounceZ >= FULL_LENGTH_MIN_Z ? 'FULL' : 'GOOD';
}

/* ---------------------------------------------------------- pitch ring state */

export const RING_FADE_IN_START_S = 1.15;
export const RING_MAX_OPACITY = 0.85;
export const RING_MIN_SCALE = 0.35;

export interface PitchRingState {
  visible: boolean;
  opacity: number;
  /** 1 at release, shrinking to RING_MIN_SCALE as the ball reaches the pitch. */
  scale: number;
}

export function createPitchRingState(): PitchRingState {
  return { visible: false, opacity: 0, scale: 1 };
}

/**
 * The ring fades in from 1.15 s, is full at the release, and then shrinks
 * until the ball pitches (bounceT seconds after the release), when it hides.
 */
export function pitchRingStateAt(t: number, bounceT: number, out: PitchRingState): PitchRingState {
  const landT = RELEASE_TIME_S + bounceT;
  if (t < RING_FADE_IN_START_S || t >= landT) {
    out.visible = false;
    out.opacity = 0;
    out.scale = 1;
    return out;
  }
  out.visible = true;
  out.opacity = RING_MAX_OPACITY * clamp01((t - RING_FADE_IN_START_S) / (RELEASE_TIME_S - RING_FADE_IN_START_S));
  out.scale = t < RELEASE_TIME_S ? 1 : lerp(1, RING_MIN_SCALE, (t - RELEASE_TIME_S) / bounceT);
  return out;
}
