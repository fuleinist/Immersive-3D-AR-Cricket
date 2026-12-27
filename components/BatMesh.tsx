import React, { useEffect, useMemo } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';
import {
  BAT_FINISH_HEIGHT,
  BAT_FINISH_WIDTH,
  BAT_GRIP_COLOR,
  BAT_GRIP_LENGTH,
  BAT_GRIP_METALNESS,
  BAT_GRIP_RADIUS,
  BAT_GRIP_ROUGHNESS,
  BAT_SCUFF_COLOR,
  BAT_STICKER_COLORS,
  BAT_WOOD_DARK,
  BAT_WOOD_LIGHT,
  batRoughness,
  batScuffAmount,
  batWoodValue,
  buildBatBladeData,
} from '../services/batCraft';

interface BatMeshProps {
  /** World scale of the whole bat; the blade data itself is in bat-local
   *  metres, identical to the box blade this component replaced. */
  size: number;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// The two rendered sticker bands are the LAST two entries of the palette
// (paper white stays off the blade); the ?? guards keep the types total.
const STICKER_FIRST = BAT_STICKER_COLORS[BAT_STICKER_COLORS.length - 2] ?? '#1d4ed8';
const STICKER_SECOND = BAT_STICKER_COLORS[BAT_STICKER_COLORS.length - 1] ?? '#dc2626';

/**
 * Paint the 256x512 albedo atlas: BAT_WOOD_LIGHT base, vertical willow grain
 * lines driven by batWoodValue (darkening toward BAT_WOOD_DARK), then the red
 * sweet-spot scuffs overlaid on top via batScuffAmount. Canvas rows run top to
 * bottom while texture v runs bottom to top (CanvasTexture flipY), so v is
 * flipped here to keep the scuff patch on the intended half of the blade.
 */
const paintAlbedoCanvas = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = BAT_FINISH_WIDTH;
  canvas.height = BAT_FINISH_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = BAT_WOOD_LIGHT;
  ctx.fillRect(0, 0, BAT_FINISH_WIDTH, BAT_FINISH_HEIGHT);

  const [lightR, lightG, lightB] = hexToRgb(BAT_WOOD_LIGHT);
  const [darkR, darkG, darkB] = hexToRgb(BAT_WOOD_DARK);
  const [scuffR, scuffG, scuffB] = hexToRgb(BAT_SCUFF_COLOR);

  const image = ctx.createImageData(BAT_FINISH_WIDTH, BAT_FINISH_HEIGHT);
  for (let y = 0; y < BAT_FINISH_HEIGHT; y++) {
    const v = 1 - y / (BAT_FINISH_HEIGHT - 1);
    for (let x = 0; x < BAT_FINISH_WIDTH; x++) {
      const u = x / (BAT_FINISH_WIDTH - 1);
      const grain = batWoodValue(u, v);
      let r = lightR + (darkR - lightR) * grain;
      let g = lightG + (darkG - lightG) * grain;
      let b = lightB + (darkB - lightB) * grain;
      const scuff = batScuffAmount(u, v);
      if (scuff > 0) {
        const blend = scuff * 0.85;
        r += (scuffR - r) * blend;
        g += (scuffG - g) * blend;
        b += (scuffB - b) * blend;
      }
      const i = (y * BAT_FINISH_WIDTH + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
};

/**
 * Paint the matching roughness atlas: grayscale batRoughness values, so the
 * clean willow stays near 0.45 and the scuffed sweet spot climbs toward 0.8.
 */
const paintRoughnessCanvas = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = BAT_FINISH_WIDTH;
  canvas.height = BAT_FINISH_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const image = ctx.createImageData(BAT_FINISH_WIDTH, BAT_FINISH_HEIGHT);
  for (let y = 0; y < BAT_FINISH_HEIGHT; y++) {
    const v = 1 - y / (BAT_FINISH_HEIGHT - 1);
    for (let x = 0; x < BAT_FINISH_WIDTH; x++) {
      const u = x / (BAT_FINISH_WIDTH - 1);
      const gray = Math.round(batRoughness(u, v) * 255);
      const i = (y * BAT_FINISH_WIDTH + x) * 4;
      image.data[i] = gray;
      image.data[i + 1] = gray;
      image.data[i + 2] = gray;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
};

/**
 * Sculpted low-poly willow bat (issue #38, phase 4): lofted blade from
 * services/batCraft with painted grain / scuff / roughness atlases, matte
 * rubber grip and two sticker bands on the face. Purely visual - the bat
 * transform, follow-through spring, collider and EASY hitbox in Avatar.tsx
 * are untouched, and the blade still fills the same bat-local volume the old
 * box did (0.8 long, 0.13 wide, 0.08 deep).
 */
export const BatMesh: React.FC<BatMeshProps> = ({ size }) => {
  const { geometry, albedoTexture, roughnessTexture } = useMemo(() => {
    const data = buildBatBladeData();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(data.positions), 3));
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(data.uvs), 2));
    geometry.setIndex(new BufferAttribute(new Uint16Array(data.indices), 1));
    geometry.computeVertexNormals();

    const albedoTexture = new CanvasTexture(paintAlbedoCanvas());
    albedoTexture.wrapS = RepeatWrapping;
    albedoTexture.wrapT = RepeatWrapping;
    albedoTexture.colorSpace = SRGBColorSpace;

    const roughnessTexture = new CanvasTexture(paintRoughnessCanvas());
    roughnessTexture.wrapS = RepeatWrapping;
    roughnessTexture.wrapT = RepeatWrapping;

    return { geometry, albedoTexture, roughnessTexture };
  }, []);

  // The geometry and both canvases are owned by this component instance:
  // release them when it unmounts so repeated avatar mounts do not leak GPU
  // memory.
  useEffect(
    () => () => {
      geometry.dispose();
      albedoTexture.dispose();
      roughnessTexture.dispose();
    },
    [geometry, albedoTexture, roughnessTexture],
  );

  return (
    <group scale={size}>
      <mesh geometry={geometry} castShadow>
        <meshStandardMaterial
          map={albedoTexture}
          roughnessMap={roughnessTexture}
          color="white"
          roughness={1}
          metalness={0}
          side={DoubleSide}
        />
      </mesh>

      {/* Matte rubber grip, same bat-local footprint as the old cylinder. */}
      <mesh position={[0, -0.15, 0]} castShadow>
        <cylinderGeometry args={[BAT_GRIP_RADIUS, BAT_GRIP_RADIUS, BAT_GRIP_LENGTH, 12]} />
        <meshStandardMaterial
          color={BAT_GRIP_COLOR}
          roughness={BAT_GRIP_ROUGHNESS}
          metalness={BAT_GRIP_METALNESS}
        />
      </mesh>

      {/* Sticker bands on the face near the sweet spot, held just above the
          crowned front surface (max face z there is ~0.028) and well inside
          the 0.13 blade width. */}
      <mesh position={[0, 0.525, 0.031]}>
        <planeGeometry args={[0.09, 0.03]} />
        <meshStandardMaterial color={STICKER_FIRST} roughness={0.4} metalness={0} />
      </mesh>
      <mesh position={[0, 0.56, 0.031]}>
        <planeGeometry args={[0.09, 0.03]} />
        <meshStandardMaterial color={STICKER_SECOND} roughness={0.4} metalness={0} />
      </mesh>
    </group>
  );
};