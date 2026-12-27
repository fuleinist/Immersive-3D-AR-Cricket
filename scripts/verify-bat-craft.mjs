/**
 * Headless sanity check for services/batCraft.ts - the sculpted low-poly
 * willow bat constants, silhouette / spine profiles, grain / scuff /
 * roughness fields and the blade loft (issue #38, Phase 4 slice).
 *
 * The failures this harness exists for:
 *  - constants that put the atlas at the wrong size, the grip at the wrong
 *    roughness / metalness, or the scuff centre off the sweet spot;
 *  - batHalfWidth() losing its silhouette: not 0.048 at the shoulder, not
 *    0.052 at the toe, not flat 0.065 across the middle, above the max
 *    half-width, or accepting non-finite input;
 *  - batHalfThickness() losing its spine: not peaking at 0.040 near t = 0.35,
 *    exceeding the max, dipping below its ends, or accepting non-finite input;
 *  - buildBatBladeData() drifting out of the width / thickness bounds, leaving
 *    non-finite coordinates, losing the seam duplicate for UV wrapping, the
 *    y span, the back-ridge negative z, or emitting bad indices;
 *  - batWoodValue() no longer deterministic, bounded, varied across both axes,
 *    or still returning 0 for non-finite input;
 *  - batScuffAmount() losing its centre, its zero tail far from the ellipse,
 *    or its non-finite guard;
 *  - batRoughness() drifting off the clean-wood base or the scuffed endpoint;
 *  - the module picking up an import, require, browser global, clock or
 *    Math.random and no longer being pure;
 *  - BatMesh.tsx drifting away from the module (missing geometry wiring, no
 *    painted maps, no repeat wrapping, no sRGB, no disposal, grip constants
 *    or sticker bands removed, size scaling lost);
 *  - Avatar.tsx dropping BatMesh, or its batSpringRef / visualBatRef / EASY
 *    wireframe hitbox / physics body being touched;
 *  - package.json not registering the verify:bat-craft script.
 *
 * Run: npm run verify:bat-craft
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'bat-craft');

const SOURCES = ['services/batCraft.ts'];

/**
 * esbuild is preferred, but its service spawns a child with piped stdio, which
 * some sandboxes refuse (spawn EPERM). The fallback is the TypeScript compiler
 * API, which runs in-process.
 */
async function loadModule(relPath) {
  const outName = (p) => path.basename(p).replace(/\.ts$/, '.mjs');
  const outfile = path.join(cacheDir, outName(relPath));

  try {
    const { build } = await import('esbuild');
    await build({
      entryPoints: [path.join(root, relPath)],
      bundle: true,
      format: 'esm',
      platform: 'node',
      outfile,
      logLevel: 'silent',
    });
  } catch (e) {
    const ts = await import('typescript');
    await fs.mkdir(cacheDir, { recursive: true });
    for (const source of SOURCES) {
      const text = await fs.readFile(path.join(root, source), 'utf8');
      const js = ts
        .transpileModule(text, {
          compilerOptions: { target: 'ES2022', module: 'ESNext' },
        })
        .outputText.replace(/from\s+['"](\.[^'"]*)['"]/g, (_m, spec) => {
          return `from './${path.basename(spec).replace(/\.ts$/, '')}.mjs'`;
        });
      await fs.writeFile(path.join(cacheDir, outName(source)), js);
    }
  }
  return await import(pathToFileURL(outfile).href);
}

const {
  BAT_BLADE_LENGTH,
  BAT_BLADE_MAX_HALF_WIDTH,
  BAT_BLADE_MAX_HALF_THICKNESS,
  BAT_GRIP_LENGTH,
  BAT_GRIP_RADIUS,
  BAT_GRIP_ROUGHNESS,
  BAT_GRIP_METALNESS,
  BAT_GRIP_COLOR,
  BAT_WOOD_LIGHT,
  BAT_WOOD_DARK,
  BAT_SCUFF_COLOR,
  BAT_STICKER_COLORS,
  BAT_FINISH_WIDTH,
  BAT_FINISH_HEIGHT,
  BAT_SECTION_COUNT,
  BAT_SCUFF_U,
  BAT_SCUFF_V,
  batHalfWidth,
  batHalfThickness,
  batWoodValue,
  batScuffAmount,
  batRoughness,
  buildBatBladeData,
} = await loadModule('services/batCraft.ts');

let failures = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failures++;
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

const closeTo = (actual, expected, tolerance, label) => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${actual} to be within ${tolerance} of ${expected}`,
  );
};

const isHex = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);

await check('1 constants valid', async () => {
  assert.equal(BAT_BLADE_LENGTH, 0.8);
  assert.equal(BAT_BLADE_MAX_HALF_WIDTH, 0.065);
  assert.equal(BAT_BLADE_MAX_HALF_THICKNESS, 0.04);
  assert.equal(BAT_GRIP_LENGTH, 0.35);
  assert.equal(BAT_GRIP_RADIUS, 0.025);
  assert.equal(BAT_GRIP_ROUGHNESS, 0.85, 'grip must be matte rubber (0.85)');
  assert.equal(BAT_GRIP_METALNESS, 0, 'grip must not be metallic');
  assert.ok(isHex(BAT_GRIP_COLOR), `BAT_GRIP_COLOR not hex: ${BAT_GRIP_COLOR}`);
  assert.ok(isHex(BAT_WOOD_LIGHT), `BAT_WOOD_LIGHT not hex: ${BAT_WOOD_LIGHT}`);
  assert.ok(isHex(BAT_WOOD_DARK), `BAT_WOOD_DARK not hex: ${BAT_WOOD_DARK}`);
  assert.ok(isHex(BAT_SCUFF_COLOR), `BAT_SCUFF_COLOR not hex: ${BAT_SCUFF_COLOR}`);
  assert.ok(Array.isArray(BAT_STICKER_COLORS) && BAT_STICKER_COLORS.length === 3);
  for (const c of BAT_STICKER_COLORS) assert.ok(isHex(c), `sticker colour not hex: ${c}`);
  assert.equal(BAT_FINISH_WIDTH, 256);
  assert.equal(BAT_FINISH_HEIGHT, 512);
  assert.ok(Number.isInteger(BAT_FINISH_WIDTH) && BAT_FINISH_WIDTH > 0);
  assert.ok(Number.isInteger(BAT_FINISH_HEIGHT) && BAT_FINISH_HEIGHT > 0);
  assert.ok(Number.isInteger(BAT_SECTION_COUNT) && BAT_SECTION_COUNT >= 4);
  assert.ok(BAT_SCUFF_U > 0 && BAT_SCUFF_U < 1, 'scuff u must sit inside the atlas');
  assert.ok(BAT_SCUFF_V > 0 && BAT_SCUFF_V < 1, 'scuff v must sit inside the atlas');
  closeTo(BAT_SCUFF_U, 0.25, 1e-12, 'BAT_SCUFF_U');
  closeTo(BAT_SCUFF_V, 0.55, 1e-12, 'BAT_SCUFF_V');
});

await check('2 batHalfWidth silhouette bounds and non-finite clamp', async () => {
  closeTo(batHalfWidth(0), 0.048, 1e-12, 'shoulder half-width');
  closeTo(batHalfWidth(1), 0.052, 1e-12, 'toe half-width');
  for (const t of [0.45, 0.5, 0.6, 0.7, 0.75]) {
    closeTo(batHalfWidth(t), BAT_BLADE_MAX_HALF_WIDTH, 1e-12, `full width at t=${t}`);
  }
  for (let i = 0; i <= 200; i++) {
    const t = i / 200;
    const w = batHalfWidth(t);
    assert.ok(Number.isFinite(w), `half-width non-finite at t=${t}`);
    assert.ok(w > 0, `half-width not positive at t=${t}`);
    assert.ok(w <= BAT_BLADE_MAX_HALF_WIDTH + 1e-12, `half-width above max at t=${t}: ${w}`);
  }
  // Smooth blend between the plateau and the ends stays inside the bounds.
  for (const t of [0.1, 0.2, 0.3, 0.4, 0.8, 0.9]) {
    const w = batHalfWidth(t);
    assert.ok(w > 0.048 - 1e-12 && w <= BAT_BLADE_MAX_HALF_WIDTH + 1e-12, `blend out of range at t=${t}`);
  }
  // Non-finite input clamps to zero instead of poisoning the loft.
  assert.equal(batHalfWidth(Number.NaN), 0);
  assert.equal(batHalfWidth(Number.POSITIVE_INFINITY), 0);
  assert.equal(batHalfWidth(Number.NEGATIVE_INFINITY), 0);
  // Finite out-of-range input clamps to the nearest end.
  closeTo(batHalfWidth(-0.3), 0.048, 1e-12, 'negative t clamp');
  closeTo(batHalfWidth(1.7), 0.052, 1e-12, 'above-one t clamp');
});

await check('3 spine thickness peak and bounds', async () => {
  closeTo(batHalfThickness(0.35), BAT_BLADE_MAX_HALF_THICKNESS, 1e-12, 'ridge peak');
  const endThickness = batHalfThickness(0);
  closeTo(endThickness, batHalfThickness(1), 1e-12, 'ends must match');
  assert.ok(endThickness < BAT_BLADE_MAX_HALF_THICKNESS - 1e-9, 'ends must sit below the ridge');
  let peakT = 0;
  let peakV = -1;
  for (let i = 0; i <= 400; i++) {
    const t = i / 400;
    const h = batHalfThickness(t);
    assert.ok(Number.isFinite(h), `thickness non-finite at t=${t}`);
    assert.ok(h <= BAT_BLADE_MAX_HALF_THICKNESS + 1e-12, `thickness above max at t=${t}: ${h}`);
    if (t > 0.001 && t < 0.999) {
      assert.ok(h > endThickness - 1e-12, `thickness dips below its ends at t=${t}`);
    }
    if (h > peakV) {
      peakV = h;
      peakT = t;
    }
  }
  closeTo(peakT, 0.35, 0.02, 'peak location');
  assert.equal(batHalfThickness(Number.NaN), 0);
  assert.equal(batHalfThickness(Number.POSITIVE_INFINITY), 0);
  assert.equal(batHalfThickness(Number.NEGATIVE_INFINITY), 0);
});

await check('4 blade loft counts, finiteness and bounds', async () => {
  const { positions, uvs, indices } = buildBatBladeData();
  const rings = BAT_SECTION_COUNT + 1;
  const perRing = 9; // 8-point cross-section + duplicated seam vertex
  assert.equal(positions.length, rings * perRing * 3, 'position count');
  assert.equal(uvs.length, rings * perRing * 2, 'uv count');
  assert.equal(indices.length, BAT_SECTION_COUNT * 8 * 6, 'index count (two triangles per quad side)');
  for (const arr of [positions, uvs, indices]) {
    for (const x of arr) assert.ok(Number.isFinite(x), 'non-finite loft value');
  }
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    assert.ok(Math.abs(x) <= BAT_BLADE_MAX_HALF_WIDTH + 1e-12, `x out of bounds: ${x}`);
    assert.ok(Math.abs(z) <= BAT_BLADE_MAX_HALF_THICKNESS + 1e-12, `z out of bounds: ${z}`);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  closeTo(minY, 0, 1e-12, 'blade starts at the shoulder');
  closeTo(maxY, BAT_BLADE_LENGTH, 1e-12, 'blade ends at the toe');
  assert.ok(minZ < -0.035, `back spine ridge missing (min z = ${minZ})`);
  assert.ok(maxZ > 0.02, `front crown missing (max z = ${maxZ})`);
});

await check('5 blade loft seam wrap and valid indices', async () => {
  const { positions, uvs, indices } = buildBatBladeData();
  const rings = BAT_SECTION_COUNT + 1;
  const perRing = 9;
  for (let s = 0; s < rings; s++) {
    const base = s * perRing;
    for (let k = 0; k < perRing; k++) {
      closeTo(uvs[(base + k) * 2], k / 8, 1e-12, `ring ${s} seam u at k=${k}`);
    }
    // The seam duplicate must sit exactly on the first cross-section point.
    for (let c = 0; c < 3; c++) {
      assert.equal(
        positions[(base + 8) * 3 + c],
        positions[base * 3 + c],
        `ring ${s} seam position mismatch`,
      );
    }
  }
  const vertexCount = rings * perRing;
  for (const idx of indices) {
    assert.ok(Number.isInteger(idx), `non-integer index ${idx}`);
    assert.ok(idx >= 0 && idx < vertexCount, `index ${idx} outside [0, ${vertexCount})`);
  }
  // Two triangles per quad side, wound as a closed strip.
  assert.equal(indices.length % 6, 0);
  assert.equal(indices.length / 6, BAT_SECTION_COUNT * 8, 'quad count');
});

await check('6 wood grain deterministic, bounded, varied', async () => {
  closeTo(batWoodValue(0.3, 0.7), batWoodValue(0.3, 0.7), 0, 'determinism');
  let min = 1;
  let max = 0;
  const distinct = new Set();
  for (let iy = 0; iy < 32; iy++) {
    for (let ix = 0; ix < 32; ix++) {
      const value = batWoodValue(ix / 31, iy / 31);
      assert.ok(Number.isFinite(value), 'grain non-finite');
      assert.ok(value >= 0 && value <= 1, `grain out of [0, 1]: ${value}`);
      distinct.add(value.toFixed(6));
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  assert.ok(max - min > 0.15, `grain not varied enough: range ${max - min}`);
  assert.ok(distinct.size > 100, `grain too few distinct values: ${distinct.size}`);
  // Varies across BOTH axes, not just one.
  assert.notEqual(batWoodValue(0.1, 0.5), batWoodValue(0.9, 0.5), 'grain constant along u');
  assert.notEqual(batWoodValue(0.5, 0.1), batWoodValue(0.5, 0.9), 'grain constant along v');
  assert.equal(batWoodValue(Number.NaN, 0.5), 0);
  assert.equal(batWoodValue(0.5, Number.POSITIVE_INFINITY), 0);
  assert.equal(batWoodValue(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY), 0);
});

await check('7 scuff centre and zero tail', async () => {
  closeTo(batScuffAmount(BAT_SCUFF_U, BAT_SCUFF_V), 1, 1e-12, 'scuff centre');
  // Zero once outside the patch ellipse, on both axes.
  assert.equal(batScuffAmount(BAT_SCUFF_U + 0.095, BAT_SCUFF_V), 0, 'scuff leaks along u');
  assert.equal(batScuffAmount(BAT_SCUFF_U - 0.095, BAT_SCUFF_V), 0, 'scuff leaks along -u');
  assert.equal(batScuffAmount(BAT_SCUFF_U, BAT_SCUFF_V + 0.165), 0, 'scuff leaks along v');
  assert.equal(batScuffAmount(BAT_SCUFF_U, BAT_SCUFF_V - 0.165), 0, 'scuff leaks along -v');
  assert.equal(batScuffAmount(0.9, 0.1), 0, 'scuff far from the sweet spot');
  assert.equal(batScuffAmount(0.02, 0.98), 0, 'scuff far from the sweet spot');
  for (let iy = 0; iy <= 20; iy++) {
    for (let ix = 0; ix <= 20; ix++) {
      const value = batScuffAmount(ix / 20, iy / 20);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, `scuff out of [0, 1]: ${value}`);
    }
  }
  assert.equal(batScuffAmount(Number.NaN, 0.5), 0);
  assert.equal(batScuffAmount(0.25, Number.POSITIVE_INFINITY), 0);
});

await check('8 roughness bounded and higher in scuff', async () => {
  // Clean willow sits around the 0.45 base.
  const clean = batRoughness(0.8, 0.2);
  assert.ok(Math.abs(clean - 0.45) <= 0.06, `clean-wood roughness drifted: ${clean}`);
  // The scuffed sweet spot climbs toward 0.8.
  const scuffed = batRoughness(BAT_SCUFF_U, BAT_SCUFF_V);
  closeTo(scuffed, 0.8, 1e-9, 'scuffed roughness endpoint');
  assert.ok(scuffed > clean + 0.2, 'scuff must roughen the surface');
  for (let iy = 0; iy <= 24; iy++) {
    for (let ix = 0; ix <= 24; ix++) {
      const value = batRoughness(ix / 24, iy / 24);
      assert.ok(Number.isFinite(value) && value >= 0.4 && value <= 0.85, `roughness out of bounds: ${value}`);
    }
  }
  const bad = batRoughness(Number.NaN, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(bad) && bad >= 0.4 && bad <= 0.85, `non-finite roughness escaped: ${bad}`);
});

await check('9 module purity', async () => {
  const text = await fs.readFile(path.join(root, 'services/batCraft.ts'), 'utf8');
  for (const needle of [
    'import ',
    'require(',
    'Math.random',
    'Date.now',
    'performance.now',
    'setTimeout',
    'setInterval',
    'window',
    'document',
  ]) {
    assert.ok(!text.includes(needle), `batCraft.ts is not pure: contains ${needle}`);
  }
});

await check('10 module exports exactly the documented surface', async () => {
  const mod = await loadModule('services/batCraft.ts');
  const expected = [
    'BAT_BLADE_LENGTH',
    'BAT_BLADE_MAX_HALF_WIDTH',
    'BAT_BLADE_MAX_HALF_THICKNESS',
    'BAT_GRIP_LENGTH',
    'BAT_GRIP_RADIUS',
    'BAT_GRIP_ROUGHNESS',
    'BAT_GRIP_METALNESS',
    'BAT_GRIP_COLOR',
    'BAT_WOOD_LIGHT',
    'BAT_WOOD_DARK',
    'BAT_SCUFF_COLOR',
    'BAT_STICKER_COLORS',
    'BAT_FINISH_WIDTH',
    'BAT_FINISH_HEIGHT',
    'BAT_SECTION_COUNT',
    'BAT_SCUFF_U',
    'BAT_SCUFF_V',
    'batHalfWidth',
    'batHalfThickness',
    'batWoodValue',
    'batScuffAmount',
    'batRoughness',
    'buildBatBladeData',
  ].sort();
  const actual = Object.keys(mod).filter((k) => k !== 'default').sort();
  assert.deepEqual(actual, expected, 'export surface drifted');
});

await check('11 BatMesh.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components/BatMesh.tsx'), 'utf8');
  for (const needle of [
    "from '../services/batCraft'",
    'buildBatBladeData(',
    'new BufferGeometry()',
    "setAttribute('position'",
    "setAttribute('uv'",
    'setIndex(',
    'computeVertexNormals()',
    'new CanvasTexture(',
    'wrapS = RepeatWrapping',
    'wrapT = RepeatWrapping',
    'colorSpace = SRGBColorSpace',
    'map={albedoTexture}',
    'roughnessMap={roughnessTexture}',
    'color="white"',
    'roughness={1}',
    'metalness={0}',
    'side={DoubleSide}',
    'BAT_GRIP_RADIUS',
    'BAT_GRIP_LENGTH',
    'BAT_GRIP_ROUGHNESS',
    'BAT_GRIP_METALNESS',
    'BAT_GRIP_COLOR',
    'position={[0, -0.15, 0]}',
    'BAT_FINISH_WIDTH',
    'BAT_FINISH_HEIGHT',
    'batWoodValue(',
    'batScuffAmount(',
    'batRoughness(',
    'BAT_WOOD_LIGHT',
    'BAT_WOOD_DARK',
    'BAT_SCUFF_COLOR',
    'BAT_STICKER_COLORS',
    'planeGeometry',
    'scale={size}',
    'geometry.dispose()',
    'albedoTexture.dispose()',
    'roughnessTexture.dispose()',
    'useEffect',
    'useMemo',
  ]) {
    assert(text.includes(needle), `BatMesh.tsx is missing ${needle}`);
  }
  // Two painted atlases, both repeat-wrapped, and two sticker bands.
  assert.ok((text.match(/new CanvasTexture\(/g) || []).length >= 2, 'need albedo + roughness textures');
  assert.ok((text.match(/wrapS = RepeatWrapping/g) || []).length >= 2, 'both textures must wrap');
  assert.ok((text.match(/planeGeometry/g) || []).length >= 2, 'need two sticker bands');
});

await check('12 Avatar.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components/Avatar.tsx'), 'utf8');
  for (const needle of [
    "from './BatMesh'",
    '<BatMesh size={size} />',
    'batSpringRef',
    'visualBatRef',
    'GameMode.EASY',
    'wireframe',
    'useBox',
    'batPhysRef',
  ]) {
    assert(text.includes(needle), `Avatar.tsx is missing ${needle}`);
  }
  // The old box blade and plain cylinder handle must be gone.
  for (const gone of ['0.13 * size', '#eab308', '0.025 * size', '#111111']) {
    assert(!text.includes(gone), `Avatar.tsx still contains the old bat part ${gone}`);
  }
});

await check('13 package.json registers verify:bat-craft', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:bat-craft'],
    'node scripts/verify-bat-craft.mjs',
    'package.json does not register verify:bat-craft',
  );
});

process.exitCode = failures ? 1 : 0;