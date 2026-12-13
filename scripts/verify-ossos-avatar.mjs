/**
 * Headless check for the Ossos-driven skinned avatar (issue #11, phase 2):
 * services/avatarRig.ts, scripts/build-avatar-glb.mjs, services/ossosCharacter.ts
 * and utils/glmatrix-three-bridge.ts.
 *
 *   1. glb          -> the generated model is a self-contained glTF 2.0 file, one
 *                      skin, every vertex fully weighted, every triangle outward
 *   2. committed    -> public/models/cricket-player.glb is the generator output
 *   3. armature     -> Ossos reads the skin into the same 17 bones, rest pose intact
 *   4. round trip   -> landmarks taken from a known pose give that pose back
 *   5. default pose -> bones aim at the standing-stance landmarks
 *   6. scale        -> avatar size only scales the output, never the pose
 *   7. bad input    -> NaN or collapsed landmarks keep the last good pose
 *   8. bridge       -> Three.js bones land where the Ossos pose says
 *   9. flag         -> the skinned avatar is opt-in via ?avatar=gltf
 *  10. determinism  -> same stream, same bones, bit for bit
 *
 * Run: npm run verify:avatar
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache');

await build({
  stdin: {
    contents: [
      "export * from './services/ossosCharacter.ts';",
      "export * from './services/avatarRig.ts';",
      "export * from './utils/glmatrix-three-bridge.ts';",
      "export { quat, vec3 } from 'gl-matrix';",
      "export * as THREE from 'three';",
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(cacheDir, 'ossos-avatar.bundle.mjs'),
  logLevel: 'silent',
});

const lib = await import(pathToFileURL(path.join(cacheDir, 'ossos-avatar.bundle.mjs')).href);
const { OssosCharacter, parseGlb, isSkinnedAvatarEnabled, syncPoseToBones, RIG_BONES, RIG_BONE_COUNT, quat, vec3, THREE } = lib;
const { buildAvatarGlb } = await import(pathToFileURL(path.join(root, 'scripts', 'build-avatar-glb.mjs')).href);

let failures = 0;
const report = (name, fn) => {
  try {
    fn();
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol, msg) => {
  for (let i = 0; i < 3; i++) near(a[i], b[i], tol, `${msg ?? ''}[${i}]`);
};

const glb = await buildAvatarGlb();
const glbBuf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
const idx = (name) => RIG_BONES.findIndex((b) => b.name === name);
const worldPos = (ch, name) => Array.from(ch.pose.bones[idx(name)].world.pos);

// --- 1. glb ------------------------------------------------------------------
report('glb: self-contained glTF 2.0 with one skin and 17 named joints', () => {
  const dv = new DataView(glbBuf);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'magic glTF');
  assert.equal(dv.getUint32(4, true), 2, 'version');
  assert.equal(dv.getUint32(8, true), glbBuf.byteLength, 'declared length');
  const { json } = parseGlb(glbBuf);
  assert.equal(json.asset.version, '2.0');
  assert.equal(json.skins.length, 1);
  assert.equal(json.skins[0].joints.length, RIG_BONE_COUNT);
  assert.deepEqual(json.skins[0].joints.map((n) => json.nodes[n].name), RIG_BONES.map((b) => b.name));
  assert.ok(!json.images && !json.textures, 'no external images');
  assert.ok(json.buffers.every((b) => b.uri === undefined), 'no external buffers');
});

report('glb: every vertex has weights summing to 1 on valid joints', () => {
  const { json, bin } = parseGlb(glbBuf);
  const prim = json.meshes[0].primitives[0];
  const read = (id, Type, n) => {
    const acc = json.accessors[id];
    const view = json.bufferViews[acc.bufferView];
    return { acc, data: new Type(bin, view.byteOffset ?? 0, acc.count * n) };
  };
  const joints = read(prim.attributes.JOINTS_0, Uint8Array, 4);
  const weights = read(prim.attributes.WEIGHTS_0, Float32Array, 4);
  const pos = read(prim.attributes.POSITION, Float32Array, 3);
  assert.equal(joints.acc.count, pos.acc.count);
  assert.ok(pos.acc.count > 200, 'vertex count');
  for (let v = 0; v < pos.acc.count; v++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      sum += weights.data[v * 4 + k];
      assert.ok(joints.data[v * 4 + k] < RIG_BONE_COUNT, `joint index vertex ${v}`);
      if (weights.data[v * 4 + k] === 0) assert.equal(joints.data[v * 4 + k], 0, 'unused slot points at joint 0');
    }
    near(sum, 1, 1e-5, `weight sum vertex ${v}`);
  }
});

report('glb: triangles are in range and face outward', () => {
  const { json, bin } = parseGlb(glbBuf);
  const prim = json.meshes[0].primitives[0];
  const f32 = (id, n) => {
    const acc = json.accessors[id];
    return new Float32Array(bin, json.bufferViews[acc.bufferView].byteOffset ?? 0, acc.count * n);
  };
  const pos = f32(prim.attributes.POSITION, 3);
  const nrm = f32(prim.attributes.NORMAL, 3);
  const iAcc = json.accessors[prim.indices];
  const tri = new Uint16Array(bin, json.bufferViews[iAcc.bufferView].byteOffset ?? 0, iAcc.count);
  assert.equal(tri.length % 3, 0);
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    assert.ok(a < pos.length / 3 && b < pos.length / 3 && c < pos.length / 3, 'index in range');
    const e1 = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]);
    const e2 = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const vn = [0, 1, 2].map((k) => nrm[a * 3 + k] + nrm[b * 3 + k] + nrm[c * 3 + k]);
    if (Math.hypot(...n) < 1e-9) continue; // sphere poles collapse to a point
    const dot = n[0] * vn[0] + n[1] * vn[1] + n[2] * vn[2];
    assert.ok(dot > 0, `triangle ${t / 3} faces inward`);
  }
});

report('glb: inverse bind matrices undo the rest pose', () => {
  const { json, bin } = parseGlb(glbBuf);
  const acc = json.accessors[json.skins[0].inverseBindMatrices];
  const m = new Float32Array(bin, json.bufferViews[acc.bufferView].byteOffset ?? 0, acc.count * 16);
  const rest = new Array(RIG_BONE_COUNT);
  RIG_BONES.forEach((b, i) => {
    const p = rest[b.parent] ?? [0, 0, 0];
    rest[i] = [p[0] + b.pos[0], p[1] + b.pos[1], p[2] + b.pos[2]];
    // Column-major translation lives in elements 12..14.
    nearVec([m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]], rest[i].map((v) => -v), 1e-6, b.name);
  });
});

// --- 2. committed ------------------------------------------------------------
report('committed: public/models/cricket-player.glb matches the generator', () => {
  const onDisk = readFileSync(path.join(root, 'public', 'models', 'cricket-player.glb'));
  assert.ok(Buffer.compare(onDisk, Buffer.from(glb)) === 0, 'run: npm run build:avatar-glb');
});

// --- 3. armature -------------------------------------------------------------
report('armature: Ossos reads the skin into the same bones and rest pose', () => {
  const ch = OssosCharacter.fromGlb(glbBuf);
  assert.equal(ch.arm.bones.length, RIG_BONE_COUNT);
  RIG_BONES.forEach((b, i) => {
    assert.equal(ch.arm.bones[i].name, b.name);
    assert.equal(ch.arm.bones[i].pidx, b.parent);
  });
  nearVec(worldPos(ch, 'LeftHand'), [-0.77, 0.55, 0], 1e-6, 'LeftHand');
  nearVec(worldPos(ch, 'RightFoot'), [0.12, -0.95, 0], 1e-6, 'RightFoot');
});

report('armature: a rig without a required bone is rejected', () => {
  const joints = RIG_BONES.map((b) => ({
    name: b.name === 'Head' ? 'Noggin' : b.name,
    parentIndex: b.parent < 0 ? null : b.parent,
    rotation: null, position: b.pos, scale: null,
  }));
  assert.throws(() => OssosCharacter.fromGltf({ getSkin: () => ({ joints }) }), /Head/);
  assert.throws(() => OssosCharacter.fromGltf({ getSkin: () => null }), /skin/);
});

// --- helpers for pose tests --------------------------------------------------
const L = (x, y, z) => ({ x, y, z });
/** Standing stance in avatar space: Avatar.tsx GET_DEFAULT_POSE with y, z negated. */
const standing = (s = 1) => ({
  nose: L(0, 0.85 * s, 0),
  lShoulder: L(-0.2 * s, 0.55 * s, 0), rShoulder: L(0.2 * s, 0.55 * s, 0),
  lElbow: L(-0.3 * s, 0.3 * s, 0.2 * s), rElbow: L(0.2 * s, 0.3 * s, -0.1 * s),
  lWrist: L(-0.2 * s, 0.1 * s, 0.4 * s), rWrist: L(0.141 * s, 0.182 * s, 0.136 * s), // 0.27 m past the elbow, like the rig's forearm
  lHip: L(-0.12 * s, 0, 0), rHip: L(0.12 * s, 0, 0),
  lKnee: L(-0.18 * s, -0.45 * s, -0.1 * s), rKnee: L(0.18 * s, -0.45 * s, -0.1 * s),
  lAnkle: L(-0.18 * s, -0.95 * s, 0), rAnkle: L(0.18 * s, -0.95 * s, 0),
});
const dir = (a, b) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const n = Math.hypot(...d);
  return d.map((v) => v / n);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const arr = (p) => [p.x, p.y, p.z];

// --- 4. round trip -----------------------------------------------------------
report('round trip: landmarks from a known pose reproduce every limb joint', () => {
  const truth = OssosCharacter.fromGlb(glbBuf);
  // A rigid torso turn plus arbitrary limb swings.
  const q = (ax, ay, az, deg) => quat.setAxisAngle(quat.create(), vec3.normalize(vec3.create(), [ax, ay, az]), (deg * Math.PI) / 180);
  truth.pose.setLocalRot('Hips', q(0.2, 1, 0.1, 55));
  truth.pose.setLocalPos('Hips', [0.1, 0.02, -0.05]);
  truth.pose.setLocalRot('LeftArm', q(0, 0.3, 1, 70));
  truth.pose.setLocalRot('LeftForeArm', q(0, 1, 0.2, -80));
  truth.pose.setLocalRot('RightArm', q(1, 0.2, 0.4, -50));
  truth.pose.setLocalRot('RightForeArm', q(0.3, 0, 1, 95));
  truth.pose.setLocalRot('LeftUpLeg', q(1, 0, 0.2, -35));
  truth.pose.setLocalRot('LeftLeg', q(1, 0, 0, 60));
  truth.pose.setLocalRot('RightUpLeg', q(1, 0, -0.3, 25));
  truth.pose.setLocalRot('RightLeg', q(1, 0.1, 0, 45));
  truth.pose.updateWorld();

  const P = (n) => L(...worldPos(truth, n));
  const joints = {
    nose: L(...worldPos(truth, 'Head').map((v, i) => v + (i === 1 ? 0.1 : 0))),
    lShoulder: P('LeftArm'), rShoulder: P('RightArm'),
    lElbow: P('LeftForeArm'), rElbow: P('RightForeArm'),
    lWrist: P('LeftHand'), rWrist: P('RightHand'),
    lHip: P('LeftUpLeg'), rHip: P('RightUpLeg'),
    lKnee: P('LeftLeg'), rKnee: P('RightLeg'),
    lAnkle: P('LeftFoot'), rAnkle: P('RightFoot'),
  };
  const ch = OssosCharacter.fromGlb(glbBuf);
  assert.equal(ch.update(joints, 1), true);
  for (const n of ['Hips', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']) {
    nearVec(worldPos(ch, n), worldPos(truth, n), 1e-4, n);
  }
});

// --- 5. default pose ---------------------------------------------------------
report('default pose: every limb bone aims along its landmark segment', () => {
  const j = standing();
  const ch = OssosCharacter.fromGlb(glbBuf);
  assert.equal(ch.update(j, 1), true);
  const pairs = [
    ['LeftArm', 'LeftForeArm', j.lShoulder, j.lElbow], ['LeftForeArm', 'LeftHand', j.lElbow, j.lWrist],
    ['RightArm', 'RightForeArm', j.rShoulder, j.rElbow], ['RightForeArm', 'RightHand', j.rElbow, j.rWrist],
    ['LeftUpLeg', 'LeftLeg', j.lHip, j.lKnee], ['LeftLeg', 'LeftFoot', j.lKnee, j.lAnkle],
    ['RightUpLeg', 'RightLeg', j.rHip, j.rKnee], ['RightLeg', 'RightFoot', j.rKnee, j.rAnkle],
  ];
  for (const [from, to, a, b] of pairs) {
    const got = dir(worldPos(ch, from), worldPos(ch, to));
    assert.ok(dot(got, dir(arr(a), arr(b))) > 0.99999, `${from} -> ${to}`);
  }
  // Fixed bone lengths put the wrists near, not exactly on, the landmarks.
  nearVec(worldPos(ch, 'LeftHand'), arr(j.lWrist), 0.1, 'LeftHand vs landmark');
  nearVec(worldPos(ch, 'RightHand'), arr(j.rWrist), 0.1, 'RightHand vs landmark');
  nearVec(worldPos(ch, 'LeftFoot'), arr(j.lAnkle), 0.05, 'LeftFoot vs landmark');
});

report('default pose: the head follows the nose and the hips follow the pelvis', () => {
  const j = standing();
  j.lHip = L(-0.1, 0.05, 0); j.rHip = L(0.14, 0.05, 0);
  const ch = OssosCharacter.fromGlb(glbBuf);
  ch.update(j, 1);
  nearVec(worldPos(ch, 'Hips'), [0.02, 0.05, 0], 1e-6, 'Hips');
  const j2 = standing();
  j2.nose = L(0.15, 0.8, 0.1);
  ch.update(j2, 1);
  const headUp = Array.from(vec3.transformQuat(vec3.create(), [0, 1, 0], ch.pose.bones[idx('Head')].world.rot));
  const want = dir([0, 0.55, 0], arr(j2.nose));
  assert.ok(dot(headUp, want) > 0.99999, 'head up axis points at the nose');
});

// --- 6. scale ----------------------------------------------------------------
report('scale: size scales landmarks out, so the pose is unchanged', () => {
  const a = OssosCharacter.fromGlb(glbBuf);
  const b = OssosCharacter.fromGlb(glbBuf);
  a.update(standing(1), 1);
  b.update(standing(0.8), 0.8);
  for (const bone of RIG_BONES) nearVec(worldPos(b, bone.name), worldPos(a, bone.name), 1e-5, bone.name);
});

// --- 7. bad input ------------------------------------------------------------
report('bad input: NaN and collapsed landmarks keep the last good pose', () => {
  const ch = OssosCharacter.fromGlb(glbBuf);
  assert.equal(ch.update(standing(), 1), true);
  const snapshot = ch.pose.bones.map((b) => Array.from(b.local.rot));
  const nan = standing(); nan.lWrist = L(NaN, 0, 0);
  assert.equal(ch.update(nan, 1), false, 'NaN rejected');
  const collapsed = standing(); collapsed.lElbow = collapsed.lShoulder;
  assert.equal(ch.update(collapsed, 1), false, 'zero-length segment rejected');
  const flat = standing(); flat.rShoulder = flat.lShoulder;
  assert.equal(ch.update(flat, 1), false, 'zero shoulder width rejected');
  assert.equal(ch.update(standing(), 0), false, 'zero scale rejected');
  ch.pose.bones.forEach((b, i) => assert.deepEqual(Array.from(b.local.rot), snapshot[i], b.name));
  for (const b of ch.pose.bones) for (const v of [...b.world.pos, ...b.world.rot]) assert.ok(Number.isFinite(v));
});

// --- 8. bridge ---------------------------------------------------------------
report('bridge: Three.js bones land where the Ossos pose says', () => {
  const ch = OssosCharacter.fromGlb(glbBuf);
  ch.update(standing(), 1);
  const bones = RIG_BONES.map((b) => Object.assign(new THREE.Bone(), { name: b.name }));
  RIG_BONES.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  syncPoseToBones(ch.pose, bones);
  bones[0].updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  bones.forEach((bone, i) => {
    bone.getWorldPosition(v);
    nearVec([v.x, v.y, v.z], Array.from(ch.pose.bones[i].world.pos), 1e-5, bone.name);
    bone.getWorldQuaternion(q);
    const w = ch.pose.bones[i].world.rot;
    near(Math.abs(q.x * w[0] + q.y * w[1] + q.z * w[2] + q.w * w[3]), 1, 1e-5, `${bone.name} rotation`);
  });
});

// --- 9. flag -----------------------------------------------------------------
report('flag: the skinned avatar is opt-in via ?avatar=gltf', () => {
  assert.equal(isSkinnedAvatarEnabled(''), false);
  assert.equal(isSkinnedAvatarEnabled('?avatar=procedural'), false);
  assert.equal(isSkinnedAvatarEnabled('?mode=easy'), false);
  assert.equal(isSkinnedAvatarEnabled('?avatar=gltf'), true);
  assert.equal(isSkinnedAvatarEnabled('?mode=easy&avatar=gltf'), true);
});

// --- 10. determinism ---------------------------------------------------------
report('determinism: two characters fed the same stream match bit for bit', () => {
  const a = OssosCharacter.fromGlb(glbBuf);
  const b = OssosCharacter.fromGlb(glbBuf);
  for (let f = 0; f < 60; f++) {
    const j = standing();
    j.rWrist = L(0.1 + 0.4 * Math.sin(f / 7), 0.1, 0.3 - 0.3 * Math.cos(f / 7));
    a.update(j, 1); b.update(j, 1);
  }
  a.pose.bones.forEach((bone, i) => {
    assert.deepEqual(Array.from(bone.local.rot), Array.from(b.pose.bones[i].local.rot), bone.name);
  });
});

console.log(failures === 0 ? '\nAll avatar checks passed.' : `\n${failures} avatar check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
