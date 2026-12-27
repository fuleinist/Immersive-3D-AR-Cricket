import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useCylinder } from '@react-three/cannon';
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Group, Mesh, MeshStandardMaterial } from 'three';
import {
  STUMP_HEIGHT,
  STUMP_PLANE_Z,
  STUMP_RADIUS,
  STUMP_XS,
} from '../services/shotPhysics';
import {
  advanceImpact,
  isSettled,
  resetImpact,
  type StumpImpactState,
} from '../services/stumpImpact';
import {
  STUMP_BAND_COLOR,
  STUMP_BAND_END_V,
  STUMP_BAND_START_V,
  STUMP_BAND_TEXT_COLOR,
  STUMP_FINISH_HEIGHT,
  STUMP_FINISH_WIDTH,
  STUMP_GRAIN_LINES,
  STUMP_SPONSOR_TEXT,
  STUMP_WOOD_DARK,
  STUMP_WOOD_LIGHT,
  inSponsorBand,
  sponsorMarkU,
  stumpRoughness,
  woodGrainValue,
} from '../services/stumpsFinish';

interface StumpsProps {
  impact: StumpImpactState | null;
  /** Bumped when a new impact is resolved, so frame 0 shows the hit. */
  impactKey: number;
  resetTrigger: number;
}

const STUMP_ARGS: [number, number, number, number] = [
  STUMP_RADIUS,
  STUMP_RADIUS,
  STUMP_HEIGHT,
  8,
];

/** Rest centres of the two bails, used as the JSX starting transform. */
const BAIL_REST = [0, 1].map((j) => ({
  x: (STUMP_XS[j] + STUMP_XS[j + 1]) / 2,
  y: STUMP_HEIGHT,
  z: STUMP_PLANE_Z,
}));

/**
 * Two canvas maps for the stumps: a turned-wood albedo with vertical grain
 * strokes and a subtle broadcast sponsor band, plus a grayscale roughness map
 * driven by the same grain value. The grain math lives in the pure module
 * services/stumpsFinish.ts; this painter only lays pixels down.
 */
function paintStumpFinish() {
  const canvas = document.createElement('canvas');
  canvas.width = STUMP_FINISH_WIDTH;
  canvas.height = STUMP_FINISH_HEIGHT;
  const ctx = canvas.getContext('2d');
  const rough = document.createElement('canvas');
  rough.width = STUMP_FINISH_WIDTH;
  rough.height = STUMP_FINISH_HEIGHT;
  const rctx = rough.getContext('2d');
  if (!ctx || !rctx) return null;

  // Base coat: pale turned wood.
  ctx.fillStyle = STUMP_WOOD_LIGHT;
  ctx.fillRect(0, 0, STUMP_FINISH_WIDTH, STUMP_FINISH_HEIGHT);

  // Vertical grain strokes: each stroke samples the grain value down its
  // length, so the streaks darken and lighten like real lathe-turned wood.
  const SEGMENTS = 16;
  for (let i = 0; i < STUMP_GRAIN_LINES; i++) {
    const u = (i + 0.5) / STUMP_GRAIN_LINES;
    const x = Math.min(STUMP_FINISH_WIDTH - 1, Math.floor(u * STUMP_FINISH_WIDTH));
    for (let s = 0; s < SEGMENTS; s++) {
      const v = (s + 0.5) / SEGMENTS;
      const y0 = Math.floor((s / SEGMENTS) * STUMP_FINISH_HEIGHT);
      const y1 = Math.floor(((s + 1) / SEGMENTS) * STUMP_FINISH_HEIGHT);
      ctx.globalAlpha = 0.18 + 0.5 * woodGrainValue(u, v);
      ctx.fillStyle = STUMP_WOOD_DARK;
      ctx.fillRect(x, y0, 1, y1 - y0);
    }
  }
  ctx.globalAlpha = 1;

  // Sponsor band: every row inside the band range gets the broadcast blue.
  for (let y = 0; y < STUMP_FINISH_HEIGHT; y++) {
    const v = (y + 0.5) / STUMP_FINISH_HEIGHT;
    if (inSponsorBand(v)) {
      ctx.fillStyle = STUMP_BAND_COLOR;
      ctx.fillRect(0, y, STUMP_FINISH_WIDTH, 1);
    }
  }

  // Sponsor text: small and centred on each mark, inside the band.
  const marks = sponsorMarkU(2);
  if (marks.length > 0) {
    ctx.fillStyle = STUMP_BAND_TEXT_COLOR;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px sans-serif';
    const target = STUMP_FINISH_WIDTH * 0.42;
    const measured = ctx.measureText(STUMP_SPONSOR_TEXT).width;
    const size = Math.max(8, Math.floor((24 * target) / Math.max(1, measured)));
    ctx.font = `bold ${size}px sans-serif`;
    const bandMidV = (STUMP_BAND_START_V + STUMP_BAND_END_V) / 2;
    for (const u of marks) {
      ctx.fillText(STUMP_SPONSOR_TEXT, u * STUMP_FINISH_WIDTH, bandMidV * STUMP_FINISH_HEIGHT);
    }
  }

  // Roughness map: grayscale pixels from the same grain value.
  const image = rctx.createImageData(STUMP_FINISH_WIDTH, STUMP_FINISH_HEIGHT);
  for (let y = 0; y < STUMP_FINISH_HEIGHT; y++) {
    const v = (y + 0.5) / STUMP_FINISH_HEIGHT;
    for (let x = 0; x < STUMP_FINISH_WIDTH; x++) {
      const u = (x + 0.5) / STUMP_FINISH_WIDTH;
      const g = Math.round(stumpRoughness(u, v) * 255);
      const idx = (y * STUMP_FINISH_WIDTH + x) * 4;
      image.data[idx] = g;
      image.data[idx + 1] = g;
      image.data[idx + 2] = g;
      image.data[idx + 3] = 255;
    }
  }
  rctx.putImageData(image, 0, 0);

  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  const roughnessMap = new CanvasTexture(rough);
  roughnessMap.wrapS = RepeatWrapping;
  return { map, roughnessMap };
}

/**
 * The static colliders are kept exactly as they were: the ball still collides
 * with them, so a bowled dismissal is still detected by physics. What is new is
 * the visible layer, which is driven by the pure model in services/stumpImpact.ts
 * rather than by the physics bodies. Nothing here reads the clock or Math.random;
 * the state is the only source of truth, so the harness can reproduce it.
 */
export const Stumps: React.FC<StumpsProps> = ({ impact, impactKey, resetTrigger }) => {
  // Painted once per mount: the wood finish never changes during play.
  const finish = useMemo(() => paintStumpFinish(), []);

  useEffect(() => {
    return () => {
      finish?.map.dispose();
      finish?.roughnessMap.dispose();
    };
  }, [finish]);

  // Invisible static colliders, one per stump. They keep the existing
  // ball-versus-stump collision.
  const [collider0] = useCylinder(() => ({
    name: 'stump',
    args: STUMP_ARGS,
    position: [STUMP_XS[0], STUMP_HEIGHT / 2, STUMP_PLANE_Z],
    type: 'Static',
  }));
  const [collider1] = useCylinder(() => ({
    name: 'stump',
    args: STUMP_ARGS,
    position: [STUMP_XS[1], STUMP_HEIGHT / 2, STUMP_PLANE_Z],
    type: 'Static',
  }));
  const [collider2] = useCylinder(() => ({
    name: 'stump',
    args: STUMP_ARGS,
    position: [STUMP_XS[2], STUMP_HEIGHT / 2, STUMP_PLANE_Z],
    type: 'Static',
  }));

  const colliders = [collider0, collider1, collider2];

  const stumpRefs = useRef<(Group | null)[]>([null, null, null]);
  const bailRefs = useRef<(Mesh | null)[]>([null, null]);

  /** Copy the model state into the meshes. Called every frame and on any event. */
  const applyState = (state: StumpImpactState) => {
    for (let i = 0; i < state.stumps.length; i++) {
      const body = state.stumps[i];
      const node = stumpRefs.current[i];
      if (!node) continue;
      node.position.set(body.position.x, body.position.y, body.position.z);
      node.rotation.set(body.angle, 0, 0);
    }

    for (let j = 0; j < state.bails.length; j++) {
      const body = state.bails[j];
      const node = bailRefs.current[j];
      if (!node) continue;
      node.position.set(body.position.x, body.position.y, body.position.z);
      node.rotation.set(0, 0, body.angle);

      const material = node.material as MeshStandardMaterial;
      material.emissiveIntensity = state.zing && state.elapsed < 1.2 ? 3.5 : 0;
    }
  };

  useEffect(() => {
    if (!impact) return;
    applyState(impact);
  }, [impactKey]);

  useEffect(() => {
    if (!impact) return;
    resetImpact(impact);
    applyState(impact);
  }, [resetTrigger]);

  useFrame((_, delta) => {
    if (!impact || isSettled(impact)) return;
    advanceImpact(impact, Math.min(delta, 0.05));
    applyState(impact);
  });

  return (
    <group>
      {colliders.map((ref, index) => (
        <mesh key={`collider-${index}`} ref={ref as any} name="stump" visible={false} />
      ))}

      {STUMP_XS.map((x, index) => (
        <group
          key={`stump-${index}`}
          ref={(node) => {
            stumpRefs.current[index] = node;
          }}
          position={[x, 0, STUMP_PLANE_Z]}
          rotation={[0, 0, 0]}
        >
          <mesh name="stump" position={[0, STUMP_HEIGHT / 2, 0]} castShadow>
            <cylinderGeometry args={STUMP_ARGS} />
            <meshStandardMaterial
              color="white"
              map={finish?.map}
              roughnessMap={finish?.roughnessMap}
              roughness={1}
              metalness={0}
            />
          </mesh>
        </group>
      ))}

      {BAIL_REST.map((rest, index) => (
        <mesh
          key={`bail-${index}`}
          ref={(node) => {
            bailRefs.current[index] = node;
          }}
          name="bail"
          position={[rest.x, rest.y, rest.z]}
          rotation={[0, 0, 0]}
        >
          <boxGeometry args={[STUMP_XS[index + 1] - STUMP_XS[index] + 2 * STUMP_RADIUS, 0.02, 0.02]} />
          <meshStandardMaterial color="#cc0000" emissive="#ff1e1e" emissiveIntensity={0} />
        </mesh>
      ))}
    </group>
  );
};
