import React from 'react';
import { BackSide } from 'three';
import {
  STADIUM_RIM_RADIUS_M,
  STADIUM_RIM_BASE_RADIUS_M,
  STADIUM_RIM_HEIGHT_M,
  STADIUM_RIM_COLOR,
  STADIUM_RIM_ROUGHNESS,
  stadiumStandTiers,
  STADIUM_STAND_COLOR,
  STADIUM_STAND_ROUGHNESS,
  STADIUM_STAND_SEGMENTS,
  FLOODLIGHT_POLE_HEIGHT_M,
  FLOODLIGHT_POLE_RADIUS_M,
  FLOODLIGHT_POLE_COLOR,
  FLOODLIGHT_HEAD_WIDTH_M,
  FLOODLIGHT_HEAD_HEIGHT_M,
  FLOODLIGHT_HEAD_DEPTH_M,
  FLOODLIGHT_HEAD_COLOR,
  FLOODLIGHT_LAMP_COLOR,
  FLOODLIGHT_LAMP_WIDTH_M,
  FLOODLIGHT_LAMP_HEIGHT_M,
  FLOODLIGHT_LAMP_COLS,
  FLOODLIGHT_LAMP_ROWS,
  floodlightTowers,
  floodlightLamps,
  floodlightLampGlow,
  type StadiumLightingMode,
} from '../services/stadiumShell';

/**
 * Low-poly stadium shell (issue #38, Phase 3 slice): a dark rim wall ring
 * around the ground plus four floodlight towers on the diagonals. Static
 * meshes only, no per-frame work; the lamp glow follows the lighting preset.
 */

interface StadiumShellProps {
  /** Lighting preset that drives the lamp emissive intensity. */
  lighting?: StadiumLightingMode;
}

export const StadiumShell: React.FC<StadiumShellProps> = ({ lighting = 'daylight' }) => {
  return (
    <group name="stadium-shell">
      {/* Rim wall: an open cone frustum, wider at the top, seen from inside. */}
      <mesh position={[0, STADIUM_RIM_HEIGHT_M / 2, 0]}>
        <cylinderGeometry args={[STADIUM_RIM_RADIUS_M, STADIUM_RIM_BASE_RADIUS_M, STADIUM_RIM_HEIGHT_M, 64, 1, true]} />
        <meshStandardMaterial color={STADIUM_RIM_COLOR} roughness={STADIUM_RIM_ROUGHNESS} metalness={0} side={BackSide} />
      </mesh>
      {/* Tiered stands: one open sloped ring per tier behind the rim wall. */}
      {stadiumStandTiers().map((tier) => (
        <mesh key={`stand-${tier.index}`} position={[0, (tier.baseYM + tier.topYM) / 2, 0]}>
          <cylinderGeometry
            args={[
              tier.outerRadiusM,
              tier.innerRadiusM,
              tier.topYM - tier.baseYM,
              STADIUM_STAND_SEGMENTS,
              1,
              true,
            ]}
          />
          <meshStandardMaterial
            color={STADIUM_STAND_COLOR}
            roughness={STADIUM_STAND_ROUGHNESS}
            metalness={0}
            side={BackSide}
          />
        </mesh>
      ))}
      {/* Floodlight towers on the four diagonals, each yawed to face the centre. */}
      {floodlightTowers().map((tower, index) => (
        <group key={index} position={[tower.x, 0, tower.z]} rotation={[0, Math.atan2(-tower.x, -tower.z), 0]}>
          {/* Pole: a slim tapered column rising to the head. */}
          <mesh position={[0, FLOODLIGHT_POLE_HEIGHT_M / 2, 0]}>
            <cylinderGeometry args={[FLOODLIGHT_POLE_RADIUS_M, FLOODLIGHT_POLE_RADIUS_M * 1.4, FLOODLIGHT_POLE_HEIGHT_M, 8]} />
            <meshStandardMaterial color={FLOODLIGHT_POLE_COLOR} metalness={0.5} roughness={0.6} />
          </mesh>
          {/* Head: the box that carries the lamp grid. */}
          <mesh position={[0, FLOODLIGHT_POLE_HEIGHT_M + FLOODLIGHT_HEAD_HEIGHT_M / 2, 0]}>
            <boxGeometry args={[FLOODLIGHT_HEAD_WIDTH_M, FLOODLIGHT_HEAD_HEIGHT_M, FLOODLIGHT_HEAD_DEPTH_M]} />
            <meshStandardMaterial color={FLOODLIGHT_HEAD_COLOR} metalness={0.4} roughness={0.5} />
          </mesh>
          {/* Lamps: emissive tiles on the front face of the head, glow by preset. */}
          {floodlightLamps(FLOODLIGHT_LAMP_COLS, FLOODLIGHT_LAMP_ROWS).map((lamp, lampIndex) => (
            <mesh
              key={lampIndex}
              position={[lamp.x, FLOODLIGHT_POLE_HEIGHT_M + FLOODLIGHT_HEAD_HEIGHT_M / 2 + lamp.y, FLOODLIGHT_HEAD_DEPTH_M / 2 + 0.05]}
            >
              <boxGeometry args={[FLOODLIGHT_LAMP_WIDTH_M, FLOODLIGHT_LAMP_HEIGHT_M, 0.06]} />
              <meshStandardMaterial
                color={FLOODLIGHT_LAMP_COLOR}
                emissive={FLOODLIGHT_LAMP_COLOR}
                emissiveIntensity={floodlightLampGlow(lighting)}
                toneMapped={false}
              />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
};