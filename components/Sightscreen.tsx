import React, { useEffect, useMemo } from 'react';
import {
  SIGHTSCREEN_HEIGHT,
  SIGHTSCREEN_WIDTH,
  SIGHTSCREEN_Z,
} from '../services/bowlerTimeline';
import {
  SIGHTS_FRAME_HEIGHT_M,
  SLAT_LINE_ALPHA,
  SLAT_LINE_COLOR,
  SLAT_ROW_COUNT,
  SLAT_TEXTURE_HEIGHT,
  SLAT_TEXTURE_WIDTH,
  TRUSS_DEPTH_M,
  TRUSS_METAL_COLOR,
  TRUSS_METALNESS,
  TRUSS_ROUGHNESS,
  slatRows,
  trussBars,
} from '../services/sightscreenFrame';
import { CanvasTexture, SRGBColorSpace } from 'three';

/**
 * Matte off-white sightscreen behind the bowler's arm. The crimson ball and
 * the release cue read against it instead of blending into the park backdrop.
 * The panel carries a canvas-painted slat texture and a metallic truss frame;
 * static meshes only, no per-frame work.
 */

/** Paint the slat panel texture; null when no 2D context is available. */
function paintPanel(): CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = SLAT_TEXTURE_WIDTH;
  canvas.height = SLAT_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  // Base coat: the same matte off-white the ball used to read against.
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, SLAT_TEXTURE_WIDTH, SLAT_TEXTURE_HEIGHT);
  // One faint slat line per row, bottom to top.
  for (const y of slatRows(SLAT_ROW_COUNT)) {
    const py = (0.5 - y / SIGHTS_FRAME_HEIGHT_M) * SLAT_TEXTURE_HEIGHT;
    ctx.globalAlpha = SLAT_LINE_ALPHA;
    ctx.fillStyle = SLAT_LINE_COLOR;
    ctx.fillRect(0, py - 1, SLAT_TEXTURE_WIDTH, 2);
  }
  ctx.globalAlpha = 1;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export const Sightscreen: React.FC = () => {
  const panelMap = useMemo(() => paintPanel(), []);
  useEffect(() => () => panelMap?.dispose(), [panelMap]);

  return (
    <group name="sightscreen">
      {/* Panel box: the flat screen the ball reads against. */}
      <mesh position={[0, SIGHTSCREEN_HEIGHT / 2, SIGHTSCREEN_Z]}>
        <boxGeometry args={[SIGHTSCREEN_WIDTH, SIGHTSCREEN_HEIGHT, 0.1]} />
        <meshBasicMaterial map={panelMap} color={panelMap ? 'white' : '#f1f5f9'} toneMapped={false} />
      </mesh>
      {/* Truss border: four metallic bars slightly in front of the panel. */}
      {trussBars().map((bar, index) => (
        <mesh key={index} position={[bar.x, bar.y + SIGHTS_FRAME_HEIGHT_M / 2, SIGHTSCREEN_Z + 0.06]}>
          <boxGeometry args={[bar.widthM, bar.heightM, TRUSS_DEPTH_M]} />
          <meshStandardMaterial color={TRUSS_METAL_COLOR} metalness={TRUSS_METALNESS} roughness={TRUSS_ROUGHNESS} />
        </mesh>
      ))}
    </group>
  );
};
