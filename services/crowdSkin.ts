import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RIG_BONE_COUNT } from './avatarRig';
import { BOUNDARY_RADIUS } from './groundLayout';
import { disposeModel } from '../utils/disposeModel';

const FRAMES = 48;
const ROWS = 3;
const SEATS = 16;
const SPACING = 1.35;
const DEPTH = 1.5;
const SECTIONS = [-0.35, 0.35]; // flank the sightscreen
export interface BoundaryEvent {
  landingX: number;
  landingZ: number;
  startMs: number;
}

// translateZ(-radius) places each section on (-sin(yaw), -cos(yaw)).
// Project the confirmed bearing onto each section, not its screen-space side.
function updateWave(wave: THREE.Vector2, event: BoundaryEvent | null, nowMs: number) {
  wave.set(0, 0);
  if (!event) return;
  const { landingX: x, landingZ: z } = event;
  const projection = (yaw: number) => -x * Math.sin(yaw) - z * Math.cos(yaw);
  const first = projection(SECTIONS[0]) >= projection(SECTIONS[1]) ? 0 : 1;
  for (let section = 0; section < SECTIONS.length; section++) {
    const age = nowMs - event.startMs - (section === first ? 0 : 280);
    if (age > 0 && age < 1100) {
      wave.setComponent(section, THREE.MathUtils.smoothstep(age, 0, 180)
        * (1 - THREE.MathUtils.smoothstep(age, 600, 1100)));
    }
  }
}
const SHIRTS = ['#ed805b', '#75badb', '#f4cf71', '#f8fafc', '#7bcdac', '#9474c5'];

export function supportsCrowd(caps: Pick<THREE.WebGLCapabilities,
  'isWebGL2' | 'maxVertexTextures' | 'maxTextureSize'>): boolean {
  return caps.isWebGL2 && caps.maxVertexTextures > 0 &&
    caps.maxTextureSize >= Math.max(4 * RIG_BONE_COUNT, FRAMES);
}

/** One row per pose, four RGBA texels per column-major skin matrix.
 * The bundled player's mesh is in model space (identity bind matrix).
 * Skeleton.update computes boneWorld * inverseBind, including parent motion.
 */
function bakeCheers(scene: THREE.Group, skeleton: THREE.Skeleton) {
  const joint = (name: string) => {
    const bone = skeleton.getBoneByName(name);
    if (!bone) throw new Error(`Missing crowd joint: ${name}`);
    return bone;
  };
  const spine = joint('Spine');
  const left = joint('LeftArm'), right = joint('RightArm');
  const elbowL = joint('LeftForeArm'), elbowR = joint('RightForeArm');
  const stride = RIG_BONE_COUNT * 16;
  const data = new Float32Array(FRAMES * stride);
  for (let frame = 0; frame < FRAMES; frame++) {
    const angle = 2 * Math.PI * frame / FRAMES;
    spine.rotation.z = 0.07 * Math.sin(angle);
    left.rotation.z = -0.85 - 0.36 * Math.sin(angle);
    right.rotation.z = 0.85 + 0.36 * Math.cos(angle);
    elbowL.rotation.z = -0.65 + 0.32 * Math.sin(2 * angle);
    elbowR.rotation.z = 0.65 + 0.32 * Math.cos(2 * angle);
    scene.updateMatrixWorld(true);
    skeleton.update();
    data.set(skeleton.boneMatrices, frame * stride);
  }
  const texture = new THREE.DataTexture(data, 4 * RIG_BONE_COUNT, FRAMES, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

function crowdMaterial(palette: THREE.DataTexture) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: { palette: { value: palette }, seconds: { value: 0 }, wave: { value: new THREE.Vector2() } },
    vertexShader: `
      uniform highp sampler2D palette;
      uniform float seconds;
      uniform vec2 wave;
      attribute vec4 skinIndex;
      attribute vec4 skinWeight;
      varying vec3 shade;

      mat4 bone(float joint, int frame) {
        ivec2 p = ivec2(int(joint) * 4, frame);
        return mat4(texelFetch(palette, p, 0),
                    texelFetch(palette, p + ivec2(1, 0), 0),
                    texelFetch(palette, p + ivec2(2, 0), 0),
                    texelFetch(palette, p + ivec2(3, 0), 0));
      }

      void main() {
        float id = float(gl_InstanceID);
        float rise = gl_InstanceID < ${ROWS * SEATS} ? wave.x : wave.y;
        float phase = fract(id * 0.618034 + seconds * (0.4 + 0.05 * mod(id, 5.0)) + rise * 0.45);
        int frame = int(phase * float(textureSize(palette, 0).y));
        mat4 skin = bone(skinIndex.x, frame) * skinWeight.x;
        if (skinWeight.y > 0.0) skin += bone(skinIndex.y, frame) * skinWeight.y;
        if (skinWeight.z > 0.0) skin += bone(skinIndex.z, frame) * skinWeight.z;
        if (skinWeight.w > 0.0) skin += bone(skinIndex.w, frame) * skinWeight.w;
        mat4 pose = instanceMatrix * skin;
        pose[3].y += rise * 0.35;
        vec3 n = normalize(mat3(pose) * normal);
        vec3 kit = color.r > 0.9 ? instanceColor : color.rgb;
        shade = kit * (0.65 + 0.35 * max(dot(n, normalize(vec3(1., 2., 1.))), 0.0));
        gl_Position = projectionMatrix * modelViewMatrix * pose * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec3 shade;
      void main() {
        gl_FragColor = vec4(shade, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** A private copy of the bundled GLB; no live player skeleton or physics. */
export async function createSpectatorCrowd(bytes: ArrayBuffer) {
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  let geometry: THREE.BufferGeometry;
  let palette: THREE.DataTexture;
  try {
    const player = scene.getObjectByProperty('isSkinnedMesh', true);
    if (!(player instanceof THREE.SkinnedMesh) || player.skeleton.bones.length !== RIG_BONE_COUNT ||
        !player.geometry.hasAttribute('color') || !player.geometry.hasAttribute('skinWeight') ||
        !player.geometry.hasAttribute('skinIndex')) throw new Error('Incompatible crowd rig');
    palette = bakeCheers(scene, player.skeleton);
    geometry = player.geometry.clone();
  } finally {
    disposeModel(scene);
  }
  const tiers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: '#495966' }), ROWS * SECTIONS.length);
  const fans = new THREE.InstancedMesh(geometry, crowdMaterial(palette), tiers.count * SEATS);
  const placement = new THREE.Object3D();
  const color = new THREE.Color();
  let tier = 0, fan = 0;
  for (const yaw of SECTIONS) {
    placement.rotation.y = yaw;
    for (let row = 0; row < ROWS; row++) {
      const radius = BOUNDARY_RADIUS + 3 + row * DEPTH;
      const height = 0.6 + row * 0.95;
      placement.position.set(0, height / 2, 0);
      placement.translateZ(-radius);
      placement.scale.set(SEATS * SPACING, height, DEPTH);
      placement.updateMatrix();
      tiers.setMatrixAt(tier++, placement.matrix);
      for (let seat = 0; seat < SEATS; seat++) {
        const scale = 0.81 + 0.12 * ((fan * 7) % 13) / 12;
        placement.position.set(0, height + scale, 0);
        placement.translateZ(-radius);
        placement.translateX((seat - (SEATS - 1) / 2) * SPACING);
        placement.scale.setScalar(scale);
        placement.updateMatrix();
        fans.setMatrixAt(fan, placement.matrix);
        fans.setColorAt(fan, color.set(SHIRTS[(fan * 5 + row) % SHIRTS.length]));
        fan++;
      }
    }
  }
  return {
    tiers, fans,
    update(seconds: number, event: BoundaryEvent | null = null, nowMs = 0) {
      fans.material.uniforms.seconds.value = seconds;
      updateWave(fans.material.uniforms.wave.value, event, nowMs);
    },
    dispose() {
      palette.dispose();
      for (const mesh of [fans, tiers]) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
