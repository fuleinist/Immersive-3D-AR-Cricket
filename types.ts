import type { ReplayDiagnostics } from './services/replayRecorder';

// MediaPipe Global Types (loaded via script tags)
export interface Window {
  Pose: any;
  Camera: any;
}

export interface Landmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PoseResults {
  poseLandmarks: Landmark[];
  poseWorldLandmarks: Landmark[];
}

/**
 * Coordinate space of a landmark frame handed to the renderer.
 * 'world' = hip-anchored meters (MediaPipe poseWorldLandmarks convention —
 * also what the seated adaptation emits); 'image' = normalized frame
 * coordinates (legacy fallback only, when world landmarks are unavailable).
 */
export type LandmarkSpace = 'world' | 'image';

/** One frame of pose landmarks plus the space the renderer must map them from. */
export interface PoseLandmarkFrame {
  landmarks: Landmark[];
  space: LandmarkSpace;
  /**
   * performance.now() of the pose callback that produced this frame. The
   * render loop runs faster than the ~30 Hz pose stream, so consumers use
   * this to detect genuinely new data (e.g. per-pose-frame velocity
   * estimates) instead of re-reading identical landmarks every render.
   */
  timeMs?: number;
}

export enum GameState {
  MENU = 'MENU',
  BATTING = 'BATTING',
  BOWLING = 'BOWLING',
  FINISHED = 'FINISHED'
}

export enum GameMode {
  EASY = 'EASY',
  PRO = 'PRO'
}

export enum ShotResult {
  MISS = 'MISS',
  DEFENSE = 'DEFENSE',
  FOUR = 'FOUR',
  SIX = 'SIX',
  OUT = 'OUT'
}

export enum Stance {
  RIGHT = 'RIGHT',
  LEFT = 'LEFT'
}

export interface GameStats {
  score: number;
  ballsFaced: number;
  lastShotSpeed: number; // km/h
  lastShotDistance: number; // meters
  commentary: string;
}

/**
 * A scripted "famous delivery". All physics params map directly onto the
 * vectors the bowling logic feeds to the cannon body:
 *  - pace  -> forward velocity (z, toward the batsman)
 *  - line  -> release velocity across the pitch (x; + = leg side, - = off side for a RHB)
 *  - dip   -> release velocity along y (negative = downward). Tuned against the
 *            flight model in services/shotPhysics.ts so each delivery bounces
 *            once and arrives at the bat and the stumps inside the heights the
 *            harness asserts.
 *  - releaseX -> lateral release point (x, world meters)
 *  - swing -> constant lateral drift applied while the ball is in flight (x accel, m/s^2)
 *  - spin  -> angular velocity [x, y, z]; z-axis spin is what rips sideways off the pitch
 */
export interface DeliveryScript {
  id: string;
  name: string;
  bowler: string;
  year: number;
  styleTag: string;
  description: string;
  /** Scripted historical explainer: the real story plus the technique/physics. */
  educational: string;
  speedKmh: number; // headline pace, for display
  /** Lateral release point, world meters. The ball is released from
   *  [releaseX, 2.05, -18.5]. */
  releaseX: number;
  pace: number;
  line: number;
  dip: number;
  swing: number;
  spin: [number, number, number];
}

/** Recorded outcome of one bowled delivery, for the innings result card. */
export interface BallRecord {
  delivery: DeliveryScript;
  result: ShotResult;
  runs: number;
  speed: number; // shot speed km/h (0 when beaten/bowled)
  distance: number; // meters
  /** Pitch-axis position of bat contact; lower = met further in front. Absent when beaten/bowled. */
  contactZ?: number;
  /** Fielding position that took the catch. Absent when the ball was not caught. */
  caughtBy?: string;
  /** World-metres x/z where the ball was fielded or caught. Absent when the ball was not fielded. */
  landingXZ?: [number, number];
  /** Swing numbers measured by the replay recorder (timing, line, sweet spot). */
  replay?: ReplayDiagnostics;
}

/** User-selectable commentary overlay mode. */
export enum CommentaryMode {
  EDUCATIONAL = 'EDUCATIONAL',
  COACHING = 'COACHING',
  OFF = 'OFF',
}

/**
 * How the pose pipeline should treat the player's body.
 * AUTO resolves to STANDING or SITTING from landmark visibility at game start.
 */
export enum TrackingMode {
  STANDING = 'STANDING',
  SITTING = 'SITTING',
  AUTO = 'AUTO',
}

/** A concretely resolved tracking mode (never AUTO). */
export type ResolvedTrackingMode = TrackingMode.STANDING | TrackingMode.SITTING;

/** Optional AI-enriched coaching note, keyed to the delivery it belongs to. */
export interface AiCoachingNote {
  deliveryId: string;
  text: string;
}