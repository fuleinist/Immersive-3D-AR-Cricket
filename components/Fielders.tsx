import React, { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  CapsuleGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three';
import { fieldersFor, reviewPoint, type FieldReview } from '../services/fieldingSim';
import { BASE_CAMERA } from '../services/followCam';

interface FieldersProps {
  deliveryId: string;
  review?: FieldReview | null;
}

// Stylized ~1.80 m cricketer proportions: capsule torso resting at y = 0 with a
// sphere head sitting cleanly on top. Wide enough to remain legible at 60 m.
const BODY_RADIUS = 0.24;
const BODY_LENGTH = 0.98;
const BODY_HEIGHT = BODY_LENGTH + 2 * BODY_RADIUS; // 1.46 m
const BODY_CENTER_Y = BODY_HEIGHT / 2; // 0.73 m
const HEAD_RADIUS = 0.17; // 0.34 m diameter -> 1.80 m total height
const HEAD_CENTER_Y = BODY_HEIGHT + HEAD_RADIUS; // 1.63 m

// Shared across all nine figures and across preset switches (2 draw calls total).
const BODY_GEOMETRY = new CapsuleGeometry(BODY_RADIUS, BODY_LENGTH, 6, 12);
const HEAD_GEOMETRY = new SphereGeometry(HEAD_RADIUS, 12, 10);
const BODY_MATERIAL = new MeshStandardMaterial({
  color: '#f3efe2',
  roughness: 0.85,
  metalness: 0,
});
const HEAD_MATERIAL = new MeshStandardMaterial({
  color: '#3b2e26',
  roughness: 0.8,
  metalness: 0,
});
const INSTANCE_MATRIX = new Matrix4();

/**
 * Visual-only fielders for the current delivery preset.
 *
 * Uses two InstancedMesh objects (bodies + heads) with module-scope geometry
 * and materials, costing 2 draw calls for all nine figures with zero per-frame
 * allocation and no physics bodies.
 */
export const Fielders: React.FC<FieldersProps> = ({ deliveryId, review }) => {
  const fielders = fieldersFor(deliveryId);
  const bodyRef = useRef<InstancedMesh | null>(null);
  const headRef = useRef<InstancedMesh | null>(null);
  const ball = useRef<Mesh>(null);
  const camera = useThree(state => state.camera);
  const start = useRef(0);

  useLayoutEffect(() => {
    const bodyMesh = bodyRef.current;
    const headMesh = headRef.current;
    if (!bodyMesh || !headMesh) return;

    bodyMesh.count = fielders.length;
    headMesh.count = fielders.length;

    for (let i = 0; i < fielders.length; i++) {
      const { x, z } = fielders[i];
      INSTANCE_MATRIX.makeTranslation(x, BODY_CENTER_Y, z);
      bodyMesh.setMatrixAt(i, INSTANCE_MATRIX);
      INSTANCE_MATRIX.makeTranslation(x, HEAD_CENTER_Y, z);
      headMesh.setMatrixAt(i, INSTANCE_MATRIX);
    }

    bodyMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    if (!review) return;
    start.current = performance.now();
    return () => {
      camera.position.set(BASE_CAMERA.posX, BASE_CAMERA.posY, BASE_CAMERA.posZ);
      camera.lookAt(BASE_CAMERA.targetX, BASE_CAMERA.targetY, BASE_CAMERA.targetZ);
    };
  }, [fielders, review, camera]);

  useFrame(() => {
    if (!review || !bodyRef.current || !headRef.current || !ball.current) return;
    const { end, catcher } = review;
    const elapsed = (performance.now() - start.current) / 2000; // half speed, then hold
    const point = reviewPoint(review, elapsed);
    const radius = Math.hypot(end.x, end.z) || 1;
    const distance = catcher ? 5 : Math.max(5, end.y * 1.7 + 2);
    // Tangent to the rope, framing both the event and the turf even for a high six.
    camera.position.set(end.x - end.z / radius * distance, catcher ? 1.3 : 0.45, end.z + end.x / radius * distance);
    camera.lookAt(end.x, catcher ? 1.15 : Math.max(0.48, end.y / 2), end.z);
    ball.current.visible = !!point;
    if (point) ball.current.position.set(point.x, Math.max(0.08, point.y), point.z);
    if (!catcher) return;

    const progress = point ? Math.min(1, elapsed / (end.t - review.samples[0].t)) : 0;
    const steps = Math.min(1, progress / 0.75);
    for (let i = 0; i < fielders.length; i++) {
      const f = fielders[i];
      const dx = end.x - f.x, dz = end.z - f.z;
      const reach = f.id === catcher && point;
      const x = f.x + (reach ? dx * steps : 0);
      const z = f.z + (reach ? dz * steps : 0);
      const jump = Math.max(0, (progress - 0.75) * 4);
      const lift = reach ? Math.abs(Math.sin(2 * Math.PI * steps)) * 0.09 + jump * Math.max(0, end.y - 1.35) : 0;
      const scale = reach ? 1 - steps * Math.max(0, 1 - end.y / 1.35) : 1;
      INSTANCE_MATRIX.makeScale(1, scale, 1).setPosition(x, BODY_CENTER_Y * scale + lift, z);
      bodyRef.current.setMatrixAt(i, INSTANCE_MATRIX);
      // The figures are rotationally symmetric, so lean heads into the turn.
      const turn = Math.min(1, elapsed * 6) * 0.12 / Math.max(1, Math.hypot(dx, dz));
      INSTANCE_MATRIX.makeTranslation(x + dx * turn, BODY_HEIGHT * scale + HEAD_RADIUS + lift, z + dz * turn);
      headRef.current.setMatrixAt(i, INSTANCE_MATRIX);
    }
    bodyRef.current.instanceMatrix.needsUpdate = true;
    headRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="fielders">
      {review && (
        <mesh ref={ball} visible={false} renderOrder={1}>
          <sphereGeometry args={[0.08, 16, 12]} />
          <meshBasicMaterial color="#d02025" depthTest={!review.catcher} />
        </mesh>
      )}
      <instancedMesh
        ref={bodyRef}
        args={[BODY_GEOMETRY, BODY_MATERIAL, fielders.length]}
        castShadow={false}
        receiveShadow={false}
        frustumCulled={false}
        dispose={null}
      />
      <instancedMesh
        ref={headRef}
        args={[HEAD_GEOMETRY, HEAD_MATERIAL, fielders.length]}
        castShadow={false}
        receiveShadow={false}
        frustumCulled={false}
        dispose={null}
      />
    </group>
  );
};
