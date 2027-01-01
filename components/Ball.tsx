import React, { useEffect, useMemo, useRef } from 'react';
import { useSphere } from '@react-three/cannon';
import { useFrame } from '@react-three/fiber';
import { CanvasTexture, NoColorSpace, SRGBColorSpace, Vector3 } from 'three';
import { GameState, DeliveryScript } from '../types';
import {
  BatFrameState,
  createImpactResult,
  createStumpContact,
  createVec3,
  computeBounceSpinImpulse,
  stumpSegmentTest,
  PITCH_RESTITUTION,
} from '../services/shotPhysics';
import { BallTrail as BallTrailModel, HitStopGate } from '../services/impactJuice';
import type { ReplayRecorder } from '../services/replayRecorder';
import { heightCue } from './DeliveryCues';
import {
  BALL_LINEAR_DAMPING,
  BowlerClock,
  RELEASE_TIME_S,
  bowlerElapsedS,
  bowlerPoseAt,
  createBowlerPose,
  releasePoint,
  releaseTell,
  runUpStyle,
  startBowlerClock,
  stopBowlerClock,
} from '../services/bowlerTimeline';
import {
  BALL_LEATHER_COLOR,
  BALL_LEATHER_HEIGHT,
  BALL_LEATHER_SCUFF_COLOR,
  BALL_LEATHER_WIDTH,
  BALL_SEAM_BAND_PX,
  BALL_SEAM_COLOR,
  BALL_STITCH_COLOR,
  BALL_STITCH_COUNT,
  BALL_STITCH_LENGTH_PX,
  BALL_STITCH_TILT_RAD,
  BALL_STITCH_WIDTH_PX,
  leatherNormalAt,
  leatherRoughness,
  scuffAmount,
  seamStitchTilt,
  seamStitchU,
} from '../services/ballLeather';

interface BallProps {
  gameState: GameState;
  delivery: DeliveryScript;
  /** The true 3D exit velocity, the world point where the blade met the ball,
   *  and the sweet-spot quality of that contact (services/shotPhysics.ts). */
  onHit: (velocity: Vector3, position: Vector3, quality: number) => void;
  /** The ball went through untouched: BEATEN. */
  onMiss: () => void;
  /** Stump-zone contact: BOWLED. */
  onBowled: (point: Vector3, speed: number) => void;
  /** First pitch contact: the ball's x/z contact point and its downward
   *  impact speed (m/s), which scales the bounce dust puff. */
  onBounce: (x: number, z: number, speed: number) => void;
  resetTrigger: number;
  /** Bat state published by Avatar; the swept collider is run against it here. */
  batFrame: React.MutableRefObject<BatFrameState>;
  /** Shared trail model; components/BallTrail.tsx draws it. */
  trail: BallTrailModel;
  /** Preallocated delivery and swing recorder for the post-ball replay. This
   *  component feeds it every frame the ball is live. */
  recorder: ReplayRecorder;
  /** The delivery clock. This component starts it and launches the ball when it
   *  reaches the release; components/Bowler.tsx reads the same clock. */
  clock: BowlerClock;
}

/** Three canvas maps for the ball: a stitched leather albedo atlas, a roughness
 *  map whose lower half is scuffed and whose upper half is polished, and a
 *  tangent-space normal map that raises the equator seam and the stitches. */
function paintBallLeather() {
  const canvas = document.createElement('canvas');
  canvas.width = BALL_LEATHER_WIDTH;
  canvas.height = BALL_LEATHER_HEIGHT;
  const ctx = canvas.getContext('2d');
  const rough = document.createElement('canvas');
  rough.width = BALL_LEATHER_WIDTH;
  rough.height = BALL_LEATHER_HEIGHT;
  const rctx = rough.getContext('2d');
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = BALL_LEATHER_WIDTH;
  normalCanvas.height = BALL_LEATHER_HEIGHT;
  const nctx = normalCanvas.getContext('2d');
  if (!ctx || !rctx || !nctx) return null;

  for (let y = 0; y < BALL_LEATHER_HEIGHT; y++) {
    const v = (y + 0.5) / BALL_LEATHER_HEIGHT;
    ctx.fillStyle = scuffAmount(v) >= 0.5 ? BALL_LEATHER_SCUFF_COLOR : BALL_LEATHER_COLOR;
    ctx.fillRect(0, y, BALL_LEATHER_WIDTH, 1);
    const g = Math.round(leatherRoughness(v) * 255);
    rctx.fillStyle = `rgb(${g}, ${g}, ${g})`;
    rctx.fillRect(0, y, BALL_LEATHER_WIDTH, 1);
  }

  const seamRow = BALL_LEATHER_HEIGHT / 2 - BALL_SEAM_BAND_PX / 2;
  ctx.fillStyle = BALL_SEAM_COLOR;
  ctx.fillRect(0, seamRow, BALL_LEATHER_WIDTH, BALL_SEAM_BAND_PX);

  const stitches = seamStitchU(BALL_STITCH_COUNT);
  for (let i = 0; i < stitches.length; i++) {
    ctx.save();
    ctx.translate(stitches[i] * BALL_LEATHER_WIDTH, BALL_LEATHER_HEIGHT / 2);
    ctx.rotate(seamStitchTilt(i));
    ctx.fillStyle = BALL_STITCH_COLOR;
    ctx.fillRect(-BALL_STITCH_LENGTH_PX / 2, -BALL_STITCH_WIDTH_PX / 2, BALL_STITCH_LENGTH_PX, BALL_STITCH_WIDTH_PX);
    ctx.restore();
  }

  // Tangent-space normals from the relief field: one central-difference
  // sample per texel, encoded as (component * 0.5 + 0.5) * 255. The blue
  // channel is the z component; alpha stays fully opaque.
  const normalImage = nctx.createImageData(BALL_LEATHER_WIDTH, BALL_LEATHER_HEIGHT);
  const pixels = normalImage.data;
  for (let y = 0; y < BALL_LEATHER_HEIGHT; y++) {
    const v = (y + 0.5) / BALL_LEATHER_HEIGHT;
    for (let x = 0; x < BALL_LEATHER_WIDTH; x++) {
      const n = leatherNormalAt((x + 0.5) / BALL_LEATHER_WIDTH, v);
      const i = (y * BALL_LEATHER_WIDTH + x) * 4;
      pixels[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      pixels[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      pixels[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      pixels[i + 3] = 255;
    }
  }
  nctx.putImageData(normalImage, 0, 0);

  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const leatherMaps = {
    map,
    roughnessMap: new CanvasTexture(rough),
    normalMap: new CanvasTexture(normalCanvas),
  };
  // Normal maps are linear data, not sRGB colour.
  leatherMaps.normalMap.colorSpace = NoColorSpace;
  return leatherMaps;
}

export const Ball: React.FC<BallProps> = ({
  gameState,
  delivery,
  onHit,
  onMiss,
  onBowled,
  onBounce,
  resetTrigger,
  batFrame,
  trail,
  recorder,
  clock,
}) => {
  // Realistic physics radius (standard cricket ball is ~0.036m radius)
  // We use a consistent radius for ball vs stumps/bat to avoid "teleporting"
  // collisions. This is also the ball-centre height the harness models at the
  // pitch, so the runtime and the checks agree.
  const physicsRadius = 0.05;
  const visualRadius = 0.08;

  // Handlers are read through refs so the frame loop always calls the current
  // ones; the previous code closed over them inside a mount-time options object.
  const onHitRef = useRef(onHit);
  const onMissRef = useRef(onMiss);
  const onBowledRef = useRef(onBowled);
  const onBounceRef = useRef(onBounce);
  useEffect(() => { onHitRef.current = onHit; }, [onHit]);
  useEffect(() => { onMissRef.current = onMiss; }, [onMiss]);
  useEffect(() => { onBowledRef.current = onBowled; }, [onBowled]);
  useEffect(() => { onBounceRef.current = onBounce; }, [onBounce]);

  const [ref, api] = useSphere(() => ({
    mass: 0.16,
    // The release point is the delivery's; the reset effect puts the ball there
    // before the first frame, so this is only the mount placeholder.
    position: [0, 2.05, -18.5],
    args: [physicsRadius],
    linearDamping: BALL_LINEAR_DAMPING,
    angularDamping: 0.1,
    // Matches shotPhysics.PITCH_RESTITUTION so the engine's bounce and the spin
    // impulse computed here describe the same contact.
    material: { friction: 0.2, restitution: PITCH_RESTITUTION },
    // No onCollide: bat contact is decided by the swept test below (the bat body
    // has its collisions switched off), and the pitch contact is detected by the
    // centre crossing the contact height.
  }));

  // Per-frame scratch, created once for the lifetime of the ball.
  const scratch = useMemo(() => ({
    pos: new Vector3(),
    vel: new Vector3(),
    prevPos: new Vector3(),
    prevVel: new Vector3(),
    impact: createImpactResult(),
    stump: createStumpContact(),
    bounce: createVec3(),
    exitVelocity: new Vector3(),
    contactPoint: new Vector3(),
    pose: createBowlerPose(),
    release: createVec3(),
  }), []);

  const leather = useMemo(() => paintBallLeather(), []);
  useEffect(() => () => {
    leather?.map.dispose();
    leather?.roughnessMap.dispose();
    leather?.normalMap.dispose();
  }, [leather]);

  const hasHitRef = useRef(false);
  const pitchedRef = useRef(false);
  const outcomeFiredRef = useRef(false);
  const recordUntil = useRef(0);
  const liveRef = useRef(false);
  // True from the start of the run-up until the release: the ball rides the hand.
  const heldRef = useRef(false);

  // Contact juice: the gate freezes the ball for a few frames at bat contact
  // and then ramps it back to the exit velocity the scoring path already used.
  const hitStop = useMemo(() => new HitStopGate(), []);
  const exitVelocityRef = useMemo(() => new Vector3(), []);

  useEffect(() => {
    const unsubscribe = api.position.subscribe((v) => scratch.pos.set(v[0], v[1], v[2]));
    return unsubscribe;
  }, [api.position, scratch]);

  useEffect(() => {
    const unsubscribe = api.velocity.subscribe((v) => scratch.vel.set(v[0], v[1], v[2]));
    return unsubscribe;
  }, [api.velocity, scratch]);

  useEffect(() => {
    // Synchronous: an outcome from the previous ball must not be able to fire
    // against this delivery, and the swept test must not sweep from an old
    // frame into the new ball.
    hasHitRef.current = false;
    pitchedRef.current = false;
    outcomeFiredRef.current = false;
    recordUntil.current = 0;
    liveRef.current = false;
    heldRef.current = false;
    batFrame.current.collider.resetHistory();
    hitStop.reset();
    exitVelocityRef.set(0, 0, 0);
    trail.reset();
    recorder.reset(performance.now());

    const releaseX = Number.isFinite(delivery.releaseX) ? delivery.releaseX : 0;
    scratch.pos.set(releaseX, 2.05, -18.5);
    scratch.prevPos.copy(scratch.pos);
    scratch.vel.set(0, 0, 0);
    scratch.prevVel.set(0, 0, 0);

    api.position.set(releaseX, 2.05, -18.5);
    api.velocity.set(0, 0, 0);
    api.angularVelocity.set(0, 0, 0);

    // The bowler's clock replaces the old blind 1.2 s timer: the ball is held in
    // the hand through the run-up and launched when the clock reaches the release.
    if (gameState === GameState.BATTING) {
      heldRef.current = true;
      startBowlerClock(clock, performance.now());
    } else {
      stopBowlerClock(clock);
    }
    return () => { heldRef.current = false; };
  }, [resetTrigger, gameState, delivery, api, batFrame, scratch, clock, recorder]);

  const bowl = () => {
    heldRef.current = false;
    liveRef.current = true;

    // Leave from the exact release point, whatever frame the clock crossed on.
    const rp = releasePoint(Number.isFinite(delivery.releaseX) ? delivery.releaseX : 0, scratch.release);
    api.position.set(rp.x, rp.y, rp.z);
    scratch.prevPos.set(rp.x, rp.y, rp.z);
    scratch.prevVel.set(0, 0, 0);

    // Fully scripted: line, length, pace and spin come from the delivery script
    api.velocity.set(delivery.line, delivery.dip, delivery.pace);
    api.angularVelocity.set(delivery.spin[0], delivery.spin[1], delivery.spin[2]);
  };

  useFrame((_, delta) => {
    if (heldRef.current) {
      const t = bowlerElapsedS(clock, performance.now());
      if (t >= RELEASE_TIME_S) {
        bowl();
      } else {
        const releaseX = Number.isFinite(delivery.releaseX) ? delivery.releaseX : 0;
        const { hand } = bowlerPoseAt(t, releaseX, runUpStyle(delivery.spin), scratch.pose);
        api.position.set(hand.x, hand.y, hand.z);
        api.velocity.set(0, 0, 0);
      }
      return;
    }
    if (!liveRef.current) return;

    const nowMs = performance.now();

    // Hit-stop: hold at contact, then hand the exit velocity back once. The
    // scale is written every frame while the gate is live, so the body cannot
    // drift between the freeze and the release.
    const stopScale = hitStop.advance(nowMs);
    if (hitStop.isActive) {
      api.velocity.set(
        exitVelocityRef.x * stopScale,
        exitVelocityRef.y * stopScale,
        exitVelocityRef.z * stopScale,
      );
    } else if (hitStop.consumeRelease()) {
      api.velocity.set(exitVelocityRef.x, exitVelocityRef.y, exitVelocityRef.z);
    }

    const state = batFrame.current;
    const { pos, vel, prevPos, prevVel, impact, stump, bounce, exitVelocity, contactPoint } = scratch;

    // The score snapshot freezes at the outcome. Retain a short follow-through
    // for explicit inspection. Written before contact tests so the frame that decides
    // the outcome is in the ring when the outcome handler reads it. Numbers go
    // into preallocated Float32Arrays; nothing is allocated here.
    const track = outcomeFiredRef.current ? recorder.followThrough : recorder;
    if (track && (!outcomeFiredRef.current || nowMs <= recordUntil.current)) {
      track.recordBall(pos.x, pos.y, pos.z, nowMs);
      if (state.armed) {
        const bat = state.sample;
        track.recordBat(
          bat.gripWorld.x, bat.gripWorld.y, bat.gripWorld.z,
          bat.toeWorld.x, bat.toeWorld.y, bat.toeWorld.z,
          bat.timestampMs,
        );
      }
    }

    // In-flight drift (swing) — applied only before the ball pitches
    if (!pitchedRef.current && delivery.swing !== 0) {
      const step = delivery.swing * Math.min(delta, 0.05);
      api.velocity.set(vel.x + step, vel.y, vel.z);
    }

    // First pitch contact: the ball centre crossing the contact height downward.
    // The velocity that decides the contact is the one the ball had on the way
    // in, so the impulse is computed from the previous frame's velocity.
    if (!pitchedRef.current && prevVel.y < 0 && prevPos.y > physicsRadius && pos.y <= physicsRadius + 0.02) {
      pitchedRef.current = true;
      computeBounceSpinImpulse(prevVel, delivery.spin, bounce);
      api.velocity.set(bounce.x, bounce.y, bounce.z);
      onBounceRef.current(pos.x, pos.z, Math.abs(prevVel.y));
    }

    // Bat contact, swept across the whole blade. Avatar publishes the sample
    // before this runs (it is mounted first), and the ball is tested from where
    // it was at the start of the frame to where it is now.
    if (!hasHitRef.current && state.armed && state.halfWidth > 0 && state.halfThickness > 0) {
      const dt = state.dtSeconds > 0 ? state.dtSeconds : Math.min(delta, 0.05);
      if (state.collider.test(dt, pos, vel, physicsRadius, state.halfWidth, state.halfThickness, impact)) {
        hasHitRef.current = true;
        outcomeFiredRef.current = true;
        recordUntil.current = nowMs + 200;

        api.velocity.set(impact.exitVelocity.x, impact.exitVelocity.y, impact.exitVelocity.z);
        api.position.set(impact.contactPoint.x, impact.contactPoint.y, impact.contactPoint.z);

        exitVelocity.set(impact.exitVelocity.x, impact.exitVelocity.y, impact.exitVelocity.z);
        contactPoint.set(impact.contactPoint.x, impact.contactPoint.y, impact.contactPoint.z);
        // The gate freezes this exit velocity, not the incoming ball velocity,
        // so the shot still leaves the bat at the speed the fielding model used.
        exitVelocityRef.copy(exitVelocity);
        hitStop.begin(exitVelocity.length(), nowMs);
        onHitRef.current(exitVelocity, contactPoint, impact.quality);
      }
    }

    // BOWLED: a stump-zone contact, only if the bat was never touched.
    if (!hasHitRef.current && !outcomeFiredRef.current) {
      if (stumpSegmentTest(prevPos, pos, physicsRadius, stump)) {
        outcomeFiredRef.current = true;
        contactPoint.set(stump.point.x, stump.point.y, stump.point.z);
        onBowledRef.current(contactPoint, Math.hypot(vel.x, vel.y, vel.z));
      }
    }

    // BEATEN: the ball went through past the stumps untouched.
    if (!hasHitRef.current && !outcomeFiredRef.current && pos.z > 2.0) {
      outcomeFiredRef.current = true;
      liveRef.current = false;
      onMissRef.current();
    }

    if (pos.z > 60 || pos.z < -40 || Math.abs(pos.x) > 20 || pos.y < -5) {
      liveRef.current = false;
    }

    // The trail follows the physics position only. The contact snap writes a
    // contact point into api.position, and a trail sample taken from there
    // would draw a spike back to the bat.
    trail.push(pos.x, pos.y, pos.z, nowMs);

    // Both contact tests read the segment from the previous frame to this one,
    // so this frame's values become the next frame's history.
    prevPos.copy(pos);
    prevVel.copy(vel);
  });

  return (
    <mesh ref={ref as React.RefObject<import('three').Mesh>} castShadow={!heightCue}>
      <sphereGeometry args={[visualRadius, 32, 32]} />
      <meshStandardMaterial
        color={leather ? 'white' : BALL_LEATHER_COLOR}
        map={leather?.map}
        roughnessMap={leather?.roughnessMap}
        normalMap={leather?.normalMap}
        roughness={leather ? 1 : 0.3}
        metalness={0.2}
      />
      {/* Swing tell: an angled white seam band that spins with the ball. */}
      {releaseTell(delivery) === 'SWING' && (
        <mesh rotation={[0.9, 0, 0.4]}>
          <torusGeometry args={[visualRadius, 0.008, 6, 32]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.5} />
        </mesh>
      )}
    </mesh>
  );
};
