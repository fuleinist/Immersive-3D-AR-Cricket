import React from 'react';
import { Html, Line, OrthographicCamera } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { SWEET_SPOT_U } from '../services/shotPhysics';
import type { ContactFrame, LengthRecord } from '../services/inspection';

export type Inspection =
  | { mode: 'contact'; frames: ContactFrame[]; index: number }
  | { mode: 'length'; selected: number | null };

interface Props {
  view: Inspection;
  lengths: LengthRecord[];
  left: boolean;
  change: (view: Inspection) => void;
}

export function InspectionView({ view, lengths, left, change }: Props) {
  const { width, height } = useThree(state => state.size);
  if (view.mode === 'contact') {
    const { ball, blade } = view.frames[view.index];
    const side = left ? -1 : 1;
    const path = view.frames.map(({ ball: p }): [number, number, number] => [p.x, p.y, p.z]);
    return <>
      <OrthographicCamera makeDefault position={[side * 8, 1, ball.z * 0.65]}
        rotation={[0, side * Math.PI / 2, 0]} zoom={Math.min(width / 5, height / 4)} />
      {path.length > 1 && <Line points={path} color="#93c5fd" transparent opacity={0.27} lineWidth={2} />}
      {blade && <>
        <Line points={[[blade.grip.x, blade.grip.y, blade.grip.z], [blade.toe.x, blade.toe.y, blade.toe.z]]}
          color="#facc15" lineWidth={9} />
        <mesh position={[
          blade.grip.x + (blade.toe.x - blade.grip.x) * SWEET_SPOT_U,
          blade.grip.y + (blade.toe.y - blade.grip.y) * SWEET_SPOT_U,
          blade.grip.z + (blade.toe.z - blade.grip.z) * SWEET_SPOT_U,
        ]}>
          <sphereGeometry args={[0.04]} />
          <meshBasicMaterial color="white" />
        </mesh>
      </>}
      <mesh position={[ball.x, ball.y, ball.z]}>
        <sphereGeometry args={[0.06]} />
        <meshBasicMaterial color="#ed273e" />
      </mesh>
    </>;
  }

  return <>
    <OrthographicCamera makeDefault position={[0, 22, -7]} rotation={[-Math.PI / 2, 0, 0]}
      zoom={Math.min(width / 10, height / 31)} />
    {lengths.map(({ number, bounce }, i) => {
      if (!bounce || (view.selected !== null && view.selected !== number)) return null;
      const point: [number, number, number] = [bounce.x, 0.04, bounce.z];
      // Give every label its own slot, even when two marks coincide exactly.
      const label: [number, number, number] = [i % 2 ? 2.6 : -2.6, 0.05, -16 + i * 3.4];
      const select = () => change({ mode: 'length', selected: view.selected === number ? null : number });
      return <group key={number}>
        <mesh position={point} rotation={[-Math.PI / 2, 0, 0]} onClick={select}>
          <circleGeometry args={[0.19, 24]} />
          <meshBasicMaterial color="#9f1239" />
        </mesh>
        <Line points={[point, label]} color="#fff7da" lineWidth={1.5} />
        <Html center position={label}>
          <button className="w-9 h-9 rounded-full bg-rose-900 text-white font-bold border border-white"
            aria-label={`Delivery ${number}`} onClick={select}>{number}</button>
        </Html>
      </group>;
    })}
  </>;
}

export function InspectionControls({ view, lengths, change, next }: Omit<Props, 'left'> & { next: () => void }) {
  const button = 'min-h-11 px-3 rounded-full bg-white/10 disabled:opacity-40';
  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-max max-w-[95vw] flex flex-wrap justify-center items-center gap-2 rounded-2xl bg-black/85 p-3 text-sm">
      {view.mode === 'contact' ? <>
        <button className={button} disabled={!view.index}
          onClick={() => change({ ...view, index: view.index - 1 })}>Previous frame</button>
        <span aria-live="polite">
          {Math.round(view.frames[view.index].ms)} ms · {view.frames[view.index].blade ? 'Gold bat · white sweet spot' : 'Bat unavailable'}
        </span>
        <button className={button} disabled={view.index === view.frames.length - 1}
          onClick={() => change({ ...view, index: view.index + 1 })}>Next frame</button>
      </> : <>
        <button className={button} onClick={() => change({ ...view, selected: null })}>Show all</button>
        {lengths.map(({ number, bounce, result }) => (
          <button key={number} className={button} disabled={!bounce} aria-pressed={view.selected === number}
            onClick={() => change({ ...view, selected: number })}>
            {number} · {result}{!bounce ? ' · Full toss' : view.selected === number
              ? ` · x ${bounce.x.toFixed(2)}, z ${bounce.z.toFixed(2)} m` : ''}
          </button>
        ))}
      </>}
      <button className="min-h-11 px-4 rounded-full bg-yellow-400 font-bold text-black" onClick={next}>Continue</button>
    </div>
  );
}
