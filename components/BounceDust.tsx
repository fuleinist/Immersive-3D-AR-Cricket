import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from 'three';
import {
  BOUNCE_DUST_MS,
  BOUNCE_DUST_PARTICLES,
  BOUNCE_SKID_MS,
  BOUNCE_SKID_WIDTH_M,
  bounceDustStrength,
  createDustParticle,
  dustParticle,
  skidDecalLength,
  skidDecalOpacity,
  type BounceImpact,
} from '../services/pitchDust';

/** Opacity of the dust material at full strength; scaled by the particle opacity. */
const DUST_OPACITY = 0.85;

interface BounceDustProps {
  /** Bounce event written by Scene on the first pitch contact; null when idle. */
  bounceRef: React.MutableRefObject<BounceImpact | null>;
}

/**
 * Bounce feedback (issue #38 Phase 5): an instanced pitch dust puff and a faint
 * turf skid decal at the first-ball bounce point, both scaled by the downward
 * impact speed and read from the pure models in services/pitchDust.ts.
 * Nothing is allocated per frame.
 */
export const BounceDust: React.FC<BounceDustProps> = ({ bounceRef }) => {
  const dustRef = useRef<InstancedMesh>(null);
  const skidRef = useRef<Mesh>(null);
  const skidMatRef = useRef<MeshBasicMaterial>(null);
  const dustMatRef = useRef<MeshBasicMaterial>(null);
  const matrix = useMemo(() => new Matrix4(), []);
  const particle = useMemo(() => createDustParticle(), []);
  const reduceMotion = useMemo(
    () => typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  useFrame(() => {
    const dust = dustRef.current;
    const skid = skidRef.current;
    const skidMat = skidMatRef.current;
    const dustMat = dustMatRef.current;
    if (!dust || !skid || !skidMat || !dustMat) return;

    const impact = bounceRef.current;
    if (!impact) {
      dust.visible = false;
      skid.visible = false;
      return;
    }

    const elapsed = performance.now() - impact.startMs;
    const strength = bounceDustStrength(impact.speed);
    if (strength <= 0 || elapsed >= BOUNCE_SKID_MS) {
      dust.visible = false;
      skid.visible = false;
      bounceRef.current = null;
      return;
    }

    // Turf skid decal: a faint elongated patch trailing back along -z from the
    // contact point, fading across BOUNCE_SKID_MS.
    const length = skidDecalLength(impact.speed);
    const opacity = skidDecalOpacity(impact.speed, elapsed);
    skid.visible = length > 0 && opacity > 0;
    if (skid.visible) {
      skid.position.set(impact.x, 0.011, impact.z - length / 2);
      skid.scale.set(BOUNCE_SKID_WIDTH_M, length, 1);
      skidMat.opacity = opacity;
    }

    // Dust puff: BOUNCE_DUST_PARTICLES instanced octahedra. Under
    // prefers-reduced-motion only the decal is drawn.
    const dustLive = !reduceMotion && elapsed < BOUNCE_DUST_MS;
    dust.visible = dustLive;
    if (!dustLive) return;
    let dustOpacity = 0;
    for (let i = 0; i < BOUNCE_DUST_PARTICLES; i++) {
      if (dustParticle(i, strength, elapsed, particle)) {
        dustOpacity = Math.max(dustOpacity, particle.opacity);
        matrix.makeScale(particle.size, particle.size, particle.size);
        matrix.setPosition(impact.x + particle.x, particle.y, impact.z + particle.z);
      } else {
        matrix.makeScale(0, 0, 0);
        matrix.setPosition(0, -100, 0);
      }
      dust.setMatrixAt(i, matrix);
    }
    dustMat.opacity = DUST_OPACITY * dustOpacity;
    dust.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={dustRef} args={[undefined, undefined, BOUNCE_DUST_PARTICLES]} visible={false} frustumCulled={false}>
        <octahedronGeometry args={[1, 0]} />
        <meshBasicMaterial ref={dustMatRef} color="#e7d5ad" transparent opacity={DUST_OPACITY} depthWrite={false} />
      </instancedMesh>
      <mesh ref={skidRef} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial ref={skidMatRef} color="#6f5636" transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
};