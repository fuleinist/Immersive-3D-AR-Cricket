import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BatFrameState, CREASE_Z } from '../services/shotPhysics';
import { GUARD_ZONE_HALF_X, bladeInGuard } from '../services/creaseCalibration';

interface CreaseGuardZoneProps {
  batFrame: React.MutableRefObject<BatFrameState>;
}

const AMBER = new THREE.Color('#f59e0b');
const EMERALD = new THREE.Color('#10b981');
const ZONE_DEPTH = 0.7;

/**
 * Diegetic crease guard target for the calibration screen: a strip on the
 * turf at the crease, centred on the middle stump. Amber while the bat blade
 * is outside the guard corridor, emerald once it is inside.
 */
export const CreaseGuardZone: React.FC<CreaseGuardZoneProps> = ({ batFrame }) => {
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(() => {
    const mat = matRef.current;
    if (!mat) return;
    const { gripWorld, toeWorld } = batFrame.current.sample;
    mat.color.copy(bladeInGuard(gripWorld.x, toeWorld.x) ? EMERALD : AMBER);
  });

  return (
    <mesh position={[0, 0.015, CREASE_Z]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[GUARD_ZONE_HALF_X * 2, ZONE_DEPTH]} />
      <meshBasicMaterial ref={matRef} color="#f59e0b" transparent opacity={0.55} depthWrite={false} />
    </mesh>
  );
};
