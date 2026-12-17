import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Physics, usePlane } from '@react-three/cannon';
import { Environment, PerspectiveCamera, ContactShadows, OrbitControls } from '@react-three/drei';
import { Venue } from './Venue';
import { Avatar } from './Avatar';
import { Ball } from './Ball';
import { BallTrail } from './BallTrail';
import { CricketGround } from './CricketGround';
import { CreaseGuardZone } from './CreaseGuardZone';
import { Fielders } from './Fielders';
import { HawkEyeReplay } from './HawkEyeReplay';
import { ClayMark, FlightOval, clayCue, heightCue } from './DeliveryCues';
import { Bowler } from './Bowler';
import { PitchTargetRing } from './PitchTargetRing';
import { Sightscreen } from './Sightscreen';
import { Stumps } from './Stumps';
import { PoseLandmarkFrame, GameState, GameMode, ShotResult, Stance, DeliveryScript, ResolvedTrackingMode } from '../types';
import {
  BatFrameState,
  createBatFrameState,
} from '../services/shotPhysics';
import { resolveShot } from '../services/shotOutcome';
import type { ShotOutcomeDetail } from '../services/shotOutcome';
import { resolveStumpImpact, type StumpImpactState } from '../services/stumpImpact';
import { BallTrail as BallTrailModel } from '../services/impactJuice';
import { createBowlerClock } from '../services/bowlerTimeline';
import { ReplayRecorder, buildReplaySnapshot, type ReplaySnapshot } from '../services/replayRecorder';
import { getIdealShotLean } from '../data/coaching';
import { contactFrames } from '../services/inspection';
import {
  BASE_CAMERA,
  FOLLOW_CAM_DURATION_S,
  followCamPose,
  type FollowCamPose,
} from '../services/followCam';
import { Vector3, Mesh } from 'three';

const sceneFlags = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
const showCoach = sceneFlags.get('coach') === 'on';
const CoachingReplay = React.lazy(() => import('./CoachingReplay'));
const SpectatorCrowd = React.lazy(() => import('./SpectatorCrowd'));

interface FollowCamTrigger {
  landingX: number;
  landingZ: number;
  startMs: number;
}

// Reused on every active frame by FollowCamRig so the render loop allocates nothing.
const FOLLOW_CAM_POSE: FollowCamPose = { ...BASE_CAMERA };

interface SceneProps {
  inspection?: React.ReactNode;
  poseLandmarks: React.MutableRefObject<PoseLandmarkFrame | null>;
  gameState: GameState;
  stance: Stance;
  gameMode: GameMode;
  delivery: DeliveryScript;
  onBallOutcome: (
    result: ShotResult,
    speed: number,
    dist: number,
    contactZ?: number,
    detail?: ShotOutcomeDetail,
    replay?: ReplaySnapshot,
  ) => void;
  resetTrigger: number;
  betweenBalls: boolean;
  avatarSize?: number;
  avatarOffset?: { x: number; y: number };
  /** Smoothed lateral root offset (world meters), updated per pose frame. */
  lateralOffset: React.MutableRefObject<number>;
  trackingMode: ResolvedTrackingMode;
  /** The Hawk-Eye replay to show right now, or null. App owns when it appears. */
  replay?: ReplaySnapshot | null;
}

export const Scene: React.FC<SceneProps> = ({
  inspection,
  poseLandmarks,
  gameState,
  stance,
  gameMode,
  delivery,
  onBallOutcome,
  resetTrigger,
  betweenBalls,
  avatarSize = 0.8,
  avatarOffset = { x: 0, y: 0 },
  lateralOffset,
  trackingMode,
  replay = null,
}) => {

  // The stump reaction is pure state (services/stumpImpact.ts), so the scene only
  // holds the current state and a key that tells Stumps a new hit has landed.
  const [impact, setImpact] = useState<StumpImpactState | null>(null);
  const [impactKey, setImpactKey] = useState(0);

  // The trail model lives for the match. Ball pushes into it per frame and
  // BallTrail samples it, so neither component owns the buffer.
  const trail = useMemo(() => new BallTrailModel(), []);

  // Delivery and swing recorder: Ball fills its preallocated rings every frame;
  // the outcome handlers below freeze it into a ReplaySnapshot once per delivery.
  const recorder = useMemo(() => new ReplayRecorder(), []);
  const legSign = stance === Stance.LEFT ? -1 : 1;
  const captureReplay = (hit: boolean, contact?: Vector3): ReplaySnapshot => {
    const snapshot = buildReplaySnapshot(recorder, {
      hit,
      contactX: contact?.x ?? 0,
      contactY: contact?.y ?? 0,
      contactZ: contact?.z ?? 0,
      leanX: getIdealShotLean(delivery) * legSign,
    });
    if (snapshot.diagnostics.ballCrossed) {
      const time = hit ? recorder.ballTrack[recorder.ballBase(recorder.ballCount - 1) + 3]
        : snapshot.diagnostics.ballCrossMs;
      const point = contact?.clone();
      const track = hit ? recorder.startFollowThrough() : recorder;
      snapshot.inspectFrames = () => contactFrames(track, time, point);
    }
    return snapshot;
  };

  // The delivery clock: Ball starts it, Bowler and PitchTargetRing read it.
  const bowlerClock = useMemo(createBowlerClock, []);

  // Boundary follow-cam trigger: populated only on FOUR/SIX during BATTING and
  // cleared on completion, delivery reset, or leaving the batting phase.
  const followCamRef = useRef<FollowCamTrigger | null>(null);

  const handleHit = (vel: Vector3, pos: Vector3) => {
    const speed = vel.length() * 3.6; // km/h

    // Scoring is the fielding model, not a scalar guess: the same exit velocity
    // feeds the drag flight, the catch window, the rope and the fielder closing
    // on the ball. A shot that beats the ring can be a single, a two or a three;
    // a ball that hangs is caught. A touched ball is never a MISS: MISS now
    // means the ball beat the bat (see handleMiss).
    const shot = resolveShot(pos, vel, delivery.id);

    if (
      gameState === GameState.BATTING &&
      (shot.result === ShotResult.FOUR || shot.result === ShotResult.SIX)
    ) {
      followCamRef.current = {
        landingX: shot.landingXZ[0],
        landingZ: shot.landingXZ[1],
        startMs: performance.now(),
      };
    }

    // pos.z is where the ball met the bat on the pitch axis — used as a
    // shot-timing proxy by the coaching overlay (lower = further in front)
    onBallOutcome(shot.result, speed, shot.distanceM, pos.z, {
      runs: shot.runs,
      caughtByLabel: shot.caughtByLabel,
      landingXZ: shot.landingXZ,
    }, { ...captureReplay(true, pos), fieldReview: shot.fielding.review });
  };

  const handleMiss = () => {
    // BEATEN: the ball passed the stumps without touching bat or stumps. This
    // used to hardcode OUT, which made MISS unreachable.
    onBallOutcome(ShotResult.MISS, 0, 0, undefined, undefined, captureReplay(false));
  };

  const handleBowled = (point: Vector3, speed: number) => {
    // BOWLED: the ball crossed the stump plane inside the stump zone.
    // BallRecord.speed is the shot speed, so it stays 0 for a dismissal.
    setImpact(resolveStumpImpact({ x: point.x, y: point.y, z: point.z }, speed, impactKey + 1));
    setImpactKey((key) => key + 1);
    onBallOutcome(ShotResult.OUT, 0, 0, undefined, undefined, captureReplay(false));
  };

  // One shared bat-state object for the whole match: Avatar publishes into it
  // and Ball sweeps against it. Created once, never captured at mount.
  const batFrame = useMemo<React.MutableRefObject<BatFrameState>>(
    () => ({ current: createBatFrameState() }),
    [],
  );

  const shouldShowAvatar = gameState === GameState.MENU || gameState === GameState.BATTING || gameState === GameState.FINISHED;

  return (
    // dpr capped at 1.5: dpr 2 quadruples fragment work on retina displays
    // for a barely-perceptible edge difference with antialiasing on. Stencil
    // is unused by this scene; high-performance nudges discrete GPUs on.
    <Canvas
      shadows
      dpr={[1, 1.5]}
      gl={{ alpha: true, antialias: true, stencil: false, powerPreference: 'high-performance' }}
    >
      <PerspectiveCamera makeDefault position={[0, 1.8, 6]} fov={45} />
      <FollowCamRig
        triggerRef={followCamRef}
        resetTrigger={resetTrigger}
        gameState={gameState}
      />
      
      <Venue dusk={sceneFlags.get('light') === 'dusk'} />
      <Environment preset="park" />

      {inspection}
      <group visible={!inspection}>
      <Physics gravity={[0, -9.8, 0]}>
        {shouldShowAvatar && (
           <Avatar
             landmarks={poseLandmarks}
             stance={stance}
             gameMode={gameMode}
             size={avatarSize}
             positionOffset={avatarOffset}
             lateralOffset={lateralOffset}
             batFrame={batFrame}
             betweenBalls={betweenBalls}
             resetTrigger={resetTrigger}
             trackingMode={trackingMode}
           />
        )}
        
        <Ball
            gameState={gameState}
            delivery={delivery}
            onHit={handleHit}
            onMiss={handleMiss}
            onBowled={handleBowled}
            resetTrigger={resetTrigger}
            batFrame={batFrame}
            trail={trail}
            recorder={recorder}
            clock={bowlerClock}
        />

        <Stumps impact={impact} impactKey={impactKey} resetTrigger={resetTrigger} />
        <Pitch />
      </Physics>
      </group>

      {/* Visual-only cricket ground. Outside Physics: the invisible cannon
          plane inside Pitch keeps the ground physics body unchanged. */}
      <CricketGround />
      {sceneFlags.get('crowd') === 'on' && (
        <React.Suspense fallback={null}><SpectatorCrowd boundary={followCamRef} /></React.Suspense>
      )}

      {/* Visual-only run-up telegraph: the sightscreen behind the bowler's arm,
          the bowler, and (EASY only) the landing ring. All read the bowler
          clock, so none of them adds a body to the physics world. */}
      <Sightscreen />
      {gameState === GameState.BATTING && <Bowler clock={bowlerClock} delivery={delivery} />}
      {gameState === GameState.BATTING && gameMode === GameMode.EASY && (
        <PitchTargetRing clock={bowlerClock} delivery={delivery} />
      )}

      {/* Calibration only: crease guard target, amber -> emerald when the
          bat blade is inside the guard corridor. */}
      {gameState === GameState.MENU && <CreaseGuardZone batFrame={batFrame} />}

      {/* Visual-only fielders for the current delivery preset. Outside Physics:
          fielding is resolved by services/fieldingSim.ts, so no rigid bodies
          are created. */}
      <Fielders deliveryId={delivery.id} review={replay?.fieldView ? replay.fieldReview : null} />

      {/* Flight path. Outside Physics: it is a display-only line and must not
          add a body to the world. */}
      <BallTrail trail={trail} resetTrigger={resetTrigger} />
      {clayCue && gameState === GameState.BATTING && <ClayMark recorder={recorder} />}
      {heightCue && gameState === GameState.BATTING && !betweenBalls && <FlightOval recorder={recorder} />}

      {/* Hawk-Eye replay: visual-only, outside Physics. The camera swings to a
          three-quarter view the player can orbit, and is restored afterwards. */}
      {replay && !replay.fieldView && gameState === GameState.BATTING && (
        <>
          <ReplayCamRig />
          <HawkEyeReplay snapshot={replay} legSign={legSign} coachSize={showCoach ? avatarSize : undefined} />
        </>
      )}
      {showCoach && !replay?.fieldView && (
        <React.Suspense fallback={null}>
          <CoachingReplay snapshot={gameState === GameState.BATTING ? replay : null}
            left={stance === Stance.LEFT} size={avatarSize} />
        </React.Suspense>
      )}

      {/* Contact shadows re-render the whole scene from below every frame;
          256px is ample under blur=2 (was 512 — 4x the shadow-pass cost). */}
      <ContactShadows opacity={0.3} scale={20} blur={2} far={10} resolution={256} color="#000000" />
    </Canvas>
  );
};

const Pitch = () => {
  const [ref] = usePlane(() => ({
    rotation: [-Math.PI / 2, 0, 0],
    position: [0, 0, 0],
    material: { friction: 0.15, restitution: 0.65 },
  }));

  return <mesh ref={ref as React.RefObject<Mesh>} visible={false} />;
};

/** Three-quarter replay view: behind the batter, off to one side and raised, so
 *  the swing, the bounce and the ball's turn all read at once. */
const REPLAY_CAMERA = { posX: 4.6, posY: 2.9, posZ: 4.2, targetX: 0, targetY: 0.8, targetZ: -3.2 };

/** Mounted only while a replay shows: puts the camera on the replay view, lets the
 *  player orbit it, and returns it to the base view when the replay goes away. */
const ReplayCamRig: React.FC = () => {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(REPLAY_CAMERA.posX, REPLAY_CAMERA.posY, REPLAY_CAMERA.posZ);
    camera.lookAt(REPLAY_CAMERA.targetX, REPLAY_CAMERA.targetY, REPLAY_CAMERA.targetZ);
    return () => {
      camera.position.set(BASE_CAMERA.posX, BASE_CAMERA.posY, BASE_CAMERA.posZ);
      camera.lookAt(BASE_CAMERA.targetX, BASE_CAMERA.targetY, BASE_CAMERA.targetZ);
    };
  }, [camera]);
  return (
    <OrbitControls
      target={[REPLAY_CAMERA.targetX, REPLAY_CAMERA.targetY, REPLAY_CAMERA.targetZ]}
      enablePan={false}
      minDistance={3}
      maxDistance={16}
      maxPolarAngle={Math.PI / 2 - 0.05}
    />
  );
};

interface FollowCamRigProps {
  triggerRef: React.MutableRefObject<FollowCamTrigger | null>;
  resetTrigger: number;
  gameState: GameState;
}

const FollowCamRig: React.FC<FollowCamRigProps> = ({
  triggerRef,
  resetTrigger,
  gameState,
}) => {
  const { camera } = useThree();
  const hasMovedRef = useRef(false);

  const restoreBase = () => {
    camera.position.set(BASE_CAMERA.posX, BASE_CAMERA.posY, BASE_CAMERA.posZ);
    camera.lookAt(BASE_CAMERA.targetX, BASE_CAMERA.targetY, BASE_CAMERA.targetZ);
    hasMovedRef.current = false;
  };

  // New delivery: always clear any active follow-cam and return to base view.
  useEffect(() => {
    triggerRef.current = null;
    if (hasMovedRef.current) restoreBase();
  }, [resetTrigger, camera, triggerRef]);

  // Leaving the batting phase (e.g. MENU or FINISHED): clear and restore base view.
  useEffect(() => {
    if (gameState !== GameState.BATTING) {
      triggerRef.current = null;
      if (hasMovedRef.current) restoreBase();
    }
  }, [gameState, camera, triggerRef]);

  useFrame(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    if (gameState !== GameState.BATTING) {
      triggerRef.current = null;
      if (hasMovedRef.current) restoreBase();
      return;
    }

    const elapsedS = (performance.now() - trigger.startMs) / 1000;
    const pose = followCamPose(
      elapsedS,
      trigger.landingX,
      trigger.landingZ,
      FOLLOW_CAM_POSE,
    );
    camera.position.set(pose.posX, pose.posY, pose.posZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);

    if (elapsedS >= FOLLOW_CAM_DURATION_S) {
      triggerRef.current = null;
      hasMovedRef.current = false;
    } else {
      hasMovedRef.current = true;
    }
  });

  return null;
};
