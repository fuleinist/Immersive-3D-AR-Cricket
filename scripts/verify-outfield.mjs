/**
 * Headless sanity check for services/outfieldFinish.ts and the CricketGround
 * outfield wiring - the issue #38 (Phase 3 gap: outfield roughness map and
 * the subtle inner 30-yard circle tint) over the mown albedo stripes.
 *
 * The failures this harness exists for:
 *  - constants that drift out of their safe bands (a band wider than the
 *    period, roughness at or below zero, a tint that is not an rgba() value,
 *    a boundary sweep that is not a whole number of mow periods);
 *  - the mownBandAt wrap/unwrap table flipping (negative v, v >= 1, band vs
 *    base rows landing in the wrong half of the period);
 *  - turfRoughnessAt disagreeing with the band table or with the constants;
 *  - the inner circle radii losing their 30-yard/65-yard proportion or going
 *    non-square on a square canvas;
 *  - the module picking up a dependency (React, three, the DOM, a clock,
 *    require, a frame timestamp) and becoming untestable headlessly;
 *  - CricketGround.tsx drifting away from the module (the source guards):
 *    inline turf hex literals coming back, the roughness map not being wired
 *    to the turf material, the texture not being disposed, or the 30-yard
 *    tint ellipse missing;
 *  - package.json dropping verify:outfield or any of the neighbouring gates.
 *
 * Run: npm run verify:outfield
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'outfield-finish');

const SOURCES = ['services/outfieldFinish.ts', 'services/groundLayout.ts'];

/**
 * esbuild is preferred, but its service spawns a child with piped stdio, which
 * some sandboxes refuse (spawn EPERM). The fallback is the TypeScript compiler
 * API, which runs in-process. SOURCES carries groundLayout.ts so the relative
 * import resolves in the tsc fallback.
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
  MOW_BAND_M,
  MOW_PERIOD_M,
  TURF_BASE_COLOR,
  TURF_BAND_COLOR,
  TURF_BASE_ROUGHNESS,
  TURF_BAND_ROUGHNESS,
  INNER_CIRCLE_TINT,
  mownBandAt,
  turfRoughnessAt,
  innerCircleRadiiPx,
} = await loadModule('services/outfieldFinish.ts');
const { BOUNDARY_RADIUS, THIRTY_YARD_RADIUS } = await loadModule('services/groundLayout.ts');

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

await check('1 constants', async () => {
  assert(MOW_BAND_M > 0 && MOW_BAND_M < MOW_PERIOD_M, `MOW_BAND_M ${MOW_BAND_M} is not in (0, MOW_PERIOD_M)`);
  assert(
    (2 * BOUNDARY_RADIUS) % MOW_PERIOD_M === 0,
    `the ${2 * BOUNDARY_RADIUS} m sweep is not a whole number of ${MOW_PERIOD_M} m mow periods`,
  );
  assert(TURF_BAND_ROUGHNESS < TURF_BASE_ROUGHNESS, 'the band roughness is not below the base roughness');
  for (const [label, value] of [
    ['TURF_BASE_ROUGHNESS', TURF_BASE_ROUGHNESS],
    ['TURF_BAND_ROUGHNESS', TURF_BAND_ROUGHNESS],
  ]) {
    assert(value > 0.7 && value <= 1, `${label} ${value} is not in (0.7, 1]`);
  }
  assert(
    typeof INNER_CIRCLE_TINT === 'string' && INNER_CIRCLE_TINT.startsWith('rgba('),
    `INNER_CIRCLE_TINT ${INNER_CIRCLE_TINT} is not an rgba() colour`,
  );
});

await check('2 mownBandAt table', async () => {
  const table = [
    [0, true],
    [2.5 / 130, true],
    [5 / 130, false],
    [7.5 / 130, false],
    [12.5 / 130, true],
    [1, true],
    [-65 / 130, false],
    [1.02, true],
  ];
  for (const [v, expected] of table) {
    assert.equal(mownBandAt(v), expected, `mownBandAt(${v}) did not return ${expected}`);
  }
});

await check('3 turfRoughnessAt', async () => {
  // Band rows are slightly shinier than the base rows.
  assert.equal(turfRoughnessAt(0), TURF_BAND_ROUGHNESS, 'row 0 m is a band and lost the band roughness');
  assert.equal(turfRoughnessAt(2.5 / 130), TURF_BAND_ROUGHNESS, 'the 2.5 m band row lost the band roughness');
  assert.equal(turfRoughnessAt(5 / 130), TURF_BASE_ROUGHNESS, 'the 5 m row is base and got band roughness');
  assert.equal(turfRoughnessAt(7.5 / 130), TURF_BASE_ROUGHNESS, 'the 7.5 m row is base and got band roughness');
  assert.equal(turfRoughnessAt(12.5 / 130), TURF_BAND_ROUGHNESS, 'the 12.5 m band row lost the band roughness');
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    const expected = mownBandAt(v) ? TURF_BAND_ROUGHNESS : TURF_BASE_ROUGHNESS;
    assert.equal(turfRoughnessAt(v), expected, `turfRoughnessAt(${v}) drifted off the band table`);
  }
});

await check('4 innerCircleRadiiPx', async () => {
  const big = innerCircleRadiiPx(512, 1024);
  assert.ok(
    Math.abs(big.rx - (THIRTY_YARD_RADIUS / BOUNDARY_RADIUS) * 256) < 1e-6,
    `rx ${big.rx} is not the 30-yard fraction of half the width`,
  );
  assert.ok(
    Math.abs(big.ry - (THIRTY_YARD_RADIUS / BOUNDARY_RADIUS) * 512) < 1e-6,
    `ry ${big.ry} is not the 30-yard fraction of half the height`,
  );
  const square = innerCircleRadiiPx(200, 200);
  assert.equal(square.rx, square.ry, 'a square canvas must get square radii');
  assert.ok(big.rx > 0 && big.ry > 0 && square.rx > 0, 'the circle radii must be positive');
});

await check('5 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'outfieldFinish.ts'), 'utf8');
  assert(text.includes("from './groundLayout'"), 'the module does not import from groundLayout');
  for (const needle of ['react', 'three', 'window', 'document', 'require(', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('6 exports', async () => {
  for (const [name, fn] of [
    ['mownBandAt', mownBandAt],
    ['turfRoughnessAt', turfRoughnessAt],
    ['innerCircleRadiiPx', innerCircleRadiiPx],
  ]) {
    assert.equal(typeof fn, 'function', `${name} is not exported as a function`);
  }
  for (const [name, value] of [
    ['MOW_BAND_M', MOW_BAND_M],
    ['MOW_PERIOD_M', MOW_PERIOD_M],
    ['TURF_BASE_ROUGHNESS', TURF_BASE_ROUGHNESS],
    ['TURF_BAND_ROUGHNESS', TURF_BAND_ROUGHNESS],
  ]) {
    assert(Number.isFinite(value), `${name} ${value} is not a finite number`);
  }
  for (const [name, value] of [
    ['TURF_BASE_COLOR', TURF_BASE_COLOR],
    ['TURF_BAND_COLOR', TURF_BAND_COLOR],
    ['INNER_CIRCLE_TINT', INNER_CIRCLE_TINT],
  ]) {
    assert(typeof value === 'string' && value.length > 0, `${name} is not a non-empty string`);
  }
});

await check('7 CricketGround.tsx imports', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'CricketGround.tsx'), 'utf8');
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/outfieldFinish'/);
  assert(importMatch, 'CricketGround.tsx does not import from services/outfieldFinish');
  for (const name of [
    'mownBandAt',
    'turfRoughnessAt',
    'innerCircleRadiiPx',
    'INNER_CIRCLE_TINT',
    'TURF_BASE_COLOR',
    'TURF_BAND_COLOR',
  ]) {
    assert(new RegExp(`\\b${name}\\b`).test(importMatch[1]), `the ${name} import is missing`);
  }
  assert(!text.includes("'#3a6b35'"), 'the turf base hex literal is still inline');
  assert(!text.includes("'#406f39'"), 'the turf band hex literal is still inline');
});

await check('8 CricketGround.tsx roughness wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'CricketGround.tsx'), 'utf8');
  for (const needle of [
    'paintTurfRoughness()',
    'roughnessMap={turfRough}',
    'roughness={1}',
    "color={turf ? 'white' : TURF_BASE_COLOR}",
    'turfRough?.dispose()',
    'mownBandAt(',
    'turfRoughnessAt(',
  ]) {
    assert(text.includes(needle), `CricketGround.tsx is missing ${needle}`);
  }
});

await check('9 CricketGround.tsx inner circle', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'CricketGround.tsx'), 'utf8');
  for (const needle of ['innerCircleRadiiPx(', 'ctx.ellipse(', 'INNER_CIRCLE_TINT']) {
    assert(text.includes(needle), `CricketGround.tsx is missing ${needle}`);
  }
});

await check('10 package.json registers verify:outfield', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:outfield'],
    'node scripts/verify-outfield.mjs',
    'package.json does not register verify:outfield',
  );
});

await check('11 existing gates intact', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['verify:ground'], 'node scripts/verify-ground-layout.mjs', 'verify:ground drifted');
  assert.equal(pkg.scripts['verify:wear'], 'node scripts/verify-pitch-wear.mjs', 'verify:wear drifted');
  assert.equal(pkg.scripts['verify:lighting'], 'node scripts/verify-lighting.mjs', 'verify:lighting drifted');
  assert.equal(pkg.scripts['verify:post'], 'node scripts/verify-post-grade.mjs', 'verify:post drifted');
});

await check('12 module imports only groundLayout', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'outfieldFinish.ts'), 'utf8');
  const imports = text.match(/import /g) ?? [];
  assert.equal(imports.length, 1, `the module has ${imports.length} import statements, expected 1`);
  assert(
    /import\s*\{[^}]*\}\s*from\s*'\.\/groundLayout';/.test(text),
    'the single import is not the groundLayout import',
  );
});

process.exitCode = failures ? 1 : 0;
