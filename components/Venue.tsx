import React, { useEffect, useMemo } from 'react';
import { BackSide, CanvasTexture, SRGBColorSpace } from 'three';
import { BOUNDARY_RADIUS } from '../services/groundLayout';
import { lightingFor, type LightingPresetId, type SkyGradient } from '../services/lightingPresets';

// One cutout per landmark. All detail is painted once, including the clock.
function paint(kind: 'pavilion' | 'stand' | 'sky', sky?: SkyGradient) {
  const canvas = document.createElement('canvas');
  canvas.width = kind === 'sky' ? 2 : 768;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (kind === 'sky') {
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, sky?.top ?? '#4f86c6');
    gradient.addColorStop(0.5, sky?.mid ?? '#a7c4dc');
    gradient.addColorStop(1, sky?.bottom ?? '#e8f1f8');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2, 256);
  } else {
    const clock = kind === 'pavilion';
    ctx.fillStyle = '#23464a';
    ctx.fillRect(0, 126, 768, 130);
    ctx.fillStyle = '#143039';
    ctx.beginPath();
    ctx.moveTo(0, 138);
    ctx.lineTo(clock ? 176 : 0, clock ? 60 : 108);
    ctx.lineTo(768, clock ? 110 : 18);
    ctx.lineTo(768, 138);
    ctx.fill();
    ctx.fillStyle = '#c4ad7b';
    for (let x = 16; x < 750; x += 36) {
      ctx.fillRect(x, 152, 26, 12);
      ctx.fillRect(x, 190, 26, 12);
    }
    if (clock) {
      ctx.fillStyle = '#143039';
      ctx.fillRect(295, 8, 108, 142);
      ctx.fillStyle = '#eadabb';
      ctx.beginPath();
      ctx.arc(349, 66, 42, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#143039';
      ctx.fillRect(346, 38, 6, 31);
      ctx.fillRect(349, 63, 20, 6);
    }
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return map;
}

function Landmark({ side }: { side: -1 | 1 }) {
  const map = useMemo(() => paint(side < 0 ? 'pavilion' : 'stand'), [side]);
  useEffect(() => () => map?.dispose(), [map]);
  // Tangent to the outer ring; the nearest edge is >20° off the release axis.
  const angle = side * 0.62;
  const r = BOUNDARY_RADIUS + 9;
  return map && (
    <mesh position={[r * Math.sin(angle), 5, -r * Math.cos(angle)]} rotation={[0, -angle, 0]}>
      <planeGeometry args={[30, 10]} />
      <meshBasicMaterial map={map} alphaTest={0.5} toneMapped={false} />
    </mesh>
  );
}

export function Venue({ lighting = 'daylight', shadowMapSize = 1024 }: { lighting?: LightingPresetId; shadowMapSize?: number }) {
  const rig = lightingFor(lighting);
  const sky = useMemo(() => (rig.sky.visible ? paint('sky', rig.sky) : null), [rig]);
  useEffect(() => () => sky?.dispose(), [sky]);
  return <>
    <Landmark side={-1} />
    <Landmark side={1} />
    {sky && (
      <mesh position={[0, 14, 0]}>
        <cylinderGeometry args={[100, 100, 28, 64, 1, true]} />
        <meshBasicMaterial map={sky} transparent depthWrite={false} side={BackSide} toneMapped={false} />
      </mesh>
    )}
    <hemisphereLight args={[rig.hemisphere.sky, rig.hemisphere.ground, rig.hemisphere.intensity]} />
    <directionalLight
      position={rig.key.position}
      intensity={rig.key.intensity}
      color={rig.key.color}
      castShadow
      shadow-mapSize={[shadowMapSize, shadowMapSize]}
      shadow-camera-left={rig.shadow.left}
      shadow-camera-right={rig.shadow.right}
      shadow-camera-top={rig.shadow.top}
      shadow-camera-bottom={rig.shadow.bottom}
      shadow-camera-near={rig.shadow.near}
      shadow-camera-far={rig.shadow.far}
    />
    <directionalLight
      position={rig.fill.position}
      intensity={rig.fill.intensity}
      color={rig.fill.color}
    />
  </>;
}
