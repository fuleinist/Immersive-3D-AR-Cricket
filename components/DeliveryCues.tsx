import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CircleGeometry, Group, InstancedMesh, Matrix4, Mesh, ShaderMaterial, Shape } from 'three';
import { PITCH_LENGTH, PITCH_WIDTH } from '../services/groundLayout';
import { isBounce, type ReplayRecorder } from '../services/replayRecorder';

const flags = new URLSearchParams(location.search);
export const heightCue = flags.get('height') === 'on';
export const clayCue = flags.get('clay') !== 'off';

// The existing contact pass covers the central 20 m. Hand off to it at
// the edge instead of drawing a second shadow inside its footprint.
export function FlightOval({ recorder }: { recorder: ReplayRecorder }) {
  const oval = useRef<Mesh<CircleGeometry, ShaderMaterial>>(null);
  const uniforms = useMemo(() => ({ alpha: { value: 0 }, softness: { value: 0 } }), []);
  useFrame(() => {
    const mesh = oval.current;
    if (!mesh) return;
    mesh.visible = false;
    if (!recorder.ballCount) return;
    const b = recorder.ballTrack;
    const i = recorder.ballBase(recorder.ballCount - 1);
    const z = b[i + 2];
    if (z >= -10) return;
    const height = Math.max(0, b[i + 1] - 0.05);
    const radius = 0.12 + height * 0.07;
    mesh.visible = true;
    mesh.position.set(b[i], 0.012, z);
    mesh.scale.set(radius, radius * 1.5, 1);
    uniforms.alpha.value = Math.min(1, -10 - z) * 0.42 / (1 + height);
    uniforms.softness.value = Math.min(1, 0.3 + height * 0.4);
  });
  return (
    <mesh ref={oval} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[1, 24]} />
      <shaderMaterial transparent depthWrite={false} uniforms={uniforms}
        vertexShader={`varying vec2 p;
          void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`}
        fragmentShader={`varying vec2 p; uniform float alpha, softness;
          void main(){ gl_FragColor = vec4(0.05, 0.08, 0.04, alpha * (1. - smoothstep(1. - softness, 1., length(p)))); }`} />
    </mesh>
  );
}

export function ClayMark({ recorder }: { recorder: ReplayRecorder }) {
  const mark = useRef<Group>(null);
  const flecks = useRef<InstancedMesh>(null);
  const start = useRef<number | null>(null);
  const matrix = useMemo(() => new Matrix4(), []);
  const shape = useMemo(() => {
    const s = new Shape();
    s.moveTo(-0.08, 0);
    s.lineTo(-0.03, 0.12);
    s.lineTo(0.05, 0.08);
    s.lineTo(0.075, -0.03);
    s.lineTo(0, -0.13);
    s.closePath();
    return s;
  }, []);
  useFrame(() => {
    const group = mark.current;
    const dust = flecks.current;
    if (!group || !dust) return;
    if (!recorder.ballCount) {
      group.visible = false;
      start.current = null;
      return;
    }
    if (start.current === null) {
      const index = recorder.ballCount - 2;
      if (!isBounce(recorder, index)) return;
      start.current = performance.now();
      const i = recorder.ballBase(index);
      const x = recorder.ballTrack[i], z = recorder.ballTrack[i + 2];
      if (Math.abs(x) > PITCH_WIDTH / 2 || Math.abs(z) > PITCH_LENGTH / 2) return;
      group.position.set(x, 0.009, z);
      group.visible = true;
      dust.visible = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    if (!group.visible || !dust.visible) return;
    const t = (performance.now() - start.current) / 260;
    if (t >= 1) { dust.visible = false; return; }
    for (let i = 0; i < dust.count; i++) {
      const size = 0.018 * (1 - t);
      matrix.makeScale(size, size, size);
      matrix.setPosition(Math.cos(i * 3) * t * 0.26, t * (1 - t) * (0.3 + i * 0.06), Math.sin(i * 4) * t * 0.16);
      dust.setMatrixAt(i, matrix);
    }
    dust.instanceMatrix.needsUpdate = true;
  });
  return (
    <group ref={mark} visible={false}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <shapeGeometry args={[shape]} />
        <meshBasicMaterial color="#886544" />
      </mesh>
      <instancedMesh ref={flecks} args={[undefined, undefined, 8]}>
        <octahedronGeometry />
        <meshBasicMaterial color="#edcf98" />
      </instancedMesh>
    </group>
  );
}
