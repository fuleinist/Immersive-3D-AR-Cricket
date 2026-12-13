import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import {
  ARM_LENGTH,
  RELEASE_TIME_S,
  RUN_UP_START_Z,
  SHOULDER_Y,
  BowlerClock,
  bowlerElapsedS,
  bowlerPoseAt,
  createBowlerPose,
  releaseTell,
  runUpStyle,
} from '../services/bowlerTimeline';
import type { DeliveryScript } from '../types';

/** The shoulder sits this far off the body centre, so the arm swings clear of
 *  the head. The body is shifted the opposite way, so the hand is at releaseX. */
const SHOULDER_OFFSET_X = 0.2;
const HIP_Y = 0.95;
const LEG_LENGTH = 0.95;
/** The wrist ring shows from just before the release until the ball is gone. */
const TELL_START_S = RELEASE_TIME_S - 0.1;
const TELL_END_S = RELEASE_TIME_S + 0.6;
const TELL_SPIN_RAD_PER_S = 14;

interface BowlerProps {
  clock: BowlerClock;
  delivery: DeliveryScript;
}

/**
 * Stylised bowler built from seven primitives, no external assets. Its pose is
 * a pure function of the shared clock (services/bowlerTimeline.ts), so the
 * hand is exactly at the ball's release point when the ball is launched. A
 * wrist ring shows the spin direction for the two spinners.
 */
export const Bowler: React.FC<BowlerProps> = ({ clock, delivery }) => {
  const pose = useMemo(createBowlerPose, []);
  const style = runUpStyle(delivery.spin);
  const tell = releaseTell(delivery);
  // Clockwise amber for the leg-break, counter-clockwise cyan for the doosra.
  const ringColor = tell === 'DOOSRA' ? '#22d3ee' : '#f59e0b';
  const ringDirection = tell === 'DOOSRA' ? 1 : -1;

  const body = useRef<Group>(null);
  const arm = useRef<Group>(null);
  const legL = useRef<Group>(null);
  const legR = useRef<Group>(null);
  const ring = useRef<Group>(null);

  useFrame((_, delta) => {
    const t = bowlerElapsedS(clock, performance.now());
    bowlerPoseAt(t, delivery.releaseX, style, pose);

    if (body.current) body.current.position.z = pose.bodyZ;
    if (arm.current) arm.current.rotation.x = pose.armAngle;
    if (legL.current) legL.current.rotation.x = pose.legSwing;
    if (legR.current) legR.current.rotation.x = -pose.legSwing;
    if (ring.current) {
      ring.current.visible = t >= TELL_START_S && t < TELL_END_S;
      ring.current.rotation.y += ringDirection * TELL_SPIN_RAD_PER_S * Math.min(delta, 0.05);
    }
  });

  return (
    <group position={[delivery.releaseX - SHOULDER_OFFSET_X, 0, 0]}>
      <group ref={body} position={[0, 0, RUN_UP_START_Z]}>
        {/* Legs pivot at the hip. */}
        <group ref={legL} position={[-0.1, HIP_Y, 0]}>
          <mesh position={[0, -LEG_LENGTH / 2, 0]}>
            <boxGeometry args={[0.13, LEG_LENGTH, 0.15]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.8} />
          </mesh>
        </group>
        <group ref={legR} position={[0.1, HIP_Y, 0]}>
          <mesh position={[0, -LEG_LENGTH / 2, 0]}>
            <boxGeometry args={[0.13, LEG_LENGTH, 0.15]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.8} />
          </mesh>
        </group>

        {/* Torso and head. */}
        <mesh position={[0, (HIP_Y + SHOULDER_Y) / 2 + 0.03, 0]}>
          <boxGeometry args={[0.46, SHOULDER_Y - HIP_Y + 0.1, 0.24]} />
          <meshStandardMaterial color="#1e3a8a" roughness={0.7} />
        </mesh>
        <mesh position={[0, SHOULDER_Y + 0.27, 0]}>
          <sphereGeometry args={[0.11, 16, 12]} />
          <meshStandardMaterial color="#d9a066" roughness={0.6} />
        </mesh>

        {/* Non-bowling arm, held out in front for balance. */}
        <mesh position={[-SHOULDER_OFFSET_X - 0.05, SHOULDER_Y - 0.1, 0.3]} rotation={[Math.PI / 2.4, 0, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 0.6, 8]} />
          <meshStandardMaterial color="#1e3a8a" roughness={0.7} />
        </mesh>

        {/* Bowling arm: pivots at the shoulder, rotation.x is the arm angle. */}
        <group ref={arm} position={[SHOULDER_OFFSET_X, SHOULDER_Y, 0]}>
          <mesh position={[0, ARM_LENGTH / 2, 0]}>
            <cylinderGeometry args={[0.045, 0.04, ARM_LENGTH, 8]} />
            <meshStandardMaterial color="#d9a066" roughness={0.6} />
          </mesh>
          {(tell === 'LEG_BREAK' || tell === 'DOOSRA') && (
            <group ref={ring} position={[0, ARM_LENGTH, 0]} visible={false}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                {/* A partial arc, so the spin direction is visible. */}
                <torusGeometry args={[0.14, 0.012, 8, 24, Math.PI * 1.5]} />
                <meshBasicMaterial color={ringColor} />
              </mesh>
            </group>
          )}
        </group>
      </group>
    </group>
  );
};
