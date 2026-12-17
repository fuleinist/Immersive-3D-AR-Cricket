import React from 'react';
import {
  SIGHTSCREEN_HEIGHT,
  SIGHTSCREEN_WIDTH,
  SIGHTSCREEN_Z,
} from '../services/bowlerTimeline';

/**
 * Matte off-white sightscreen behind the bowler's arm. The crimson ball and the
 * release cue read against it instead of blending into the park backdrop.
 * One static mesh, no per-frame work.
 */
export const Sightscreen: React.FC = () => (
  <mesh position={[0, SIGHTSCREEN_HEIGHT / 2, SIGHTSCREEN_Z]}>
    <boxGeometry args={[SIGHTSCREEN_WIDTH, SIGHTSCREEN_HEIGHT, 0.1]} />
    <meshBasicMaterial color="#f1f5f9" toneMapped={false} />
  </mesh>
);
