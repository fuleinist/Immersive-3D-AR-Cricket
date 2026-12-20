/**
 * Adaptive quality tiers for issue #38 (Phase 5 slice).
 *
 * Pure: no React, no three, no DOM and no clock. components/Scene.tsx samples
 * real frame times and pushes them in, so the exact same code drives the live
 * scene and the headless harness in scripts/verify-quality-tier.mjs.
 *
 * Three behaviours live here:
 *  - summarizeFrameTimes turns a window of raw frame times into median and
 *    p95, dropping non-finite or negative samples and refusing to answer at
 *    all below MIN_TIER_SAMPLES, so a stall never gets classified on a
 *    handful of readings.
 *  - classifyTier maps a p95 to 'high' / 'medium' / 'low' on fixed bounds.
 *  - AdaptiveQuality runs the hysteresis: a window verdict only changes the
 *    tier after TIER_CONFIRM_ROUNDS consecutive agreeing windows, so one
 *    hiccup cannot flap the crowd, the shadow map and the dpr cap.
 *  - resolveQualitySettings merges the adaptive tier with the explicit URL
 *    flags (?quality=, ?avatar=gltf, ?crowd=on|off): explicit flags always
 *    win, the tier only decides the defaults.
 */

export type QualityTier = 'high' | 'medium' | 'low';

/** Frames sampled per verdict window. */
export const TIER_WINDOW_FRAMES = 60;

/** Consecutive agreeing window verdicts required before the tier switches. */
export const TIER_CONFIRM_ROUNDS = 3;

/** A window with fewer valid samples than this produces no verdict at all. */
export const MIN_TIER_SAMPLES = 30;

/** p95 at or below this (ms) classifies as 'high'. */
export const HIGH_P95_MS = 18;

/** p95 at or below this (ms) classifies as 'medium'; above it is 'low'. */
export const MEDIUM_P95_MS = 28;

export interface FrameStats {
  /** Number of valid samples the stats were computed from. */
  n: number;
  /** Middle value (mean of the two middles for an even count). */
  median: number;
  /** Nearest-rank 95th percentile of the sorted valid samples. */
  p95: number;
}

/**
 * Summarise raw frame times. Invalid samples (NaN, +/-Infinity, negatives,
 * non-numbers) are dropped; the input array is never mutated. Returns null
 * when fewer than MIN_TIER_SAMPLES valid samples remain.
 */
export function summarizeFrameTimes(samplesMs: readonly number[]): FrameStats | null {
  const valid: number[] = [];
  for (const sample of samplesMs) {
    if (typeof sample === 'number' && Number.isFinite(sample) && sample >= 0) {
      valid.push(sample);
    }
  }
  if (valid.length < MIN_TIER_SAMPLES) return null;

  const sorted = [...valid].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1
    ? sorted[(n - 1) / 2]
    : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95 = sorted[Math.min(n - 1, Math.ceil(0.95 * n) - 1)];
  return { n, median, p95 };
}

/**
 * Map a summary to a tier: p95 <= HIGH_P95_MS is 'high', p95 <= MEDIUM_P95_MS
 * is 'medium', anything else (including a NaN p95) is 'low'.
 */
export function classifyTier(stats: FrameStats): QualityTier {
  if (stats.p95 <= HIGH_P95_MS) return 'high';
  if (stats.p95 <= MEDIUM_P95_MS) return 'medium';
  return 'low';
}

/**
 * Windowed tier classifier with confirmation hysteresis. Valid frame times go
 * in through push; every TIER_WINDOW_FRAMES-th sample produces a verdict, and
 * the tier only switches after TIER_CONFIRM_ROUNDS consecutive windows agree
 * on the same non-current verdict.
 */
export class AdaptiveQuality {
  private current: QualityTier;
  private windowSize: number;
  private confirmRounds: number;
  private samples: number[] = [];
  private candidate: QualityTier | null = null;
  private candidateRounds = 0;

  constructor(
    initial: QualityTier = 'high',
    windowFrames: number = TIER_WINDOW_FRAMES,
    confirmRounds: number = TIER_CONFIRM_ROUNDS,
  ) {
    this.current = initial;
    this.windowSize = windowFrames;
    this.confirmRounds = confirmRounds;
  }

  /** The tier currently in effect. */
  get tier(): QualityTier {
    return this.current;
  }

  /**
   * Consume one frame time. Non-finite or negative samples are ignored and do
   * not fill the window. Returns the current tier after this sample.
   */
  push(frameMs: number): QualityTier {
    if (!(typeof frameMs === 'number' && Number.isFinite(frameMs) && frameMs >= 0)) {
      return this.current;
    }
    this.samples.push(frameMs);
    if (this.samples.length < this.windowSize) return this.current;

    const stats = summarizeFrameTimes(this.samples);
    this.samples = [];
    if (!stats) return this.current;

    const verdict = classifyTier(stats);
    if (verdict === this.current) {
      // The current tier is holding: drop any stale candidate.
      this.candidate = null;
      this.candidateRounds = 0;
    } else if (verdict === this.candidate) {
      this.candidateRounds++;
    } else {
      this.candidate = verdict;
      this.candidateRounds = 1;
    }
    if (this.candidate !== null && this.candidateRounds >= this.confirmRounds) {
      this.current = this.candidate;
      this.candidate = null;
      this.candidateRounds = 0;
    }
    return this.current;
  }

  /** Clear the window and the pending candidate, and set the tier. */
  reset(tier: QualityTier = 'high'): void {
    this.samples = [];
    this.candidate = null;
    this.candidateRounds = 0;
    this.current = tier;
  }
}

export interface QualitySettings {
  tier: QualityTier;
  avatarGltf: boolean;
  crowd: boolean;
  shadowMapSize: number;
  dprCap: number;
}

/** Shadow map resolution per tier (square maps). */
const SHADOW_MAP_SIZE: Record<QualityTier, number> = { high: 2048, medium: 1024, low: 512 };

/** Device-pixel-ratio cap per tier. */
const DPR_CAP: Record<QualityTier, number> = { high: 1.5, medium: 1.25, low: 1 };

/**
 * Resolve the effective settings for a URL search string and the adaptive
 * tier. Explicit flags override the adaptive defaults:
 *  - `quality=high|medium|low` pins the tier; any other value falls back to
 *    the adaptive tier.
 *  - `avatar=gltf` forces the skinned body on; any other explicit `avatar`
 *    value forces it off; absent means the tier default ('high' only).
 *  - `crowd=on` forces the crowd on; any other explicit `crowd` value forces
 *    it off; absent means the tier default ('high' only).
 */
export function resolveQualitySettings(search: string, adaptiveTier: QualityTier): QualitySettings {
  const params = new URLSearchParams(search || '');

  const qualityParam = params.get('quality');
  const tier: QualityTier =
    qualityParam === 'high' || qualityParam === 'medium' || qualityParam === 'low'
      ? qualityParam
      : adaptiveTier;

  const avatarParam = params.get('avatar');
  const avatarGltf = avatarParam === 'gltf' ? true : avatarParam !== null ? false : tier === 'high';

  const crowdParam = params.get('crowd');
  const crowd = crowdParam === 'on' ? true : crowdParam !== null ? false : tier === 'high';

  return {
    tier,
    avatarGltf,
    crowd,
    shadowMapSize: SHADOW_MAP_SIZE[tier],
    dprCap: DPR_CAP[tier],
  };
}