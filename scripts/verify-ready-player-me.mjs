/** Exercise a synthetic A-pose rig made solely from the bundled cricket GLB. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Matrix4, Quaternion, Vector3 } from 'three';

const outfile = fileURLToPath(new URL('../node_modules/.cache/local-avatar.mjs', import.meta.url));
await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `
      export * from './services/readyPlayerMe';
      export { OssosCharacter, parseGlb } from './services/ossosCharacter';`,
  },
  bundle: true, external: ['three'], platform: 'node', format: 'esm', outfile,
});
const { loadReadyPlayerMe, readyPlayerMeUrl, OssosCharacter, parseGlb } = await import(pathToFileURL(outfile));
const file = readFileSync(new URL('../public/models/cricket-player.glb', import.meta.url));
const bundled = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const character = OssosCharacter.fromGlb(bundled);
assert.equal(readyPlayerMeUrl('?avatar=gltf&skin=Player_1-a'), '/avatars/Player_1-a.glb');
assert.equal(readyPlayerMeUrl('?skin=abc.glb'), '/avatars/abc.glb');

function fixture(edit = () => {}) {
  const { json, bin } = parseGlb(bundled);
  const { nodes, skins: [skin] } = json;
  const lookup = name => nodes.findIndex(n => n.name === name);
  const node = name => nodes[lookup(name)];
  const turn = angle => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle).toArray();
  function insert(parent, name, children, angle = 0) {
    const indices = children.map(lookup);
    const index = nodes.push({ name, children: indices, rotation: turn(angle) }) - 1;
    node(parent).children = (node(parent).children ?? []).filter(i => !indices.includes(i)).concat(index);
    skin.joints.push(index);
  }
  insert('Spine1', 'Spine2', ['LeftArm', 'RightArm', 'Neck']);
  insert('Spine2', 'LeftShoulder', ['LeftArm'], 0.13);
  insert('Spine2', 'RightShoulder', ['RightArm'], -0.13);
  insert('LeftHand', 'LeftHandIndex1', [], 0.4);
  node('LeftArm').rotation = turn(0.58);
  node('RightArm').rotation = turn(-0.58);
  node('LeftForeArm').rotation = turn(-0.19);
  node('LeftUpLeg').rotation = turn(-0.09);
  node('Hips').translation = [0, 1.1, 0];
  const root = nodes.push({ name: 'Armature', translation: [1, 2, 3], scale: [2, 2, 2], children: [lookup('Hips')] }) - 1;
  json.scenes[0].nodes = [root, lookup('CricketPlayer')];
  for (const n of nodes) n.name = n.name.replace(/^(Left|Right)/, s => s === 'Left' ? 'Right' : 'Left');
  const matrices = [];
  function visit(index, parent) {
    const n = nodes[index];
    matrices[index] = parent.clone().multiply(new Matrix4().compose(
      new Vector3(...(n.translation ?? [0, 0, 0])), new Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(n.scale ?? [1, 1, 1])),
    ));
    for (const child of n.children ?? []) visit(child, matrices[index]);
  }
  visit(root, new Matrix4());
  const accessor = json.accessors[skin.inverseBindMatrices];
  const view = json.bufferViews[accessor.bufferView];
  const inverse = new Float32Array(skin.joints.flatMap(i => matrices[i].invert().toArray()));
  view.byteOffset = bin.byteLength;
  view.byteLength = inverse.byteLength;
  accessor.count = skin.joints.length;
  const binary = Buffer.concat([Buffer.from(bin), Buffer.from(inverse.buffer)]);
  json.buffers[0].byteLength = binary.length;
  edit(json);
  const text = JSON.stringify(json);
  const body = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    words(0x46546c67, 2, 28 + body.length + binary.length, body.length, 0x4e4f534a),
    body, words(binary.length, 0x004e4942), binary,
  ]);
}

const originalFetch = globalThis.fetch;
const requests = [];
let response;
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  return response;
};
try {
  for (const search of ['', '?skin=../bad', '?skin=//outside', '?skin=x&skin=y', '?skin=https://example.invalid/a.glb']) {
    assert.equal(await loadReadyPlayerMe(search, character.arm), null);
  }
  assert.equal(await loadReadyPlayerMe('?skin=test', character.arm, AbortSignal.abort()), null);
  assert.equal(requests.length, 0);
  const load = async res => {
    response = res;
    const count = requests.length;
    const avatar = await loadReadyPlayerMe('?skin=test', character.arm);
    assert.equal(requests.length, count + 1, 'no dependent fetches');
    const { url, options } = requests.at(-1);
    assert.equal(url, '/avatars/test.glb');
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    return avatar;
  };
  for (const invalid of [
    new Response(null, { status: 404 }),
    new Response('not a GLB'),
    new Response(fixture(j => { j.images = [{ uri: 'https://example.invalid/texture' }]; })),
    new Response(fixture(j => { j.buffers[0].uri = '/other.bin'; })),
    new Response(fixture(j => { j.nodes.find(n => n.name === 'Head').name = 'MissingHead'; })),
  ]) assert.equal(await load(invalid), null);
  console.log('PASS  local GLB only, missing asset and incompatible rig fallback, no dependent requests');

  const avatar = await load(new Response(fixture()));
  assert.ok(avatar);
  const bone = name => avatar.scene.getObjectByName(name);
  const pos = name => bone(name).getWorldPosition(new Vector3());
  const near = (a, b, msg) => assert.ok(a.distanceTo(b) < 1e-5, `${msg}: ${a.toArray()} vs ${b.toArray()}`);
  avatar.sync(character.pose);
  near(pos('Hips'), new Vector3(), 'bind hip origin');
  near(pos('RightHand').sub(pos('RightArm')), new Vector3(-0.57, 0, 0), 'A-pose -> T-pose');
  near(pos('RightFoot').sub(pos('RightUpLeg')), new Vector3(0, -0.95, 0), 'normalized leg');
  const visual = character.pose.clone();
  visual.setLocalPos('Hips', [1, 2, -1]).rotLocal('Hips', 32, 'y').rotLocal('Spine1', 12, 'x');
  visual.rotLocal('LeftArm', 40, 'z').rotLocal('LeftForeArm', 25, 'x').updateWorld();
  avatar.scene.scale.setScalar(1.7);
  for (let i = 0; i < 100; i++) avatar.sync(visual);
  near(pos('Hips'), new Vector3(1.7, 3.4, -1.7), 'size applied once');
  const source = name => new Vector3(...visual.get(name).world.pos);
  near(pos('RightHand').sub(pos('RightArm')), source('LeftHand').sub(source('LeftArm')).multiplyScalar(1.7),
    'use final blended pose, not the live input');
  assert.ok(Math.abs(bone('RightShoulder').rotation.z - 0.13) < 1e-6);
  assert.ok(Math.abs(bone('RightHandIndex1').rotation.z - 0.4) < 1e-6);
  const mesh = avatar.scene.getObjectByProperty('isSkinnedMesh', true);
  let disposed = 0;
  for (const item of [mesh.geometry, mesh.material]) item.addEventListener('dispose', () => disposed++);
  avatar.dispose();
  assert.equal(disposed, 2);
  console.log('PASS  synthetic A-pose, mirrored sides, extra bones, scale, visual pose sync and cleanup');
} finally {
  globalThis.fetch = originalFetch;
}
