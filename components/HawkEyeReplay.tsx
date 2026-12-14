import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  DoubleSide,
  Mesh,
  Quaternion,
  TubeGeometry,
  Vector3,
} from 'three';
import { BAT_BLADE_FRACTION, STUMP_PLANE_Z, SWEET_SPOT_U } from '../services/shotPhysics';
import {
  CALLOUT_COLORS,
  CALLOUT_FONT_PX,
  replayCallouts,
  type ReplaySnapshot,
} from '../services/replayRecorder';

interface HawkEyeReplayProps {
  snapshot: ReplaySnapshot;
  /** Leave the space above the grip clear for the optional animated coach. */
  coachSize?: number;
  /** +1 right-hander (leg side is +x), -1 left-hander. Only used for pill wording. */
  legSign: number;
}

const SKY = '#38bdf8';
const AMBER = '#f59e0b';
const RIBBON_GOLD = '#facc15';
const GHOST_GREEN = '#34d399';
const TUBE_RADIUS = 0.016;

/** Points from a flat xyz array, [from, to] inclusive. */
const pointsFrom = (xyz: Float32Array, from: number, to: number): Vector3[] => {
  const points: Vector3[] = [];
  for (let i = from; i <= to; i += 1) points.push(new Vector3(xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]));
  return points;
};

/** A smooth tube through the points, or null when there are too few to draw. */
const tubeThrough = (points: Vector3[]): TubeGeometry | null => {
  if (points.length < 2) return null;
  const curve = new CatmullRomCurve3(points, false, 'centripetal');
  return new TubeGeometry(curve, Math.max(8, points.length * 3), TUBE_RADIUS, 8, false);
};

/**
 * Post-ball Hawk-Eye replay (issue #16), drawn from a frozen ReplaySnapshot:
 *   - the ball's real path: sky blue in the air, a pulsing disc at the bounce,
 *     amber after the bounce (where the seam or spin bit), dotted on to the stumps;
 *   - the player's bat: a translucent gold ribbon swept by the blade and a bright
 *     line for the sweet spot's path;
 *   - the ideal bat as a translucent emerald ghost on the ball's path;
 *   - callout pills (EARLY / LATE / line / SWEET SPOT) in fixed 28 px type.
 * Everything is built once per snapshot; the only per-frame work is the bounce pulse.
 */
export const HawkEyeReplay: React.FC<HawkEyeReplayProps> = ({ snapshot, legSign, coachSize }) => {
  const { ballPath, ballPoints, bounce, projection, projectionPoints, blades, bladePoints, ghost, diagnostics } = snapshot;

  const tubes = useMemo(() => {
    const split = bounce ? bounce.index : ballPoints - 1;
    return {
      air: tubeThrough(pointsFrom(ballPath, 0, split)),
      ground: bounce ? tubeThrough(pointsFrom(ballPath, bounce.index, ballPoints - 1)) : null,
    };
  }, [ballPath, ballPoints, bounce]);

  const ribbon = useMemo(() => {
    if (bladePoints < 2) return null;
    const geo = new BufferGeometry();
    const positions = new Float32Array(bladePoints * 2 * 3);
    for (let i = 0; i < bladePoints; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        positions[i * 6 + k] = blades[i * 6 + k]; // grip
        positions[i * 6 + 3 + k] = blades[i * 6 + 3 + k]; // toe
      }
    }
    const index: number[] = [];
    for (let i = 0; i < bladePoints - 1; i += 1) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setIndex(index);
    return geo;
  }, [blades, bladePoints]);

  const sweetPath = useMemo(() => {
    if (bladePoints < 2) return null;
    const points: Vector3[] = [];
    for (let i = 0; i < bladePoints; i += 1) {
      const o = i * 6;
      points.push(new Vector3(
        blades[o] + SWEET_SPOT_U * (blades[o + 3] - blades[o]),
        blades[o + 1] + SWEET_SPOT_U * (blades[o + 4] - blades[o + 1]),
        blades[o + 2] + SWEET_SPOT_U * (blades[o + 5] - blades[o + 2]),
      ));
    }
    return tubeThrough(points);
  }, [blades, bladePoints]);

  const ghostQuat = useMemo(() => new Quaternion(ghost.qx, ghost.qy, ghost.qz, ghost.qw), [ghost]);
  const callouts = useMemo(() => replayCallouts(diagnostics, legSign), [diagnostics, legSign]);

  // The only per-frame work: a gentle pulse on the bounce disc.
  const discRef = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const disc = discRef.current;
    if (!disc) return;
    const s = 1 + 0.25 * Math.sin(clock.elapsedTime * 6);
    disc.scale.set(s, s, s);
  });

  const size = ghost.bladeLength / BAT_BLADE_FRACTION;
  const calloutY = coachSize ? ghost.gripY + 1.4 * coachSize : ghost.sweetY + 0.75;
  const projectionDots: Vector3[] = useMemo(() => pointsFrom(projection, 0, projectionPoints - 1), [projection, projectionPoints]);
  const last = ballPoints > 0 ? [ballPath[(ballPoints - 1) * 3], ballPath[(ballPoints - 1) * 3 + 1], ballPath[(ballPoints - 1) * 3 + 2]] as const : null;

  return (
    <group name="hawk-eye-replay">
      {tubes.air && (
        <mesh geometry={tubes.air}>
          <meshBasicMaterial color={SKY} />
        </mesh>
      )}
      {tubes.ground && (
        <mesh geometry={tubes.ground}>
          <meshBasicMaterial color={AMBER} />
        </mesh>
      )}
      {last && (
        <mesh position={[last[0], last[1], last[2]]}>
          <sphereGeometry args={[0.05, 16, 16]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      )}

      {bounce && (
        <mesh ref={discRef} position={[bounce.x, 0.02, bounce.z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.1, 0.18, 32]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.95} side={DoubleSide} depthWrite={false} />
        </mesh>
      )}

      {projectionDots.map((p, i) => (
        <mesh key={i} position={p}>
          <sphereGeometry args={[0.025, 8, 8]} />
          <meshBasicMaterial color={AMBER} />
        </mesh>
      ))}
      {snapshot.stumpX !== 0 || snapshot.stumpY !== 0 ? (
        <mesh position={[snapshot.stumpX, snapshot.stumpY, STUMP_PLANE_Z]}>
          <torusGeometry args={[0.07, 0.015, 8, 24]} />
          <meshBasicMaterial color={snapshot.wouldHitStumps ? '#ef4444' : '#e5e7eb'} />
        </mesh>
      ) : null}

      {ribbon && (
        <mesh geometry={ribbon}>
          <meshBasicMaterial color={RIBBON_GOLD} transparent opacity={0.4} side={DoubleSide} depthWrite={false} />
        </mesh>
      )}
      {sweetPath && (
        <mesh geometry={sweetPath}>
          <meshBasicMaterial color="#fde047" />
        </mesh>
      )}

      {ghost.valid && (
        <>
          <group position={[ghost.gripX, ghost.gripY, ghost.gripZ]} quaternion={ghostQuat}>
            <mesh position={[0, 0.4 * size, 0]}>
              <boxGeometry args={[0.13 * size, 0.8 * size, 0.08 * size]} />
              <meshStandardMaterial color={GHOST_GREEN} emissive={GHOST_GREEN} emissiveIntensity={0.6} transparent opacity={0.5} depthWrite={false} />
            </mesh>
            <mesh position={[0, -0.15 * size, 0]}>
              <cylinderGeometry args={[0.025 * size, 0.025 * size, 0.35 * size, 12]} />
              <meshStandardMaterial color={GHOST_GREEN} emissive={GHOST_GREEN} emissiveIntensity={0.6} transparent opacity={0.5} depthWrite={false} />
            </mesh>
          </group>
          <mesh position={[ghost.sweetX, ghost.sweetY, ghost.sweetZ]}>
            <sphereGeometry args={[0.04, 16, 16]} />
            <meshBasicMaterial color="#ecfdf5" />
          </mesh>
          {callouts.length > 0 && (
            <Html position={[ghost.sweetX, calloutY, ghost.sweetZ]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
              <div role="status" aria-label="Hawk-Eye swing analysis" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                {callouts.map((c) => (
                  <div
                    key={c.text}
                    style={{
                      background: CALLOUT_COLORS[c.tone].bg,
                      color: CALLOUT_COLORS[c.tone].fg,
                      fontSize: CALLOUT_FONT_PX,
                      lineHeight: 1.1,
                      fontWeight: 800,
                      letterSpacing: '0.02em',
                      padding: '8px 18px',
                      minHeight: 44,
                      display: 'flex',
                      alignItems: 'center',
                      borderRadius: 999,
                      whiteSpace: 'nowrap',
                      boxShadow: '0 4px 18px rgba(0,0,0,0.45)',
                      border: '2px solid rgba(0,0,0,0.35)',
                    }}
                  >
                    {c.text}
                  </div>
                ))}
              </div>
            </Html>
          )}
        </>
      )}
    </group>
  );
};
