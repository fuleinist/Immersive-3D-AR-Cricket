import React, { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { Group } from 'three';
import { createSpectatorCrowd, supportsCrowd, type BoundaryEvent } from '../services/crowdSkin';

export default function SpectatorCrowd({ boundary }: { boundary: React.RefObject<BoundaryEvent> }) {
  const gl = useThree(state => state.gl);
  const root = useRef<Group>(null);
  const crowd = useRef<Awaited<ReturnType<typeof createSpectatorCrowd>> | null>(null);
  useEffect(() => {
    const group = root.current;
    if (!group || !supportsCrowd(gl.capabilities)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const response = await fetch('/models/cricket-player.glb', { signal });
      if (!response.ok) throw new Error(`Player GLB: ${response.status}`);
      const next = await createSpectatorCrowd(await response.arrayBuffer());
      if (signal.aborted) return next.dispose();
      crowd.current = next;
      group.add(next.tiers, next.fans);
    };
    load().catch(error => {
      if (!signal.aborted) console.warn('Spectators unavailable', error);
    });
    return () => {
      controller.abort();
      const current = crowd.current;
      if (current) {
        group.remove(current.tiers, current.fans);
        current.dispose();
        crowd.current = null;
      }
    };
  }, [gl]);
  useFrame(({ clock }) => crowd.current?.update(clock.elapsedTime, boundary.current, performance.now()));
  return <group ref={root} name="spectator-stands" dispose={null} />;
}
