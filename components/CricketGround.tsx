import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CanvasTexture, DoubleSide, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import { CREASE_Z } from '../services/shotPhysics';
import {
  BOUNDARY_RADIUS,
  PITCH_LENGTH,
  PITCH_WIDTH,
  THIRTY_YARD_RADIUS,
  creaseLines,
} from '../services/groundLayout';
import { INNER_CIRCLE_TINT, TURF_BAND_COLOR, TURF_BASE_COLOR, innerCircleRadiiPx, mownBandAt, turfRoughnessAt } from '../services/outfieldFinish';
import {
  LED_BOARD_COUNT,
  LED_BOARD_HEIGHT_M,
  LED_EMISSIVE_BASE,
  LED_RING_BOTTOM_Y_M,
  LED_RING_RADIUS_M,
  ledBoardColor,
  ledPulse,
  ledScrollOffset,
  ropeBraidColor,
  ROPE_BRAID_COLORS,
  ROPE_BRAID_TWISTS,
} from '../services/boundaryPresentation';
import {
  CHALK_BASE_COLOR,
  CHALK_SPECKLE_COLOR,
  CHALK_TEXTURE_HEIGHT,
  CHALK_TEXTURE_WIDTH,
  chalkSpeckles,
  pitchWearPatches,
  wearAlpha,
} from '../services/pitchWear';

const CREASE_LINES = creaseLines();
const TURF_SEGMENTS = 72;
const RING_SEGMENTS = 96;
const RING_HALF_WIDTH = 0.075;
const ROPE_TUBE_RADIUS = 0.08;
const ROPE_RADIAL_SEGMENTS = 12;
const ROPE_TUBULAR_SEGMENTS = 96;

function surfaceMap(turf: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = turf ? 512 : 128;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = turf ? TURF_BASE_COLOR : '#c8b07a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (turf) {
    // Mown stripes, painted row by row so the albedo and the roughness map
    // share one source of truth (mownBandAt).
    ctx.fillStyle = TURF_BAND_COLOR;
    for (let row = 0; row < canvas.height; row++) {
      if (mownBandAt(row / canvas.height)) {
        ctx.fillRect(0, row, canvas.width, 1);
      }
    }
    // Subtle white tint inside the 30-yard circle.
    const { rx, ry } = innerCircleRadiiPx(canvas.width, canvas.height);
    ctx.save();
    ctx.fillStyle = INNER_CIRCLE_TINT;
    ctx.beginPath();
    ctx.ellipse(canvas.width / 2, canvas.height / 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // The live batter takes guard near world zero, not at the decorative end line.
    ctx.translate(canvas.width / 2, canvas.height * (0.5 + CREASE_Z / PITCH_LENGTH));
    ctx.scale(canvas.width / PITCH_WIDTH, canvas.height / PITCH_LENGTH);
    const wear = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.25);
    wear.addColorStop(0, '#f6e4bf99');
    wear.addColorStop(1, '#f6e4bf00');
    ctx.fillStyle = wear;
    ctx.fillRect(-1.25, -1.25, 2.5, 2.5);
    ctx.fillStyle = '#80553436';
    for (let i = 0; i < 160; i++) {
      ctx.fillRect(Math.sin(i * 43) * i / 180, Math.cos(i * 19) * i / 240, 0.08, 0.025);
    }
    // Footmark wear patches at both creases plus the bowler run-up marks.
    for (const patch of pitchWearPatches()) {
      ctx.save();
      ctx.translate(patch.x, patch.z - CREASE_Z);
      ctx.scale(patch.radiusX, patch.radiusZ);
      const patchWear = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      patchWear.addColorStop(0, `rgba(107, 74, 48, ${wearAlpha(patch.strength, 0) * 0.55})`);
      patchWear.addColorStop(1, 'rgba(107, 74, 48, 0)');
      ctx.fillStyle = patchWear;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return map;
}

/** Roughness counterpart of the mown albedo stripes: one grey row per turf
 * row, mown bands slightly shinier than the base. A data map, so no colour
 * space is set on the texture. */
function paintTurfRoughness(): CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const rows = 256;
  for (let row = 0; row < rows; row++) {
    const g = Math.round(turfRoughnessAt(row / (rows - 1)) * 255);
    ctx.fillStyle = `rgb(${g}, ${g}, ${g})`;
    ctx.fillRect(0, row, 64, 1);
  }
  return new CanvasTexture(canvas);
}

/**
 * Braided boundary rope texture: diagonal bands alternating the two rope
 * colours so the pattern repeats with ROPE_BRAID_TWISTS twists per tile.
 */
function paintRopeBraid(): CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = ROPE_BRAID_COLORS[0];
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Diagonal braid bands along x; the slant is a whole number of colour
  // periods so the tile stays seamless under RepeatWrapping.
  const bandWidth = canvas.width / ROPE_BRAID_TWISTS;
  const slant = bandWidth * 2;
  for (let i = -2; i <= ROPE_BRAID_TWISTS + 1; i++) {
    ctx.fillStyle = ropeBraidColor(i / ROPE_BRAID_TWISTS);
    const x = i * bandWidth;
    ctx.beginPath();
    ctx.moveTo(x + slant, 0);
    ctx.lineTo(x + bandWidth + slant, 0);
    ctx.lineTo(x + bandWidth, canvas.height);
    ctx.lineTo(x, canvas.height);
    ctx.closePath();
    ctx.fill();
  }
  const map = new CanvasTexture(canvas);
  map.wrapS = RepeatWrapping;
  map.repeat.set(8, 1);
  map.colorSpace = SRGBColorSpace;
  return map;
}

/** LED advertising strip texture: one palette-coloured block per board plus a
 *  lighter inner bar suggesting scrolling lettering. */
function paintLedStrip(): CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = LED_BOARD_COUNT * 16;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const boardWidth = canvas.width / LED_BOARD_COUNT;
  for (let i = 0; i < LED_BOARD_COUNT; i++) {
    const x = i * boardWidth;
    ctx.fillStyle = ledBoardColor(i);
    ctx.fillRect(x, 0, boardWidth, canvas.height);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(x + boardWidth * 0.2, canvas.height * 0.35, boardWidth * 0.6, canvas.height * 0.3);
  }
  const map = new CanvasTexture(canvas);
  map.wrapS = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  return map;
}

/** Chalk crease texture: an off-white base with deterministic speck grains so
 *  the crease lines read as worn chalk instead of flat white. */
function paintChalk(): CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = CHALK_TEXTURE_WIDTH;
  canvas.height = CHALK_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = CHALK_BASE_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const speck of chalkSpeckles(48)) {
    ctx.globalAlpha = speck.alpha;
    ctx.fillStyle = CHALK_SPECKLE_COLOR;
    ctx.beginPath();
    ctx.arc(speck.u * CHALK_TEXTURE_WIDTH, speck.v * CHALK_TEXTURE_HEIGHT, speck.radius * CHALK_TEXTURE_HEIGHT, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const map = new CanvasTexture(canvas);
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  return map;
}

/**
 * Visual-only cricket ground: 65 m turf oval, 20.12 m x 3.05 m pitch strip,
 * white crease lines, 30-yard fielding circle, and 65 m boundary rope.
 *
 * All geometry is static with zero per-frame allocations (8 draw calls total).
 * The cannon physics ground plane lives separately in Scene.tsx.
 */
export const CricketGround: React.FC = () => {
  const [turf, clay] = useMemo(() => new URLSearchParams(location.search).get('surface') === 'off'
    ? [null, null] : [surfaceMap(true), surfaceMap(false)], []);
  const turfRough = useMemo(() => paintTurfRoughness(), []);
  const [ropeMap, ledMap] = useMemo(() => [paintRopeBraid(), paintLedStrip()], []);
  const chalkMap = useMemo(() => paintChalk(), []);
  useEffect(() => () => { turf?.dispose(); clay?.dispose(); turfRough?.dispose(); ropeMap?.dispose(); ledMap?.dispose(); chalkMap?.dispose(); }, [turf, clay, turfRough, ropeMap, ledMap, chalkMap]);
  const ledMaterial = useRef<MeshStandardMaterial>(null);
  useFrame((state) => {
    if (ledMap) ledMap.offset.x = ledScrollOffset(state.clock.elapsedTime);
    if (ledMaterial.current) ledMaterial.current.emissiveIntensity = LED_EMISSIVE_BASE * ledPulse(state.clock.elapsedTime);
  });
  return (
    <group name="cricket-ground">
      {/* 65 m oval/round turf */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <circleGeometry args={[BOUNDARY_RADIUS, TURF_SEGMENTS]} />
        <meshStandardMaterial map={turf} color={turf ? 'white' : TURF_BASE_COLOR} roughnessMap={turfRough} roughness={1} metalness={0} />
      </mesh>

      {/* 20.12 m x 3.05 m pitch strip along z, sitting just above turf */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]} receiveShadow>
        <planeGeometry args={[PITCH_WIDTH, PITCH_LENGTH]} />
        <meshStandardMaterial map={clay} color={clay ? 'white' : '#c8b07a'} roughness={0.95} metalness={0} />
      </mesh>

      {/* White bowling and popping creases at both ends */}
      {CREASE_LINES.map((line, index) => (
        <mesh
          key={`crease-${index}`}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[line.x, 0.01, line.z]}
        >
          <planeGeometry args={[line.width, line.depth]} />
          <meshStandardMaterial map={chalkMap} color={chalkMap ? 'white' : '#f5f5f5'} roughness={0.6} metalness={0} />
        </mesh>
      ))}

      {/* 30-yard fielding circle */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <ringGeometry
          args={[
            THIRTY_YARD_RADIUS - RING_HALF_WIDTH,
            THIRTY_YARD_RADIUS + RING_HALF_WIDTH,
            RING_SEGMENTS,
          ]}
        />
        <meshStandardMaterial color="#f0f0f0" roughness={0.7} metalness={0} />
      </mesh>

      {/* 65 m boundary rope */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, ROPE_TUBE_RADIUS, 0]}>
        <torusGeometry
          args={[
            BOUNDARY_RADIUS,
            ROPE_TUBE_RADIUS,
            ROPE_RADIAL_SEGMENTS,
            ROPE_TUBULAR_SEGMENTS,
          ]}
        />
        <meshStandardMaterial map={ropeMap} color="#f5f5f5" roughness={0.7} metalness={0} />
      </mesh>

      {/* LED advertising perimeter ring */}
      <mesh name="led-boundary" position={[0, LED_RING_BOTTOM_Y_M + LED_BOARD_HEIGHT_M / 2, 0]}>
        <cylinderGeometry args={[LED_RING_RADIUS_M, LED_RING_RADIUS_M, LED_BOARD_HEIGHT_M, 96, 1, true]} />
        <meshStandardMaterial ref={ledMaterial} map={ledMap} emissive="#ffffff" emissiveMap={ledMap} emissiveIntensity={LED_EMISSIVE_BASE} side={DoubleSide} roughness={0.4} metalness={0} />
      </mesh>
    </group>
  );
};
