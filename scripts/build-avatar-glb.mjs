/**
 * Generates public/models/cricket-player.glb: a minimal skinned humanoid for
 * the Ossos avatar (issue #11, phase 2).
 *
 * The model is built from code, so there is no third-party asset or licence to
 * track. The rig comes from services/avatarRig.ts. The mesh is a set of tubes
 * (torso, neck, arms, legs, feet) and spheres (head, gloves) in the rig's T
 * pose, smooth-skinned: rings at a joint share weight between the two bones,
 * so elbows, knees and the waist bend without gaps.
 *
 * Run: npm run build:avatar-glb
 * The output is deterministic; `npm run verify:avatar` checks the committed
 * file against it.
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache');

const SEGMENTS = 14;
const X = [1, 0, 0];
const Y = [0, 1, 0];
const Z = [0, 0, 1];

const linear = (hex) => [0, 2, 4].map((o) => {
  const c = parseInt(hex.slice(1 + o, 3 + o), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const COLOR = {
  body: linear('#f8fafc'),
  skin: linear('#e0b894'),
  glove: linear('#2563eb'),
  shoe: linear('#334155'),
};

const norm = (v) => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
};
const add = (a, b, sa = 1, sb = 1) => [a[0] * sa + b[0] * sb, a[1] * sa + b[1] * sb, a[2] * sa + b[2] * sb];

export async function buildAvatarGlb() {
  const rigFile = path.join(cacheDir, 'avatar-rig.bundle.mjs');
  await build({
    entryPoints: [path.join(root, 'services', 'avatarRig.ts')],
    bundle: true, format: 'esm', platform: 'node', outfile: rigFile, logLevel: 'silent',
  });
  const { RIG_BONES } = await import(pathToFileURL(rigFile).href);
  const boneIdx = (name) => {
    const i = RIG_BONES.findIndex((b) => b.name === name);
    if (i < 0) throw new Error(`unknown bone ${name}`);
    return i;
  };

  const rest = [];
  RIG_BONES.forEach((b, i) => {
    const p = b.parent < 0 ? [0, 0, 0] : rest[b.parent];
    rest[i] = [p[0] + b.pos[0], p[1] + b.pos[1], p[2] + b.pos[2]];
  });

  // --- mesh buffers -----------------------------------------------------------
  const pos = [];
  const nrm = [];
  const col = [];
  const jnt = [];
  const wgt = [];
  const tri = [];

  /** `weights` is [[boneName, weight], ...], at most four, summing to 1. */
  const vertex = (p, n, color, weights) => {
    if (weights.length > 4) throw new Error('more than 4 influences');
    const sum = weights.reduce((s, w) => s + w[1], 0);
    pos.push(...p);
    nrm.push(...norm(n));
    col.push(...color);
    for (let k = 0; k < 4; k++) {
      jnt.push(weights[k] ? boneIdx(weights[k][0]) : 0);
      wgt.push(weights[k] ? weights[k][1] / sum : 0);
    }
    return pos.length / 3 - 1;
  };

  /** Push a triangle, flipped if it faces against its vertex normals. */
  const triangle = (a, b, c) => {
    const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const N = (i) => [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
    const [pa, pb, pc] = [P(a), P(b), P(c)];
    const e1 = add(pb, pa, 1, -1);
    const e2 = add(pc, pa, 1, -1);
    const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const n = add(add(N(a), N(b)), N(c));
    const facing = face[0] * n[0] + face[1] * n[1] + face[2] * n[2];
    if (facing >= 0) tri.push(a, b, c);
    else tri.push(a, c, b);
  };

  /**
   * An elliptical tube through `rings` ({ c, ra, rb, w }); `A` and `B` span the
   * ring plane. Both ends are closed with a flat cap.
   */
  const tube = (A, B, color, rings) => {
    const base = [];
    rings.forEach((r) => {
      const ids = [];
      for (let j = 0; j < SEGMENTS; j++) {
        const t = (j / SEGMENTS) * Math.PI * 2;
        const [cs, sn] = [Math.cos(t), Math.sin(t)];
        const p = add(add(r.c, A, 1, cs * r.ra), B, 1, sn * r.rb);
        const n = add(A, B, cs / r.ra, sn / r.rb);
        ids.push(vertex(p, n, color, r.w));
      }
      base.push(ids);
    });
    for (let i = 0; i + 1 < base.length; i++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const j2 = (j + 1) % SEGMENTS;
        triangle(base[i][j], base[i][j2], base[i + 1][j2]);
        triangle(base[i][j], base[i + 1][j2], base[i + 1][j]);
      }
    }
    const axis = (from, to) => norm(add(to.c, from.c, 1, -1));
    const cap = (r, normal) => {
      const centre = vertex(r.c, normal, color, r.w);
      const ids = [];
      for (let j = 0; j < SEGMENTS; j++) {
        const t = (j / SEGMENTS) * Math.PI * 2;
        const p = add(add(r.c, A, 1, Math.cos(t) * r.ra), B, 1, Math.sin(t) * r.rb);
        ids.push(vertex(p, normal, color, r.w));
      }
      for (let j = 0; j < SEGMENTS; j++) triangle(centre, ids[j], ids[(j + 1) % SEGMENTS]);
    };
    const first = rings[0];
    const last = rings[rings.length - 1];
    const fwd = axis(first, last);
    cap(first, fwd.map((v) => -v));
    cap(last, fwd);
  };

  const sphere = (c, r, color, bone, stretchY = 1) => {
    const rows = 10;
    const ids = [];
    for (let i = 0; i <= rows; i++) {
      const phi = (i / rows) * Math.PI;
      const ring = [];
      for (let j = 0; j < SEGMENTS; j++) {
        const t = (j / SEGMENTS) * Math.PI * 2;
        const n = [Math.sin(phi) * Math.cos(t), Math.cos(phi), Math.sin(phi) * Math.sin(t)];
        ring.push(vertex([c[0] + n[0] * r, c[1] + n[1] * r * stretchY, c[2] + n[2] * r], n, color, [[bone, 1]]));
      }
      ids.push(ring);
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const j2 = (j + 1) % SEGMENTS;
        triangle(ids[i][j], ids[i + 1][j], ids[i + 1][j2]);
        triangle(ids[i][j], ids[i + 1][j2], ids[i][j2]);
      }
    }
  };

  const ring = (c, ra, rb, ...w) => ({ c, ra, rb, w });

  // Torso: hips -> spine -> chest, blended across the waist.
  tube(X, Z, COLOR.body, [
    ring([0, -0.02, 0], 0.16, 0.1, ['Hips', 1]),
    ring([0, 0.08, 0], 0.17, 0.11, ['Hips', 1]),
    ring([0, 0.15, 0], 0.155, 0.105, ['Hips', 0.5], ['Spine', 0.5]),
    ring([0, 0.25, 0], 0.15, 0.1, ['Spine', 1]),
    ring([0, 0.35, 0], 0.17, 0.11, ['Spine', 0.5], ['Spine1', 0.5]),
    ring([0, 0.45, 0], 0.2, 0.12, ['Spine1', 1]),
    ring([0, 0.56, 0], 0.2, 0.11, ['Spine1', 1]),
  ]);
  tube(X, Z, COLOR.skin, [
    ring([0, 0.55, 0], 0.05, 0.05, ['Neck', 1]),
    ring([0, 0.65, 0], 0.05, 0.05, ['Neck', 1]),
    ring([0, 0.74, 0], 0.05, 0.05, ['Head', 1]),
  ]);
  sphere([0, 0.85, 0], 0.1, COLOR.skin, 'Head', 1.1);

  // Arms and legs: one smooth tube per limb, bending at the elbow / knee.
  for (const [side, s] of [['Left', -1], ['Right', 1]]) {
    const arm = (d, r, ...w) => ring([s * d, 0.55, 0], r, r, ...w);
    tube(Y, Z, COLOR.skin, [
      arm(0.14, 0.06, ['Spine1', 1]),
      arm(0.2, 0.055, [`${side}Arm`, 1]),
      arm(0.35, 0.05, [`${side}Arm`, 1]),
      arm(0.5, 0.045, [`${side}Arm`, 0.5], [`${side}ForeArm`, 0.5]),
      arm(0.62, 0.04, [`${side}ForeArm`, 1]),
      arm(0.77, 0.033, [`${side}ForeArm`, 0.5], [`${side}Hand`, 0.5]),
    ]);
    sphere([s * 0.8, 0.55, 0], 0.055, COLOR.glove, `${side}Hand`);

    const leg = (y, r, ...w) => ring([s * 0.12, y, 0], r, r, ...w);
    tube(X, Z, COLOR.body, [
      leg(0.04, 0.085, ['Hips', 0.5], [`${side}UpLeg`, 0.5]),
      leg(-0.05, 0.085, [`${side}UpLeg`, 1]),
      leg(-0.25, 0.07, [`${side}UpLeg`, 1]),
      leg(-0.45, 0.06, [`${side}UpLeg`, 0.5], [`${side}Leg`, 0.5]),
      leg(-0.7, 0.05, [`${side}Leg`, 1]),
      leg(-0.95, 0.04, [`${side}Leg`, 0.5], [`${side}Foot`, 0.5]),
    ]);
    const foot = (z, y, ra, rb) => ring([s * 0.12, y, z], ra, rb, [`${side}Foot`, 1]);
    tube(X, Y, COLOR.shoe, [foot(-0.06, -0.96, 0.04, 0.04), foot(0.05, -0.975, 0.045, 0.025), foot(0.2, -0.975, 0.04, 0.025)]);
  }

  // --- binary payload ---------------------------------------------------------
  const ibm = new Float32Array(RIG_BONES.length * 16);
  rest.forEach((p, i) => {
    ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
  });
  const chunks = [
    { name: 'POSITION', data: new Float32Array(pos), type: 'VEC3', comp: 5126, target: 34962 },
    { name: 'NORMAL', data: new Float32Array(nrm), type: 'VEC3', comp: 5126, target: 34962 },
    { name: 'COLOR_0', data: new Float32Array(col), type: 'VEC3', comp: 5126, target: 34962 },
    { name: 'JOINTS_0', data: new Uint8Array(jnt), type: 'VEC4', comp: 5121, target: 34962 },
    { name: 'WEIGHTS_0', data: new Float32Array(wgt), type: 'VEC4', comp: 5126, target: 34962 },
    { name: 'indices', data: new Uint16Array(tri), type: 'SCALAR', comp: 5123, target: 34963 },
    { name: 'inverseBindMatrices', data: ibm, type: 'MAT4', comp: 5126 },
  ];
  const widths = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };
  let offset = 0;
  const bufferViews = [];
  const accessors = [];
  const parts = [];
  for (const c of chunks) {
    const bytes = new Uint8Array(c.data.buffer, c.data.byteOffset, c.data.byteLength);
    const padded = Math.ceil(bytes.length / 4) * 4;
    const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
    if (c.target) view.target = c.target;
    bufferViews.push(view);
    const acc = { bufferView: bufferViews.length - 1, componentType: c.comp, count: c.data.length / widths[c.type], type: c.type };
    if (c.name === 'POSITION') {
      acc.min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
      acc.max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
    }
    if (c.name === 'WEIGHTS_0') acc.normalized = false;
    accessors.push(acc);
    const out = new Uint8Array(padded);
    out.set(bytes);
    parts.push(out);
    offset += padded;
  }
  const bin = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) { bin.set(p, at); at += p.length; }
  const accessorOf = Object.fromEntries(chunks.map((c, i) => [c.name, i]));

  const children = RIG_BONES.map((_, i) => RIG_BONES.flatMap((b, k) => (b.parent === i ? [k] : [])));
  const nodes = RIG_BONES.map((b, i) => ({
    name: b.name,
    translation: b.pos,
    ...(children[i].length ? { children: children[i] } : {}),
  }));
  nodes.push({ name: 'CricketPlayer', mesh: 0, skin: 0 });

  const json = {
    asset: {
      version: '2.0',
      generator: 'scripts/build-avatar-glb.mjs',
      copyright: 'Generated in code for Immersive-3D-AR-Cricket. No third-party assets.',
    },
    scene: 0,
    scenes: [{ name: 'CricketPlayer', nodes: [0, nodes.length - 1] }],
    nodes,
    skins: [{
      name: 'CricketPlayerRig',
      skeleton: 0,
      joints: RIG_BONES.map((_, i) => i),
      inverseBindMatrices: accessorOf.inverseBindMatrices,
    }],
    meshes: [{
      name: 'CricketPlayer',
      primitives: [{
        attributes: {
          POSITION: accessorOf.POSITION, NORMAL: accessorOf.NORMAL, COLOR_0: accessorOf.COLOR_0,
          JOINTS_0: accessorOf.JOINTS_0, WEIGHTS_0: accessorOf.WEIGHTS_0,
        },
        indices: accessorOf.indices,
        material: 0,
      }],
    }],
    materials: [{ name: 'body', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.1, roughnessFactor: 0.6 } }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };

  // --- GLB container ----------------------------------------------------------
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = new Uint8Array(Math.ceil(jsonBytes.length / 4) * 4).fill(0x20);
  jsonPadded.set(jsonBytes);
  const total = 12 + 8 + jsonPadded.length + 8 + bin.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.set(jsonPadded, 20);
  const binAt = 20 + jsonPadded.length;
  dv.setUint32(binAt, bin.length, true);
  dv.setUint32(binAt + 4, 0x004e4942, true);
  glb.set(bin, binAt + 8);
  return glb;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const glb = await buildAvatarGlb();
  const out = path.join(root, 'public', 'models', 'cricket-player.glb');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, glb);
  console.log(`wrote ${path.relative(root, out)} (${glb.length} bytes)`);
}
