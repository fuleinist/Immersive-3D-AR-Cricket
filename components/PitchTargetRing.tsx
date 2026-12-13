import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Mesh, MeshBasicMaterial } from 'three';
import {
  BowlerClock,
  RELEASE_Y,
  RELEASE_Z,
  bowlerElapsedS,
  createBouncePoint,
  createPitchRingState,
  pitchLengthAt,
  pitchRingStateAt,
  predictBouncePoint,
} from '../services/bowlerTimeline';
import type { DeliveryScript } from '../types';

const RING_INNER = 0.18;
const RING_OUTER = 0.25;
const AMBER = '#f59e0b';
const CYAN = '#22d3ee';

interface PitchTargetRingProps {
  clock: BowlerClock;
  delivery: DeliveryScript;
}

/**
 * EASY mode only: a ground ring where the ball will first pitch. It fades in as
 * the bowler gathers, then shrinks until the ball lands. Amber means a full
 * length, cyan a good length. The position comes from predictBouncePoint(), the
 * closed form of the flight Ball.tsx runs.
 */
export const PitchTargetRing: React.FC<PitchTargetRingProps> = ({ clock, delivery }) => {
  const bounce = useMemo(
    () => predictBouncePoint(
      { x: delivery.releaseX, y: RELEASE_Y, z: RELEASE_Z },
      { x: delivery.line, y: delivery.dip, z: delivery.pace },
      delivery.swing,
      createBouncePoint(),
    ),
    [delivery],
  );
  const color = pitchLengthAt(bounce.z) === 'FULL' ? AMBER : CYAN;
  const state = useMemo(createPitchRingState, []);

  const mesh = useRef<Mesh>(null);
  const material = useRef<MeshBasicMaterial>(null);

  useFrame(() => {
    const ring = mesh.current;
    if (!ring || !material.current) return;
    pitchRingStateAt(bowlerElapsedS(clock, performance.now()), bounce.t, state);
    ring.visible = state.visible;
    material.current.opacity = state.opacity;
    ring.scale.setScalar(state.scale);
  });

  return (
    <mesh ref={mesh} position={[bounce.x, 0.012, bounce.z]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
      <ringGeometry args={[RING_INNER, RING_OUTER, 32]} />
      <meshBasicMaterial ref={material} color={color} transparent opacity={0} depthWrite={false} />
    </mesh>
  );
};
