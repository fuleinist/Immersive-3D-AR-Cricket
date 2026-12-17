import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Matrix4, Vector3, FloatType, RGBAFormat } from 'three';

const outfile = fileURLToPath(new URL('../node_modules/.cache/crowd.mjs', import.meta.url));
await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `
      export * from './services/crowdSkin';
      export { RIG_BONES } from './services/avatarRig';
      export { BOUNDARY_RADIUS } from './services/groundLayout';`,
  },
  bundle: true, packages: 'external', platform: 'node', format: 'esm', outfile,
});
const { supportsCrowd, createSpectatorCrowd, RIG_BONES, BOUNDARY_RADIUS } = await import(pathToFileURL(outfile));
const caps = { isWebGL2: true, maxVertexTextures: 16, maxTextureSize: 4096 };
assert.ok(supportsCrowd(caps));
assert.ok(!supportsCrowd({ ...caps, isWebGL2: false }));
assert.ok(!supportsCrowd({ ...caps, maxVertexTextures: 0 }));
assert.ok(!supportsCrowd({ ...caps, maxTextureSize: RIG_BONES.length * 4 - 1 }));
await assert.rejects(createSpectatorCrowd(new ArrayBuffer(12)));
console.log('PASS  unsupported capabilities and invalid model rejected');

const glb = readFileSync(new URL('../public/models/cricket-player.glb', import.meta.url));
const crowd = await createSpectatorCrowd(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));
const { fans, tiers } = crowd;
assert.ok(fans.isInstancedMesh && tiers.isInstancedMesh);
assert.equal(fans.count, 96);
assert.equal(fans.instanceColor.count, fans.count);
for (const mesh of [fans, tiers]) {
  for (let i = 0; i < mesh.count; i++) {
    const matrix = new Matrix4();
    mesh.getMatrixAt(i, matrix);
    const pos = new Vector3().setFromMatrixPosition(matrix);
    assert.ok(Math.hypot(pos.x, pos.z) > BOUNDARY_RADIUS);
  }
}
const { uniforms } = fans.material;
const palette = uniforms.palette.value;
assert.ok(palette.isDataTexture);
assert.equal(palette.type, FloatType);
assert.equal(palette.format, RGBAFormat);
const { width, height, data } = palette.image;
assert.equal(width, 4 * RIG_BONES.length);
assert.ok(height > 1 && data.every(Number.isFinite));

// Read the same four adjacent texels as the shader and skin actual GLB vertices.
const { position, skinIndex, skinWeight } = fans.geometry.attributes;
function vertexAt(vertex, frame) {
  const result = new Vector3();
  for (let k = 0; k < 4; k++) {
    const weight = skinWeight.getComponent(vertex, k);
    if (!weight) continue;
    const joint = skinIndex.getComponent(vertex, k);
    const matrix = new Matrix4().fromArray(data, 4 * (frame * width + joint * 4));
    result.addScaledVector(new Vector3().fromBufferAttribute(position, vertex).applyMatrix4(matrix), weight);
  }
  return result;
}
function sample(joint, blended = false) {
  const index = RIG_BONES.findIndex(b => b.name === joint);
  for (let v = 0; v < position.count; v++) {
    if (skinIndex.getX(v) === index && (skinWeight.getY(v) > 0) === blended) return v;
  }
  assert.fail(`Missing test vertex: ${joint}`);
}
const hand = sample('LeftHand'), elbow = sample('LeftArm', true), foot = sample('LeftFoot');
const restFoot = new Vector3().fromBufferAttribute(position, foot);
for (let frame = 0; frame < height; frame++) {
  assert.ok(vertexAt(foot, frame).distanceTo(restFoot) < 1e-5);
  assert.ok(vertexAt(hand, frame).y > 0.8);
  assert.ok(vertexAt(hand, frame).distanceTo(vertexAt(hand, (frame + 1) % height)) < 0.15);
}
for (const vertex of [hand, elbow]) {
  assert.ok(vertexAt(vertex, height / 4).distanceTo(vertexAt(vertex, 3 * height / 4)) > 0.1);
}
console.log(`PASS  ${fans.count} instanced spectators, ${width}x${height} skin palette, weighted joints and loop seam`);

const versions = () => [palette.version, fans.instanceMatrix.version, fans.instanceColor.version];
const initial = versions();
crowd.update(1.25);
assert.equal(uniforms.seconds.value, 1.25);
const wave = () => uniforms.wave.value.toArray();
assert.deepEqual(wave(), [0, 0]);
for (const x of [40, -40]) {
  const event = { landingX: x, landingZ: -60, startMs: 1000 };
  crowd.update(1.2, event, 1200);
  assert.deepEqual(wave(), x > 0 ? [1, 0] : [0, 1]);
  crowd.update(1.5, event, 1500);
  assert.deepEqual(wave(), [1, 1]);
  crowd.update(3, event, 3000);
  assert.deepEqual(wave(), [0, 0], 'a later replay cannot restart the wave');
}
assert.deepEqual(versions(), initial, 'no per-frame texture or instance uploads');
const resources = [palette, fans, tiers, fans.geometry, tiers.geometry, fans.material, tiers.material];
const disposed = new Set();
for (const resource of resources) resource.addEventListener('dispose', () => disposed.add(resource));
crowd.dispose();
assert.equal(disposed.size, resources.length);
console.log('PASS  clock and directional wave uniforms; all crowd resources released');
