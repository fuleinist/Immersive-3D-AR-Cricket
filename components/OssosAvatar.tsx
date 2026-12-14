import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OssosCharacter, type AvatarJoints } from '../services/ossosCharacter';
import type { ShotAnimation } from '../services/shotAnimation';
import { loadReadyPlayerMe, type AvatarModel } from '../services/readyPlayerMe';
import { disposeModel } from '../utils/disposeModel';
import { syncPoseToBones } from '../utils/glmatrix-three-bridge';

/** Per-frame pose input, called from Avatar's useFrame after it builds the joints. */
export interface OssosAvatarHandle {
  notePose(timeMs: number, swingBlend: number, gripHeight: number): void;
  resetShots(): void;
  update(joints: AvatarJoints, size: number, left: boolean, betweenBalls: boolean): void;
}

interface OssosAvatarProps {
  url: string;
  size: number;
  /** The model loaded and is posing; the caller can hide the procedural body. */
  onReady: () => void;
  /** The model failed to load; the caller keeps the procedural body. */
  onError: (message: string) => void;
}

interface Loaded extends AvatarModel {
  character: OssosCharacter;
}

async function bundledSkin(bytes: ArrayBuffer, character: OssosCharacter): Promise<AvatarModel> {
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  const player = scene.getObjectByProperty('isSkinnedMesh', true);
  if (!(player instanceof THREE.SkinnedMesh) || player.skeleton.bones.length !== character.arm.bones.length) {
    disposeModel(scene);
    throw new Error('Incompatible bundled cricket rig');
  }
  scene.traverse(node => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.frustumCulled = false;
    }
  });
  return {
    scene,
    sync: pose => syncPoseToBones(pose, player.skeleton.bones),
    dispose: () => disposeModel(scene),
  };
}

/**
 * Skinned GLB avatar driven by Ossos (issue #11, phase 2). Mounted inside
 * Avatar's root group, so it shares the procedural body's space and `size`.
 */
export const OssosAvatar = forwardRef<OssosAvatarHandle, OssosAvatarProps>(({ url, size, onReady, onError }, ref) => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const shots = useRef<ShotAnimation | null>(null);
  loadedRef.current = loaded;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let model: AvatarModel | null = null;
    (async () => {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const character = OssosCharacter.fromGlb(buf.slice(0));
      model = await loadReadyPlayerMe(window.location.search, character.arm, signal);
      if (!model && !signal.aborted) model = await bundledSkin(buf, character);
      if (!model) return;
      if (signal.aborted) return model.dispose();
      setLoaded({ character, ...model });
    })().catch((e) => { if (!signal.aborted) onError(e instanceof Error ? e.message : String(e)); });
    return () => {
      controller.abort();
      model?.dispose();
    };
    // Reload only when the model URL changes, not when the callbacks change identity.
  }, [url]);

  useEffect(() => { if (loaded) onReady(); }, [loaded]);

  // The GLB works without the optional clips. Do not block first pose on BVH IO.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (!loaded || query.get('shots') === 'off' || query.get('ik') === 'off') return;
    const controller = new AbortController();
    const { signal } = controller;
    const { arm } = loaded.character;
    (async () => {
      const { ShotAnimation, StrokeSampler } = await import('../services/shotAnimation');
      const sampler = await StrokeSampler.load(arm, signal);
      if (!signal.aborted) shots.current = new ShotAnimation(arm, sampler);
    })().catch(error => {
      if (!signal.aborted) console.warn('Shot clips unavailable; keeping live tracking', error);
    });
    return () => {
      controller.abort();
      shots.current = null;
    };
  }, [loaded]);

  useImperativeHandle(ref, () => ({
    notePose(timeMs, swingBlend, gripHeight) {
      shots.current?.notePose(timeMs, swingBlend, gripHeight);
    },
    resetShots() { shots.current?.reset(); },
    update(joints, avatarSize, left, betweenBalls) {
      const l = loadedRef.current;
      if (!l) return;
      const valid = l.character.update(joints, avatarSize);
      if (!valid) shots.current?.reset();
      const live = l.character.pose;
      const visual = valid && shots.current ? shots.current.apply(live, performance.now(), left, betweenBalls) : live;
      l.sync(visual);
    },
  }), []);

  return loaded ? <primitive object={loaded.scene} scale={size} dispose={null} /> : null;
});
OssosAvatar.displayName = 'OssosAvatar';
