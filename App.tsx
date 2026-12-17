import React, { useState, useRef, useCallback, useEffect } from 'react';
import { WebcamPose } from './components/WebcamPose';
import { Scene } from './components/Scene';
import { InspectionControls, InspectionView, type Inspection } from './components/Inspection';
import { retainLength, type LengthRecord } from './services/inspection';
import { ResultCard } from './components/ResultCard';
import { CommentaryOverlay } from './components/CommentaryOverlay';
import { CalibrationOverlay } from './components/CalibrationOverlay';
import { Scorebug } from './components/Scorebug';
import { GitHubLink } from './components/GitHubLink';
import { GameState, GameMode, Landmark, PoseLandmarkFrame, PoseResults, ShotResult, GameStats, Stance, BallRecord, AiCoachingNote, TrackingMode, ResolvedTrackingMode, CommentaryMode } from './types';
import { FAMOUS_DELIVERIES } from './data/famousDeliveries';
import { getCoachingTips, swingNumbers } from './data/coaching';
import { replayTiming, type ReplaySnapshot } from './services/replayRecorder';
import { generateCommentary, generateCoachingInsight } from './services/geminiService';
import { runsForResult, type ShotOutcomeDetail } from './services/shotOutcome';
import { startAmbient, stopAmbient } from './services/ambientAudio';
import { sampleFrame, detectTrackingMode, adaptSeatedLandmarks, MODE_WINDOW_FRAMES, FrameSample } from './services/trackingMode';
import { LateralRootTracker } from './services/lateralTracking';
import { CreaseCalibrator, type CreaseCalibration } from './services/creaseCalibration';
import {
  LandmarkSmoother,
  IMAGE_SPACE_SMOOTHING,
  IMAGE_SPACE_ARM_SMOOTHING,
  WORLD_SPACE_SMOOTHING,
  WORLD_SPACE_ARM_SMOOTHING,
  BAT_FRAME_LANDMARKS,
  buildLandmarkOverrides,
} from './services/poseSmoothing';

// Per-landmark filter profiles: the bat-driving frame (shoulders, elbows,
// wrists AND the hips the solver's body-up mixes in) gets the stronger
// variant so anchor and orientation reference stay in lockstep; everything
// else uses the base profile. Built once — LandmarkSmoother reads the
// table at construction.
const IMAGE_OVERRIDES = buildLandmarkOverrides(33, BAT_FRAME_LANDMARKS, IMAGE_SPACE_ARM_SMOOTHING, IMAGE_SPACE_SMOOTHING);
const WORLD_OVERRIDES = buildLandmarkOverrides(33, BAT_FRAME_LANDMARKS, WORLD_SPACE_ARM_SMOOTHING, WORLD_SPACE_SMOOTHING);

// Preallocated landmark buffer for the seated adaptation (sit mode ran a
// 33-object allocation every pose frame; the avatar only reads the buffer,
// so in-place reuse is safe).
const makeLandmarkScratch = (): Landmark[] =>
  Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 }));

// Scripted local commentary — the default experience (Gemini is optional)
const LOCAL_COMMENTARY: Record<ShotResult, string[]> = {
  [ShotResult.SIX]: [
    "MASSIVE! That's sailed all the way!",
    "Into the second tier! What a strike!",
    "Clean as a whistle — SIX RUNS!",
  ],
  [ShotResult.FOUR]: [
    "Crunched away for FOUR! Beautiful timing.",
    "Finds the gap and races to the rope!",
    "Pure class — four more.",
  ],
  [ShotResult.DEFENSE]: [
    "Solid defence, right behind the line.",
    "Dead bat. No run, no alarm.",
    "Watchful. Very watchful.",
  ],
  [ShotResult.MISS]: [
    "Beaten! No contact at all.",
    "Swing and a miss — the crowd gasps.",
  ],
  [ShotResult.OUT]: [
    "BOWLED HIM! The stumps are everywhere!",
    "TIMBER! That's a famous dismissal!",
    "Gone! The ball does all the talking!",
  ],
};

const App: React.FC = () => {
  const [gameState, setGameState] = useState<GameState>(GameState.MENU);
  const [stance, setStance] = useState<Stance>(Stance.RIGHT);
  const [gameMode, setGameMode] = useState<GameMode>(GameMode.EASY);
  const [deliveryIndex, setDeliveryIndex] = useState(0);
  const [history, setHistory] = useState<BallRecord[]>([]);
  const [aiCoaching, setAiCoaching] = useState<AiCoachingNote | null>(null);

  // Commentary mode is lifted here so the Hawk-Eye replay can follow it: the
  // replay shows in LEARN and COACH, and stays off when commentary is OFF.
  const [commentaryMode, setCommentaryMode] = useState<CommentaryMode>(CommentaryMode.EDUCATIONAL);
  // The replay on screen right now (null between replays), and the timers that
  // show it, hide it and bring the next ball. Skip clears them and moves on.
  const [replay, setReplay] = useState<ReplaySnapshot | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  // A round only has five balls. Keep the last six across rounds in this session.
  const [lengths, setLengths] = useState<LengthRecord[]>([]);
  const replayTimersRef = useRef<number[]>([]);
  const advanceRef = useRef<{ id: number; run: () => void } | null>(null);

  // Sit Mode: user preference (AUTO detects seated vs standing) and the
  // concretely resolved mode that the pose pipeline is currently applying.
  const [trackingMode, setTrackingMode] = useState<TrackingMode>(TrackingMode.AUTO);
  const [activeMode, setActiveMode] = useState<ResolvedTrackingMode>(TrackingMode.STANDING);

  // Calibration State
  const [avatarSize, setAvatarSize] = useState<number>(0.8);
  const [avatarOffsetX, setAvatarOffsetX] = useState<number>(0);
  const [avatarOffsetY, setAvatarOffsetY] = useState<number>(0);
  // Guard-hold calibrator (services/creaseCalibration.ts). It fills in the
  // three values above from the player's batting guard; touching a manual
  // slider takes over and the calibrator stops writing them.
  const [calibrator] = useState(() => new CreaseCalibrator());
  const manualTunedRef = useRef(false);

  const [stats, setStats] = useState<GameStats>({
    score: 0,
    ballsFaced: 0,
    lastShotSpeed: 0,
    lastShotDistance: 0,
    commentary: "Face 5 of the most famous deliveries in cricket history!",
  });

  const [resetTrigger, setResetTrigger] = useState(0);

  const poseLandmarksRef = useRef<PoseLandmarkFrame | null>(null);

  // Reusable frame payloads — the renderer's ref is swapped per pose frame,
  // so the wrapper objects are preallocated to avoid per-frame churn.
  const framesRef = useRef<{ world: PoseLandmarkFrame; image: PoseLandmarkFrame }>({
    world: { landmarks: [], space: 'world' },
    image: { landmarks: [], space: 'image' },
  });

  // One Euro smoothers, one per landmark space. Both streams are filtered
  // unconditionally so switching tracking modes never hits stale filter
  // state. Lazily created on the first pose frame (~zero steady-state cost:
  // 33x3 channels preallocated once, filtering mutates landmarks in place).
  const smoothersRef = useRef<{ image: LandmarkSmoother; world: LandmarkSmoother } | null>(null);

  // Lateral root tracking: maps the player's mid-shoulder x (relative to a
  // calibrated center) to a small world-space X offset for the avatar root.
  // A plain-number ref the Avatar reads per render frame — no re-renders.
  const lateralTrackerRef = useRef<LateralRootTracker | null>(null);
  const lateralOffsetRef = useRef(0);
  const lastPoseClockRef = useRef(-1);

  // Ref mirrors so handlePoseUpdate can stay identity-stable — WebcamPose
  // re-initializes the camera whenever the callback identity changes.
  const modeSamplesRef = useRef<FrameSample[]>([]);
  const seatedScratchRef = useRef<Landmark[] | null>(null);
  const activeModeRef = useRef<ResolvedTrackingMode>(TrackingMode.STANDING);
  const trackingModeRef = useRef<TrackingMode>(trackingMode);
  const gameStateRef = useRef<GameState>(gameState);
  const stanceRef = useRef<Stance>(stance);

  useEffect(() => { trackingModeRef.current = trackingMode; }, [trackingMode]);
  useEffect(() => { stanceRef.current = stance; }, [stance]);
  useEffect(() => { gameStateRef.current = gameState; }, [gameState]);

  // Ambient crowd noise loops only while an innings is live; it starts from
  // the PLAY BALL gesture (startGame) and stops on innings end / unmount.
  useEffect(() => {
    if (gameState !== GameState.BATTING) stopAmbient();
  }, [gameState]);
  useEffect(() => () => stopAmbient(), []);

  // Lateral recalibration: stance selection and every resolved mode change
  // re-center wherever the player currently is (startGame does the same for
  // a new session). No-ops until the first pose frame creates the tracker.
  useEffect(() => { lateralTrackerRef.current?.calibrate(); }, [stance]);
  // The measured grip wrist belongs to the other hand after a stance switch.
  useEffect(() => { calibrator.reset(); }, [stance, calibrator]);
  useEffect(() => {
    lateralTrackerRef.current?.setMode(activeMode);
    lateralTrackerRef.current?.calibrate();
  }, [activeMode]);

  const handlePoseUpdate = useCallback((results: PoseResults) => {
    if (!smoothersRef.current) {
      smoothersRef.current = {
        image: new LandmarkSmoother(IMAGE_SPACE_SMOOTHING, 33, IMAGE_OVERRIDES),
        world: new LandmarkSmoother(WORLD_SPACE_SMOOTHING, 33, WORLD_OVERRIDES),
      };
    }
    const smoothers = smoothersRef.current;

    // Single ingestion point: de-jitter the RAW landmarks (1€ filter, in
    // place) BEFORE anything consumes them — tracking-mode sampling, seated
    // adaptation, avatar bones, bat orientation, shot detection. Smoothing
    // must happen before adaptSeatedLandmarks: the adaptation anchors a
    // synthetic lower body to the live shoulders, and filtering after the
    // fact would fight that anchoring.
    smoothers.image.filter(results.poseLandmarks);
    smoothers.world.filter(results.poseWorldLandmarks);

    // Pose-stream clock: everything per-pose-frame (lateral tracking now,
    // swing velocity in the renderer via frame.timeMs) derives dt from this.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let dtPose = lastPoseClockRef.current < 0 ? 1 / 30 : (now - lastPoseClockRef.current) / 1000;
    lastPoseClockRef.current = now;
    if (dtPose < 1 / 240) dtPose = 1 / 240;
    else if (dtPose > 0.5) dtPose = 0.5;

    // Lateral root offset from the SMOOTHED image landmarks (the only
    // stream that carries body translation in both tracking modes — world
    // landmarks are hip-anchored). Degenerate frames hold the last offset.
    if (!lateralTrackerRef.current) {
      lateralTrackerRef.current = new LateralRootTracker();
      lateralTrackerRef.current.setMode(activeModeRef.current);
    }
    const lms = results.poseLandmarks;
    if (lms && lms.length >= 13) {
      const midShoulderX = (lms[11].x + lms[12].x) * 0.5;
      const shoulderVis = Math.min(lms[11].visibility ?? 0, lms[12].visibility ?? 0);
      lateralOffsetRef.current = lateralTrackerRef.current.update(midShoulderX, shoulderVis, dtPose);
    }

    // Rolling calibration window for seated/standing detection. When the
    // window is full the oldest sample object is recycled for the new
    // sample (shifted out, then pushed back at the tail) — no per-frame
    // sample allocation; a null sample leaves the window untouched.
    const samples = modeSamplesRef.current;
    const atCapacity = samples.length >= MODE_WINDOW_FRAMES;
    const sample = sampleFrame(results.poseLandmarks, atCapacity ? samples[0] : undefined);
    if (sample) {
      if (atCapacity) samples.shift();
      samples.push(sample);
    }

    // Resolve continuously outside of play so the menu avatar + calibration
    // sliders already reflect the mode that will be used; frozen mid-innings
    // so a wild swing can't flip the pipeline between deliveries.
    if (gameStateRef.current !== GameState.BATTING) {
      const resolved: ResolvedTrackingMode = trackingModeRef.current === TrackingMode.AUTO
        ? detectTrackingMode(modeSamplesRef.current).mode
        : trackingModeRef.current;
      if (resolved !== activeModeRef.current) {
        activeModeRef.current = resolved;
        setActiveMode(resolved);
      }
    }

    if (activeModeRef.current === TrackingMode.SITTING) {
      // Normalized image landmarks: their x/y don't depend on hip estimation,
      // unlike hip-anchored world landmarks which jitter when the player is
      // seated and the lower body is occluded. The adaptation re-anchors the
      // pose to synthetic hips, scales it to anatomical meters and swaps in
      // a synthetic standing lower body — emitting the same hip-anchored
      // metric space the renderer consumes in standing mode, so the avatar
      // keeps the same ground plane and framing either way. Writes into the
      // preallocated scratch buffer (a degenerate frame returns the input
      // instead, exactly as before).
      if (!seatedScratchRef.current) seatedScratchRef.current = makeLandmarkScratch();
      const frame = framesRef.current.world;
      frame.landmarks = adaptSeatedLandmarks(
        results.poseLandmarks ?? results.poseWorldLandmarks,
        seatedScratchRef.current,
      );
      poseLandmarksRef.current = frame;
    } else if (results.poseWorldLandmarks) {
      const frame = framesRef.current.world;
      frame.landmarks = results.poseWorldLandmarks;
      poseLandmarksRef.current = frame;
    } else {
      const frame = framesRef.current.image;
      frame.landmarks = results.poseLandmarks;
      poseLandmarksRef.current = frame;
    }
    // Stamp the pose clock on the emitted frame so the renderer can tell
    // genuinely new pose data from re-reads of the same landmarks.
    if (poseLandmarksRef.current) poseLandmarksRef.current.timeMs = now;

    // Menu only: watch the batting guard (avatar-space landmarks, so seated
    // players are measured after the same adaptation the avatar sees).
    if (gameStateRef.current === GameState.MENU) {
      const emitted = poseLandmarksRef.current;
      calibrator.update(emitted && emitted.space === 'world' ? emitted.landmarks : null, stanceRef.current, dtPose);
    }
  }, [calibrator]);

  const applyCalibration = useCallback((r: CreaseCalibration) => {
    if (manualTunedRef.current) return;
    // Rounded so a steady guard settles instead of re-rendering on float noise.
    setAvatarSize(Math.round(r.size * 100) / 100);
    setAvatarOffsetX(Math.round(r.offsetX * 100) / 100);
    setAvatarOffsetY(Math.round(r.offsetY * 100) / 100);
  }, []);

  const tuneManually = (set: (v: number) => void) => (v: number) => {
    manualTunedRef.current = true;
    set(v);
  };

  const clearReplayTimers = useCallback(() => {
    replayTimersRef.current.forEach(id => window.clearTimeout(id));
    replayTimersRef.current = [];
    if (advanceRef.current) window.clearTimeout(advanceRef.current.id);
    advanceRef.current = null;
    setInspection(null);
    setReplay(null);
  }, []);
  useEffect(() => clearReplayTimers, [clearReplayTimers]);

  const startGame = useCallback(() => {
    clearReplayTimers();
    // Final resolve from the latest calibration window, then frozen for the
    // innings (gameState -> BATTING stops the continuous re-resolve above).
    const resolved: ResolvedTrackingMode = trackingModeRef.current === TrackingMode.AUTO
      ? detectTrackingMode(modeSamplesRef.current).mode
      : trackingModeRef.current;
    activeModeRef.current = resolved;
    setActiveMode(resolved);

    // New session: re-center the lateral tracker on wherever the player is
    // standing/sitting now, with the range of the resolved mode.
    if (lateralTrackerRef.current) {
      lateralTrackerRef.current.setMode(resolved);
      lateralTrackerRef.current.calibrate();
    }

    // User gesture: start the looping crowd ambience (autoplay-safe).
    startAmbient();

    setGameState(GameState.BATTING);
    setDeliveryIndex(0);
    setHistory([]);
    setAiCoaching(null);
    setStats({
        score: 0,
        ballsFaced: 0,
        lastShotSpeed: 0,
        lastShotDistance: 0,
        commentary: `${FAMOUS_DELIVERIES[0].bowler} is running in… "${FAMOUS_DELIVERIES[0].name}".`,
    });
    setResetTrigger(prev => prev + 1);
  }, [clearReplayTimers]);

  const handleBallOutcome = async (result: ShotResult, speed: number, distance: number, contactZ?: number, detail?: ShotOutcomeDetail, capture?: ReplaySnapshot) => {
    const delivery = FAMOUS_DELIVERIES[deliveryIndex];
    const legSign = stance === Stance.LEFT ? -1 : 1;
    const swing = swingNumbers(capture?.diagnostics, legSign);
    // One rule decides the score: the fielding sim detail when the shot carried
    // one, and the old 6/4/0 table for the beaten and bowled paths.
    const runs = runsForResult(result, detail);
    const caughtBy = detail?.caughtByLabel ?? null;
    const isLastDelivery = deliveryIndex >= FAMOUS_DELIVERIES.length - 1;
    if (capture) setLengths(prev => retainLength(prev, result, capture.bounce));

    setHistory(prev => [...prev, { delivery, result, runs, speed, distance, contactZ, caughtBy: caughtBy ?? undefined, landingXZ: detail?.landingXZ, replay: capture?.diagnostics }]);

    const scripted = LOCAL_COMMENTARY[result][deliveryIndex % LOCAL_COMMENTARY[result].length];
    setStats(prev => ({
        ...prev,
        score: prev.score + runs,
        ballsFaced: prev.ballsFaced + 1,
        lastShotSpeed: speed,
        lastShotDistance: distance,
        commentary: caughtBy
          ? `${caughtBy} takes it! Caught!`
          : result === ShotResult.OUT
          ? `${delivery.bowler} strikes — ${scripted}`
          : scripted
    }));

    // Optional AI commentary upgrade (no-op unless a Gemini key is configured)
    generateCommentary(result, speed, distance, delivery.name)
      .then(aiComment => {
        if (aiComment) setStats(prev => ({ ...prev, commentary: aiComment }));
      })
      .catch(() => { /* AI commentary is best-effort only */ });

    // Optional AI enrichment of the scripted coaching tips (same no-key no-op)
    generateCoachingInsight(delivery.name, result, getCoachingTips({ delivery, result, speed, distance, contactZ, ...swing }))
      .then(note => {
        if (note) setAiCoaching({ deliveryId: delivery.id, text: note });
      })
      .catch(() => { /* AI coaching is best-effort only */ });

    // The Hawk-Eye replay fills the post-ball window. A boundary plays the
    // follow-cam first, so its replay starts later and the next ball waits.
    const boundary = result === ShotResult.FOUR || result === ShotResult.SIX;
    const timing = replayTiming(boundary, commentaryMode !== CommentaryMode.OFF && !!capture, isLastDelivery);
    if (capture && timing.durationMs > 0) {
      replayTimersRef.current.push(
        window.setTimeout(() => setReplay(capture), timing.startDelayMs),
        window.setTimeout(() => setReplay(null), timing.startDelayMs + timing.durationMs),
      );
    }

    const run = isLastDelivery
      ? () => setGameState(GameState.FINISHED)
      : () => {
          setDeliveryIndex(prev => prev + 1);
          setResetTrigger(prev => prev + 1);
        };
    const id = window.setTimeout(() => { advanceRef.current = null; run(); }, timing.nextBallDelayMs);
    advanceRef.current = { id, run };
  };

  const inspect = (mode: Inspection['mode']) => {
    const pending = advanceRef.current;
    if (!pending || !replay) return;
    if (mode === 'contact') {
      const frames = replay.inspectFrames?.() ?? [];
      const index = frames.findIndex(frame => frame.ms === 0);
      if (index < 0) return;
      setInspection({ mode, frames, index });
    } else {
      setInspection({ mode, selected: null });
    }
    // Preserve the pending transition (including the last-ball result card).
    replayTimersRef.current.forEach(id => window.clearTimeout(id));
    replayTimersRef.current = [];
    window.clearTimeout(pending.id);
  };

  // Skip the replay: hide it and go straight to the next ball.
  const skipReplay = useCallback(() => {
    const pending = advanceRef.current;
    clearReplayTimers();
    pending?.run();
  }, [clearReplayTimers]);

  useEffect(() => {
    if (!replay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        skipReplay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [replay, skipReplay]);

  const currentDelivery = FAMOUS_DELIVERIES[deliveryIndex] ?? FAMOUS_DELIVERIES[0];

  return (
    <div className="relative w-full h-screen bg-gray-950 overflow-hidden text-white font-sans">
      <GitHubLink />
      <WebcamPose onPoseUpdate={handlePoseUpdate} />

      <div className="absolute top-0 left-0 w-full h-full z-10">
        <Scene
            poseLandmarks={poseLandmarksRef}
            gameState={gameState}
            stance={stance}
            gameMode={gameMode}
            delivery={currentDelivery}
            onBallOutcome={handleBallOutcome}
            resetTrigger={resetTrigger}
            betweenBalls={gameState !== GameState.BATTING || history.length > deliveryIndex}
            avatarSize={avatarSize}
            avatarOffset={{ x: avatarOffsetX, y: avatarOffsetY }}
            lateralOffset={lateralOffsetRef}
            trackingMode={activeMode}
            replay={inspection ? null : replay}
            inspection={inspection && <InspectionView view={inspection} left={stance === Stance.LEFT}
              lengths={lengths} change={setInspection} />}
        />
      </div>

      <div className="absolute top-0 left-0 w-full h-full z-20 pointer-events-none flex p-4 sm:p-6 overflow-y-auto">
        {/* Menu: zero-slider calibration card (clear of the preview on small screens) */}
        {gameState === GameState.MENU && (
            <div className="pointer-events-auto my-auto w-full flex justify-center lg:justify-start lg:pl-6 pt-24 lg:pt-0">
                <CalibrationOverlay
                    calibrator={calibrator}
                    stance={stance}
                    onStanceChange={setStance}
                    gameMode={gameMode}
                    onGameModeChange={setGameMode}
                    trackingMode={trackingMode}
                    activeMode={activeMode}
                    onTrackingModeChange={setTrackingMode}
                    avatarSize={avatarSize}
                    onAvatarSizeChange={tuneManually(setAvatarSize)}
                    avatarOffsetX={avatarOffsetX}
                    onAvatarOffsetXChange={tuneManually(setAvatarOffsetX)}
                    avatarOffsetY={avatarOffsetY}
                    onAvatarOffsetYChange={tuneManually(setAvatarOffsetY)}
                    onCalibration={applyCalibration}
                    onStart={startGame}
                />
            </div>
        )}

        {/* Innings result card */}
        {gameState === GameState.FINISHED && (
            <div className="m-auto w-full flex justify-center">
                <ResultCard history={history} onPlayAgain={startGame} />
            </div>
        )}
      </div>

      {/* Broadcast scorebug: bottom-left, leaves the sightscreen and pitch corridor clear */}
      {gameState === GameState.BATTING && (
          <Scorebug
              gameMode={gameMode}
              score={stats.score}
              history={history}
              totalBalls={FAMOUS_DELIVERIES.length}
              delivery={currentDelivery}
              lastShotSpeed={stats.lastShotSpeed}
              lastShotDistance={stats.lastShotDistance}
              trackingMode={trackingMode}
              activeMode={activeMode}
              commentary={stats.commentary}
          />
      )}

      {/* Commentary drawer (story / coaching / off), top-right — self-hides when not batting */}
      <CommentaryOverlay
          gameState={gameState}
          delivery={currentDelivery}
          lastBall={history.length > 0 ? history[history.length - 1] : null}
          aiCoaching={aiCoaching}
          mode={commentaryMode}
          onModeChange={setCommentaryMode}
          legSign={stance === Stance.LEFT ? -1 : 1}
      />

      {/* Hawk-Eye replay: legend and skip. The 3D track, bats and pills are in the Scene. */}
      {inspection && <InspectionControls view={inspection} lengths={lengths} change={setInspection} next={skipReplay} />}
      {replay && !inspection && gameState === GameState.BATTING && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30 pointer-events-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-2 max-w-[calc(100vw-2rem)] bg-black/75 backdrop-blur-md border border-white/20 rounded-2xl px-4 py-2 text-xs text-gray-100">
              <span className="font-black tracking-widest text-yellow-400 uppercase">Hawk-Eye replay</span>
              <button className="min-h-11 px-3 rounded-full bg-white/10 disabled:opacity-50"
                disabled={!replay.inspectFrames} onClick={() => inspect('contact')}>Inspect contact</button>
              <button className="min-h-11 px-3 rounded-full bg-white/10"
                onClick={() => inspect('length')}>Lengths</button>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-full bg-sky-400" />In the air</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-full bg-amber-500" />After the bounce</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-full bg-yellow-300" />Your bat</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-full bg-emerald-400" />Ideal bat</span>
              {replay.fieldReview && (
                <button className="min-h-[44px] px-4 rounded-full bg-sky-200 text-black font-bold"
                  onClick={() => setReplay({ ...replay, fieldView: !replay.fieldView })}>
                  {replay.fieldView ? 'Back to crease' : replay.fieldReview.catcher ? 'View catch' : 'View rope'}
                </button>
              )}
              <button
                  onClick={skipReplay}
                  className="min-h-[44px] px-4 rounded-full bg-yellow-500 text-black font-bold uppercase tracking-wider focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                  Skip · Space
              </button>
          </div>
      )}
    </div>
  );
};

export default App;