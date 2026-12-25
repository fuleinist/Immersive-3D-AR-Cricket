/**
 * Headless sanity check for services/pitchWear.ts - the pitch footmark wear
 * patch layout, the wear falloff, and the chalk crease texture specks
 * (issue #38, Phase 3 slice).
 *
 * The failures this harness exists for:
 *  - wear constants that put the pitch size, crease position, patch radii, or
 *    patch strengths outside the ranges the scene expects;
 *  - pitchWearPatches() losing a kind, dropping the mirror about z = 0,
 *    pushing a patch off the pitch, or sharing state between calls;
 *  - wear patches drifting away from the popping creases;
 *  - wearAlpha() leaving [0, 1], rising as the radial distance grows, or
 *    tripping over a non-finite radial;
 *  - chalkSpeckles() losing its determinism, escaping its bounds, or ignoring
 *    a non-positive count;
 *  - CricketGround.tsx drifting away from the module (missing imports, no
 *    paintChalk texture, no wear painting, a crease without the chalk map);
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - package.json not registering the verify:wear script.
 *
 * Run: npm run verify:wear
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'pitch-wear');

const SOURCES = ['services/pitchWear.ts'];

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
  PITCH_WEAR_LENGTH_M,
  PITCH_WEAR_WIDTH_M,
  PITCH_WEAR_CREASE_Z_M,
  GUARD_WEAR_X_M,
  GUARD_WEAR_RADIUS_M,
  BOWLER_WEAR_X_M,
  BOWLER_WEAR_RADIUS_M,
  FOLLOW_THROUGH_X_M,
  FOLLOW_THROUGH_Z_M,
  FOLLOW_THROUGH_RADIUS_M,
  GUARD_WEAR_STRENGTH,
  BOWLER_WEAR_STRENGTH,
  FOLLOW_THROUGH_STRENGTH,
  CHALK_BASE_COLOR,
  CHALK_SPECKLE_COLOR,
  CHALK_TEXTURE_WIDTH,
  CHALK_TEXTURE_HEIGHT,
  pitchWearPatches,
  wearAlpha,
  chalkSpeckles,
} = await loadModule('services/pitchWear.ts');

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

const isHex = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

await check('1 wear constants', async () => {
  assert.equal(PITCH_WEAR_LENGTH_M, 20.12, `PITCH_WEAR_LENGTH_M is ${PITCH_WEAR_LENGTH_M}, not 20.12`);
  assert.equal(PITCH_WEAR_WIDTH_M, 3.05, `PITCH_WEAR_WIDTH_M is ${PITCH_WEAR_WIDTH_M}, not 3.05`);
  assert.equal(PITCH_WEAR_CREASE_Z_M, 8.84, `PITCH_WEAR_CREASE_Z_M is ${PITCH_WEAR_CREASE_Z_M}, not 8.84`);
  assert.equal(GUARD_WEAR_X_M, 0.55, `GUARD_WEAR_X_M is ${GUARD_WEAR_X_M}, not 0.55`);
  assert.equal(BOWLER_WEAR_X_M, 0.22, `BOWLER_WEAR_X_M is ${BOWLER_WEAR_X_M}, not 0.22`);
  assert.equal(FOLLOW_THROUGH_X_M, -0.35, `FOLLOW_THROUGH_X_M is ${FOLLOW_THROUGH_X_M}, not -0.35`);
  assert.equal(FOLLOW_THROUGH_Z_M, 1.6, `FOLLOW_THROUGH_Z_M is ${FOLLOW_THROUGH_Z_M}, not 1.6`);
  for (const [label, radius] of [
    ['GUARD_WEAR_RADIUS_M', GUARD_WEAR_RADIUS_M],
    ['BOWLER_WEAR_RADIUS_M', BOWLER_WEAR_RADIUS_M],
    ['FOLLOW_THROUGH_RADIUS_M', FOLLOW_THROUGH_RADIUS_M],
  ]) {
    assert(radius > 0.05 && radius < 0.8, `${label} ${radius} left (0.05, 0.8)`);
  }
  for (const [label, strength] of [
    ['GUARD_WEAR_STRENGTH', GUARD_WEAR_STRENGTH],
    ['BOWLER_WEAR_STRENGTH', BOWLER_WEAR_STRENGTH],
    ['FOLLOW_THROUGH_STRENGTH', FOLLOW_THROUGH_STRENGTH],
  ]) {
    assert(strength > 0 && strength <= 1, `${label} ${strength} left (0, 1]`);
  }
  for (const color of [CHALK_BASE_COLOR, CHALK_SPECKLE_COLOR]) {
    assert(isHex(color), `chalk colour ${color} is not a hex string`);
  }
  assert(Number.isInteger(CHALK_TEXTURE_WIDTH) && CHALK_TEXTURE_WIDTH > 0, `CHALK_TEXTURE_WIDTH ${CHALK_TEXTURE_WIDTH} is not a positive integer`);
  assert(Number.isInteger(CHALK_TEXTURE_HEIGHT) && CHALK_TEXTURE_HEIGHT > 0, `CHALK_TEXTURE_HEIGHT ${CHALK_TEXTURE_HEIGHT} is not a positive integer`);
});

await check('2 pitchWearPatches count and kinds', async () => {
  const patches = pitchWearPatches();
  assert.equal(patches.length, 6, `expected 6 patches, got ${patches.length}`);
  for (const kind of ['guard', 'bowler', 'follow-through']) {
    const matches = patches.filter((patch) => patch.kind === kind);
    assert.equal(matches.length, 2, `${kind} appears ${matches.length} times, expected twice`);
  }
  const first = pitchWearPatches();
  const second = pitchWearPatches();
  assert.notEqual(first, second, 'pitchWearPatches() returned the same array twice');
  for (const patch of first) {
    patch.kind = 'guard';
    patch.x = -99;
    patch.z = -99;
    patch.radiusX = -99;
    patch.radiusZ = -99;
    patch.strength = -99;
  }
  const third = pitchWearPatches();
  assert.deepEqual(third, second, 'a mutated pitchWearPatches() result leaked into the next call');
});

await check('3 patches stay inside the pitch', async () => {
  for (const patch of pitchWearPatches()) {
    assert(
      Math.abs(patch.x) + patch.radiusX <= PITCH_WEAR_WIDTH_M / 2,
      `the ${patch.kind} patch at x=${patch.x} with radius ${patch.radiusX} sticks out of the pitch width`,
    );
    assert(
      Math.abs(patch.z) + patch.radiusZ <= PITCH_WEAR_LENGTH_M / 2,
      `the ${patch.kind} patch at z=${patch.z} with radius ${patch.radiusZ} sticks out of the pitch length`,
    );
  }
});

await check('4 patches mirror about z = 0', async () => {
  const patches = pitchWearPatches();
  for (const patch of patches) {
    const mirrors = patches.filter(
      (other) =>
        other !== patch &&
        other.kind === patch.kind &&
        other.x === patch.x &&
        other.radiusX === patch.radiusX &&
        other.radiusZ === patch.radiusZ &&
        other.strength === patch.strength &&
        other.z === -patch.z,
    );
    assert.equal(
      mirrors.length,
      1,
      `the ${patch.kind} patch at z=${patch.z} has ${mirrors.length} mirrors, expected exactly one`,
    );
  }
});

await check('5 wear sits at both creases', async () => {
  const patches = pitchWearPatches();
  for (const patch of patches.filter((p) => p.kind === 'guard')) {
    assert.equal(
      Math.abs(patch.z),
      PITCH_WEAR_CREASE_Z_M,
      `a guard patch sits at z=${patch.z}, not on a popping crease`,
    );
  }
  for (const patch of patches.filter((p) => p.kind === 'bowler')) {
    assert(
      Math.abs(patch.z) > PITCH_WEAR_CREASE_Z_M,
      `a bowler patch at z=${patch.z} is not beyond the popping crease`,
    );
    assert(
      Math.abs(patch.z) < PITCH_WEAR_LENGTH_M / 2,
      `a bowler patch at z=${patch.z} is off the pitch end`,
    );
  }
  for (const patch of patches.filter((p) => p.kind === 'follow-through')) {
    const distance = Math.abs(Math.abs(patch.z) - PITCH_WEAR_CREASE_Z_M);
    assert(
      distance >= 1 && distance <= 2.5,
      `a follow-through patch at z=${patch.z} is ${distance} m from the crease, outside [1, 2.5]`,
    );
  }
});

await check('6 wearAlpha falloff', async () => {
  assert.equal(wearAlpha(1, 0), 1, 'wearAlpha(1, 0) is not 1');
  assert.equal(wearAlpha(0.5, 0), 0.5, 'wearAlpha(0.5, 0) is not 0.5');
  assert.equal(wearAlpha(0.8, 1), 0, 'wearAlpha(0.8, 1) is not 0');
  assert.equal(wearAlpha(0.8, 2), 0, 'wearAlpha(0.8, 2) is not 0');
  assert.equal(wearAlpha(0.8, NaN), 0, 'wearAlpha(0.8, NaN) is not 0');
  for (let i = 0; i <= 30; i++) {
    const strength = -1 + i / 10;
    for (let j = 0; j <= 20; j++) {
      const radial = j / 10;
      const alpha = wearAlpha(strength, radial);
      assert(Number.isFinite(alpha), `wearAlpha(${strength}, ${radial}) is not finite`);
      assert(alpha >= 0 && alpha <= 1, `wearAlpha(${strength}, ${radial}) = ${alpha} left [0, 1]`);
    }
  }
  let previous = wearAlpha(BOWLER_WEAR_STRENGTH, 0);
  for (let i = 1; i <= 20; i++) {
    const radial = i / 10;
    const alpha = wearAlpha(BOWLER_WEAR_STRENGTH, radial);
    assert(alpha <= previous, `wearAlpha(${BOWLER_WEAR_STRENGTH}, ${radial}) = ${alpha} rose above ${previous}`);
    previous = alpha;
  }
});

await check('7 chalkSpeckles determinism and bounds', async () => {
  const a = chalkSpeckles(48);
  const b = chalkSpeckles(48);
  assert.equal(a.length, 48, `chalkSpeckles(48) returned ${a.length} specks`);
  assert.deepEqual(a, b, 'two chalkSpeckles(48) calls differ');
  for (const speck of a) {
    assert(speck.u >= 0 && speck.u < 1, `speck u=${speck.u} left [0, 1)`);
    assert(speck.v >= 0 && speck.v < 1, `speck v=${speck.v} left [0, 1)`);
    assert(speck.radius >= 0.008 && speck.radius <= 0.02, `speck radius=${speck.radius} left [0.008, 0.02]`);
    assert(speck.alpha >= 0.12 && speck.alpha <= 0.3, `speck alpha=${speck.alpha} left [0.12, 0.3]`);
  }
  assert.deepEqual(chalkSpeckles(0), [], 'chalkSpeckles(0) is not empty');
  assert.deepEqual(chalkSpeckles(-3), [], 'chalkSpeckles(-3) is not empty');
  assert.equal(chalkSpeckles(10).length, 10, 'chalkSpeckles(10) does not return ten specks');
});

await check('8 CricketGround.tsx wires the pitch wear and chalk', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'CricketGround.tsx'), 'utf8');
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/pitchWear'/);
  assert(importMatch, 'CricketGround.tsx does not import from services/pitchWear');
  for (const name of [
    'CHALK_BASE_COLOR',
    'CHALK_SPECKLE_COLOR',
    'CHALK_TEXTURE_HEIGHT',
    'CHALK_TEXTURE_WIDTH',
    'chalkSpeckles',
    'pitchWearPatches',
    'wearAlpha',
  ]) {
    assert(new RegExp(`\\b${name}\\b`).test(importMatch[1]), `the ${name} import is missing`);
  }
  for (const needle of [
    'paintChalk',
    'chalkSpeckles(48)',
    'pitchWearPatches()',
    'wearAlpha(',
    'map={chalkMap}',
    'chalkMap?.dispose()',
    'ctx.globalAlpha = speck.alpha',
    'patch.z - CREASE_Z',
  ]) {
    assert(text.includes(needle), `CricketGround.tsx is missing ${needle}`);
  }
  assert(
    !text.includes('patch.z + CREASE_Z'),
    'the wear patch translate adds CREASE_Z twice',
  );
});

await check('9 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'pitchWear.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('10 package.json registers verify:wear', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:wear'],
    'node scripts/verify-pitch-wear.mjs',
    'package.json does not register verify:wear',
  );
});

process.exitCode = failures ? 1 : 0;