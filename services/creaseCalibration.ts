import { Landmark, Stance } from '../types';
import { BAT_BLADE_FRACTION } from './shotPhysics';

/**
 * Zero-slider crease calibration.
 *
 * The player holds a relaxed batting guard for HOLD_SECONDS. The calibrator
 * measures the grip arm (length) and the grip wrist (x) from the hip-anchored
 * metric landmarks the avatar already consumes, then derives the two numbers
 * the old sliders asked the player to guess:
 *
 *   size    — normalises (arm + blade) reach to TARGET_REACH, so a short or a
 *             tall player gets the same reach to the yorker block-hole.
 *   offsetX — slides the avatar so the guard grip lands on world x = 0
 *             (middle stump) at address.
 *   offsetY — arm-only (seated) swings keep the shoulders pinned, so the
 *             avatar is lowered just enough for arm + blade to reach the
 *             yorker block-hole. Zero for standing players, whose trunk lean
 *             already gets there.
 *
 * World mapping used by Avatar.tsx: the root group is rotated 180 degrees about
 * Y, so world x of a landmark is rootX - raw.x * size. A user's physical right
 * wrist has raw.x < 0 (unmirrored image), so it lands at +X, i.e. screen-right,
 * the same way the mirrored webcam preview shows it. The mapping is already
 * mirror-consistent; what was wrong was the stance side (see lateralBaseFor).
 *
 * Pure module: no THREE, no React.
 */

/** Seconds the guard must stay steady to lock the calibration. */
export const HOLD_SECONDS = 1.5;
/** Seconds the hold is paused after any pointer / key interaction on the menu. */
export const INTERACTION_PAUSE_SECONDS = 1.5;
/** Grip wrist may drift this far (landmark metres) inside one hold window. */
export const STABLE_RADIUS = 0.07;
/** Minimum stable seconds before a window can feed a manual PLAY BALL. */
export const MIN_RESULT_SECONDS = 0.3;

/** Half width of the guard corridor on the turf (world metres). */
export const GUARD_ZONE_HALF_X = 0.15;
/** World x the guard grip is calibrated onto (middle stump). */
export const GUARD_TARGET_X = 0;
/** Distance of the batter's body from the middle stump, per stance. */
export const STANCE_LATERAL_BASE_X = 0.28;

/** Reach (arm + blade, world metres) the auto size aims for. */
export const TARGET_REACH = 1.1;
export const SIZE_MIN = 0.65;
export const SIZE_MAX = 1.25;
/** Calibrated shift never leaves this band (the manual slider spans +-1.5). */
export const OFFSET_X_LIMIT = 0.6;
export const OFFSET_Y_LIMIT = 0.2;
/** Blade toe height (world metres) an arm-only swing should be able to reach. */
export const YORKER_TOE_Y = 0.12;
/** Effective downswing angle of an arm-only swing, sin(60 deg): the arm cannot
 *  hang vertical once the wrist cock and the forward reach are counted. */
const ARM_ONLY_DOWN_SIN = 0.866;

/** Landmark visibility gates for the framing pill. */
const SHOULDER_VIS_READY = 0.6;
const SHOULDER_VIS_LOST = 0.5;
const WRIST_VIS_READY = 0.5;

export type FramingStatus = 'ready' | 'raise-hands' | 'step-in';

export interface CreaseCalibration {
  size: number;
  offsetX: number;
  offsetY: number;
}

const GRIP_CHAIN: Record<Stance, { shoulder: number; elbow: number; wrist: number }> = {
  [Stance.RIGHT]: { shoulder: 12, elbow: 14, wrist: 16 },
  [Stance.LEFT]: { shoulder: 11, elbow: 13, wrist: 15 },
};

/**
 * A right-hander stands on the leg side of the middle stump (screen-left from
 * the keeper-end camera), a left-hander on the other side. The old constants
 * were the wrong way round, which put the right-hander's body AND bat to the
 * right of off stump and left the middle stump empty.
 */
export const lateralBaseFor = (stance: Stance): number =>
  stance === Stance.RIGHT ? -STANCE_LATERAL_BASE_X : STANCE_LATERAL_BASE_X;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const vis = (l: Landmark | undefined): number => (l && typeof l.visibility === 'number' ? l.visibility : 0);

/** Framing badge for the live preview, from landmark visibility only. */
export const framingStatus = (landmarks: Landmark[] | null | undefined, stance: Stance): FramingStatus => {
  if (!landmarks || landmarks.length < 33) return 'step-in';
  const shoulderVis = Math.min(vis(landmarks[11]), vis(landmarks[12]));
  if (shoulderVis < SHOULDER_VIS_LOST) return 'step-in';
  const wristVis = vis(landmarks[GRIP_CHAIN[stance].wrist]);
  return shoulderVis >= SHOULDER_VIS_READY && wristVis >= WRIST_VIS_READY ? 'ready' : 'raise-hands';
};

/** Auto size from the pose-invariant arm length (upper arm + forearm). */
export const sizeForArm = (armLength: number): number => {
  if (!Number.isFinite(armLength) || armLength <= 0) return SIZE_MAX;
  return clamp(TARGET_REACH / (armLength + BAT_BLADE_FRACTION), SIZE_MIN, SIZE_MAX);
};

/** Shift that puts the guard grip (raw landmark x) on GUARD_TARGET_X. */
export const offsetXForGuard = (gripRawX: number, size: number, stance: Stance): number =>
  clamp(GUARD_TARGET_X + gripRawX * size - lateralBaseFor(stance), -OFFSET_X_LIMIT, OFFSET_X_LIMIT);

/**
 * Downward shift for arm-only swings. Raw y is hip-anchored and down-positive,
 * so the shoulder stands at world y = size * (1 - shoulderRawY).
 */
export const offsetYForReach = (armLength: number, shoulderRawY: number, size: number): number => {
  const toeY = size * (1 - shoulderRawY) - (armLength + BAT_BLADE_FRACTION) * size * ARM_ONLY_DOWN_SIN;
  return clamp(YORKER_TOE_Y - toeY, -OFFSET_Y_LIMIT, 0);
};

export const calibrationFor = (
  armLength: number,
  gripRawX: number,
  shoulderRawY: number,
  stance: Stance,
  armOnly: boolean,
): CreaseCalibration => {
  const size = sizeForArm(armLength);
  return {
    size,
    offsetX: offsetXForGuard(gripRawX, size, stance),
    offsetY: armOnly ? offsetYForReach(armLength, shoulderRawY, size) : 0,
  };
};

/** True when the blade midpoint sits inside the guard corridor (x only). */
export const bladeInGuard = (gripX: number, toeX: number): boolean =>
  Math.abs((gripX + toeX) * 0.5 - GUARD_TARGET_X) <= GUARD_ZONE_HALF_X;

interface HoldWindow {
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  seconds: number;
  frames: number;
  armSum: number;
  gripXSum: number;
  shoulderYSum: number;
}

const emptyWindow = (): HoldWindow => ({ anchorX: 0, anchorY: 0, anchorZ: 0, seconds: 0, frames: 0, armSum: 0, gripXSum: 0, shoulderYSum: 0 });

const seg = (a: Landmark, b: Landmark): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * Per-pose-frame guard-hold detector. Feed it the avatar-space ('world')
 * landmarks and the pose-stream dt; read progress (0..1) and framing.
 */
export class CreaseCalibrator {
  progress = 0;
  framing: FramingStatus = 'step-in';

  private cooldown = 0;
  private win: HoldWindow = emptyWindow();
  private lastStable: { armLength: number; gripX: number; shoulderY: number } | null = null;

  /** Menu pointer / key activity: restart the hold and pause it briefly. */
  notifyInteraction(): void {
    this.cooldown = INTERACTION_PAUSE_SECONDS;
    this.closeWindow();
    this.progress = 0;
  }

  /** Forget everything (new session). */
  reset(): void {
    this.cooldown = 0;
    this.win = emptyWindow();
    this.lastStable = null;
    this.progress = 0;
  }

  get locked(): boolean {
    return this.progress >= 1;
  }

  update(landmarks: Landmark[] | null | undefined, stance: Stance, dtSeconds: number): void {
    this.framing = framingStatus(landmarks, stance);

    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dtSeconds);
      return;
    }
    if (this.framing !== 'ready' || !landmarks) {
      this.closeWindow();
      this.progress = 0;
      return;
    }

    const chain = GRIP_CHAIN[stance];
    const shoulder = landmarks[chain.shoulder];
    const elbow = landmarks[chain.elbow];
    const wrist = landmarks[chain.wrist];
    const w = this.win;

    const moved = Math.hypot(wrist.x - w.anchorX, wrist.y - w.anchorY, wrist.z - w.anchorZ) > STABLE_RADIUS;
    if (w.frames === 0 || moved) {
      this.closeWindow();
      const fresh = this.win;
      fresh.anchorX = wrist.x;
      fresh.anchorY = wrist.y;
      fresh.anchorZ = wrist.z;
    }

    const cur = this.win;
    cur.frames += 1;
    cur.seconds += dtSeconds;
    cur.armSum += seg(shoulder, elbow) + seg(elbow, wrist);
    cur.gripXSum += wrist.x;
    cur.shoulderYSum += shoulder.y;
    this.progress = Math.min(1, cur.seconds / HOLD_SECONDS);
  }

  /** Calibration from the current stable window, else the last one, else null. */
  result(stance: Stance, armOnly: boolean): CreaseCalibration | null {
    const w = this.win;
    if (w.frames > 0 && w.seconds >= MIN_RESULT_SECONDS) {
      return calibrationFor(w.armSum / w.frames, w.gripXSum / w.frames, w.shoulderYSum / w.frames, stance, armOnly);
    }
    const s = this.lastStable;
    return s ? calibrationFor(s.armLength, s.gripX, s.shoulderY, stance, armOnly) : null;
  }

  private closeWindow(): void {
    const w = this.win;
    if (w.frames > 0 && w.seconds >= MIN_RESULT_SECONDS) {
      this.lastStable = { armLength: w.armSum / w.frames, gripX: w.gripXSum / w.frames, shoulderY: w.shoulderYSum / w.frames };
    }
    this.win = emptyWindow();
  }
}
