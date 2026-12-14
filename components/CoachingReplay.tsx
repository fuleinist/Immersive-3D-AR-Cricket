import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Quaternion, Vector3 } from 'three';
import { RIG_BONES } from '../services/avatarRig';
import { coachingArmature, coachingStroke } from '../services/coachingReplay';
import type { ReplaySnapshot } from '../services/replayRecorder';
import { StrokeSampler } from '../services/shotAnimation';

const mint = { color: '#70ffcf', transparent: true, opacity: 0.45, depthWrite: false };

function Limb({ from, to }: { from: Vector3; to: Vector3 }) {
  const axis = to.clone().sub(from);
  const length = axis.length();
  const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
  return (
    <mesh position={from.clone().lerp(to, 0.5)} quaternion={rotation}>
      <cylinderGeometry args={[0.06, 0.06, length, 8]} />
      <meshBasicMaterial {...mint} />
    </mesh>
  );
}

interface Props { snapshot: ReplaySnapshot | null; left: boolean; size: number }

/** Preload separately from the live avatar. No physics bodies or shared pose. */
export default function CoachingReplay({ snapshot, left, size }: Props) {
  const [sampler, setSampler] = useState<StrokeSampler | null>(null);
  const groups = useRef<Group[]>([]);
  const start = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    StrokeSampler.load(coachingArmature(), signal).then(value => {
      if (!signal.aborted) setSampler(value);
    }).catch(error => {
      if (!signal.aborted) console.warn('Coaching clips unavailable; keeping Hawk-Eye', error);
    });
    return () => controller.abort();
  }, []);
  useLayoutEffect(() => { start.current = performance.now(); }, [snapshot]);
  const coach = useMemo(() => sampler && snapshot
    ? coachingStroke(sampler, snapshot.ghost, left, size) : null, [sampler, snapshot, left, size]);
  useFrame(() => {
    if (!coach) return;
    const pose = coach.sample(performance.now() - start.current);
    for (let i = 0; i < pose.bones.length; i++) {
      const group = groups.current[i];
      if (!group) continue;
      group.position.fromArray(pose.bones[i].world.pos);
      group.quaternion.fromArray(pose.bones[i].world.rot);
    }
  });
  if (!coach) return null;
  const floor = -coach.origin.y / size;
  return (
    <group name="ideal-stroke" position={coach.origin} rotation={[0, Math.PI, 0]} scale={size}>
      {[-1, 1].map(side => {
        const front = side === (left ? 1 : -1);
        const knee = new Vector3(side * 0.18, floor * 0.47, front ? 0.24 : 0.02);
        return <group key={side}>
          <Limb from={new Vector3(side * 0.12, 0, 0)} to={knee} />
          <Limb from={knee} to={new Vector3(side * 0.21, floor + 0.05, front ? 0.18 : -0.16)} />
        </group>;
      })}
      {RIG_BONES.map(({ name }, i) => {
        if (name !== 'Spine' && name !== 'Head' && !name.endsWith('Arm') && name !== coach.hand) return null;
        const side = name.startsWith('Left') ? -1 : 1;
        return <group key={name} ref={group => { groups.current[i] = group; }}>
          {name === 'Spine' && <mesh position={[0, 0.11, 0]} scale={[1, 1, 0.68]}>
            <cylinderGeometry args={[0.22, 0.15, 0.54, 12]} />
            <meshBasicMaterial {...mint} />
          </mesh>}
          {name === 'Head' && <mesh><sphereGeometry args={[0.125, 16, 12]} /><meshBasicMaterial {...mint} /></mesh>}
          {name.endsWith('Arm') && <Limb from={new Vector3()}
            to={new Vector3(side * (name.endsWith('ForeArm') ? 0.27 : 0.3), 0, 0)} />}
          {name === coach.hand && <group name="ideal-blade" quaternion={coach.batOffset} scale={coach.blade}>
            <mesh position={[0, 0.1, 0]}>
              <cylinderGeometry args={[0.027, 0.027, 0.34, 8]} />
              <meshBasicMaterial {...mint} opacity={0.85} />
            </mesh>
            <mesh position={[0, 0.63, 0]}>
              <boxGeometry args={[0.145, 0.74, 0.065]} />
              <meshBasicMaterial {...mint} opacity={0.85} />
            </mesh>
          </group>}
        </group>;
      })}
    </group>
  );
}
