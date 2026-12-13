import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OssosCharacter, type AvatarJoints } from '../services/ossosCharacter';
import { syncPoseToBones } from '../utils/glmatrix-three-bridge';

/** Per-frame pose input, called from Avatar's useFrame after it builds the joints. */
export interface OssosAvatarHandle {
  update(joints: AvatarJoints, size: number): void;
}

interface OssosAvatarProps {
  url: string;
  size: number;
  /** The model loaded and is posing; the caller can hide the procedural body. */
  onReady: () => void;
  /** The model failed to load; the caller keeps the procedural body. */
  onError: (message: string) => void;
}

interface Loaded {
  scene: THREE.Group;
  character: OssosCharacter;
  bones: THREE.Bone[];
}

/**
 * Skinned GLB avatar driven by Ossos (issue #11, phase 2). Mounted inside
 * Avatar's root group, so it shares the procedural body's space and `size`.
 */
export const OssosAvatar = forwardRef<OssosAvatarHandle, OssosAvatarProps>(({ url, size, onReady, onError }, ref) => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  loadedRef.current = loaded;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      // Ossos reads a copy of the rig; Three.js builds the meshes from the same bytes.
      const character = OssosCharacter.fromGlb(buf.slice(0));
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      let skinned: THREE.SkinnedMesh | null = null;
      gltf.scene.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = o as THREE.SkinnedMesh;
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          // The bind-pose bounds do not follow the posed bones.
          o.frustumCulled = false;
        }
      });
      if (!skinned) throw new Error(`${url}: no skinned mesh`);
      const bones = (skinned as THREE.SkinnedMesh).skeleton.bones;
      if (bones.length !== character.arm.bones.length) throw new Error(`${url}: bone count mismatch`);
      if (cancelled) return;
      setLoaded({ scene: gltf.scene, character, bones });
    })().catch((e) => { if (!cancelled) onError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
    // Reload only when the model URL changes, not when the callbacks change identity.
  }, [url]);

  useEffect(() => { if (loaded) onReady(); }, [loaded]);

  useImperativeHandle(ref, () => ({
    update(joints, avatarSize) {
      const l = loadedRef.current;
      if (l && l.character.update(joints, avatarSize)) syncPoseToBones(l.character.pose, l.bones);
    },
  }), []);

  return loaded ? <primitive object={loaded.scene} scale={size} /> : null;
});
OssosAvatar.displayName = 'OssosAvatar';
