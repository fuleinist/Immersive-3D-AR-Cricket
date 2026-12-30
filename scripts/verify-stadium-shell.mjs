/**
 * Headless sanity check for services/stadiumShell.ts - the rim wall constants
 * and the floodlight tower / lamp grid helpers (issue #38, Phase 3 slice).
 *
 * The failures this harness exists for:
 *  - rim constants that put the wall at the wrong radius, height or colour,
 *    or a roughness outside [0, 1];
 *  - floodlightTowers() drifting from the four diagonals: a tower off the
 *    radius circle, yaws no longer PI/2 apart, a tower inside the 65 m
 *    boundary radius, or two towers sharing a quadrant;
 *  - floodlightLamps() losing its row-major order, its symmetry, its uniform
 *    spacing, or its head-rectangle bound, or accepting a count of zero, a
 *    negative count, or NaN;
 *  - floodlightLampGlow() mapping a preset to the wrong intensity;
 *  - StadiumShell.tsx drifting away from the module (missing imports, no rim
 *    wall, no tower map, lamps that no longer glow with the preset);
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - package.json not registering the verify:stadium script.
 *
 * Run: npm run verify:stadium
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'stadium-shell');

const SOURCES = ['services/stadiumShell.ts'];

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
  STADIUM_RIM_RADIUS_M,
  STADIUM_RIM_BASE_RADIUS_M,
  STADIUM_RIM_HEIGHT_M,
  STADIUM_RIM_COLOR,
  STADIUM_RIM_ROUGHNESS,
  FLOODLIGHT_COUNT,
  FLOODLIGHT_RADIUS_M,
  FLOODLIGHT_POLE_HEIGHT_M,
  FLOODLIGHT_POLE_RADIUS_M,
  FLOODLIGHT_HEAD_WIDTH_M,
  FLOODLIGHT_HEAD_HEIGHT_M,
  FLOODLIGHT_HEAD_DEPTH_M,
  FLOODLIGHT_LAMP_ROWS,
  FLOODLIGHT_LAMP_COLS,
  FLOODLIGHT_LAMP_MARGIN_M,
  FLOODLIGHT_LAMP_GLOW_DAYLIGHT,
  FLOODLIGHT_LAMP_GLOW_GOLDEN,
  FLOODLIGHT_LAMP_GLOW_NIGHT,
  floodlightTowers,
  floodlightLamps,
  floodlightLampGlow,
  STADIUM_STAND_TIERS,
  STADIUM_STAND_START_RADIUS_M,
  STADIUM_STAND_DEPTH_M,
  STADIUM_STAND_RISE_M,
  STADIUM_STAND_BASE_Y_M,
  STADIUM_STAND_COLOR,
  STADIUM_STAND_ROUGHNESS,
  STADIUM_STAND_SEGMENTS,
  stadiumStandTiers,
} = await loadModule('services/stadiumShell.ts');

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
  assert(
    Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} is not within ${tolerance} of ${expected}`,
  );
};

const isHex = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

await check('1 rim and floodlight constants', async () => {
  assert.equal(STADIUM_RIM_RADIUS_M, 84, 'rim top radius is not 84');
  assert.equal(STADIUM_RIM_BASE_RADIUS_M, 78, 'rim base radius is not 78');
  assert.equal(STADIUM_RIM_HEIGHT_M, 3.2, 'rim height is not 3.2');
  assert(isHex(STADIUM_RIM_COLOR), `rim colour ${STADIUM_RIM_COLOR} is not a hex colour`);
  assert.equal(STADIUM_RIM_COLOR, '#1e2a33', 'rim colour is not #1e2a33');
  assert(
    STADIUM_RIM_ROUGHNESS >= 0 && STADIUM_RIM_ROUGHNESS <= 1,
    `rim roughness ${STADIUM_RIM_ROUGHNESS} is outside [0, 1]`,
  );
  assert.equal(FLOODLIGHT_COUNT, 4, 'floodlight count is not 4');
  assert.equal(FLOODLIGHT_RADIUS_M, 86, 'floodlight radius is not 86');
  assert.equal(FLOODLIGHT_POLE_HEIGHT_M, 24, 'pole height is not 24');
  assert(FLOODLIGHT_POLE_RADIUS_M > 0, 'pole radius is not positive');
  assert(FLOODLIGHT_HEAD_WIDTH_M > 0, 'head width is not positive');
  assert(FLOODLIGHT_HEAD_HEIGHT_M > 0, 'head height is not positive');
  assert(FLOODLIGHT_HEAD_DEPTH_M > 0, 'head depth is not positive');
  assert.equal(FLOODLIGHT_LAMP_ROWS, 2, 'lamp rows are not 2');
  assert.equal(FLOODLIGHT_LAMP_COLS, 4, 'lamp cols are not 4');
  assert.equal(FLOODLIGHT_LAMP_MARGIN_M, 0.35, 'lamp margin is not 0.35');
  assert(
    FLOODLIGHT_LAMP_GLOW_NIGHT > FLOODLIGHT_LAMP_GLOW_GOLDEN &&
      FLOODLIGHT_LAMP_GLOW_GOLDEN > FLOODLIGHT_LAMP_GLOW_DAYLIGHT &&
      FLOODLIGHT_LAMP_GLOW_DAYLIGHT > 0,
    'glow constants do not satisfy night > golden > daylight > 0',
  );
});

await check('2 floodlightTowers sits on the four diagonals', async () => {
  const towers = floodlightTowers();
  assert.equal(towers.length, 4, `expected 4 towers, got ${towers.length}`);

  // Every tower stands on the floodlight radius circle.
  for (const tower of towers) {
    const distance = Math.hypot(tower.x, tower.z);
    closeTo(distance, FLOODLIGHT_RADIUS_M, 1e-9, 'tower distance from origin');
    closeTo(tower.x, FLOODLIGHT_RADIUS_M * Math.cos(tower.yaw), 1e-9, 'tower x');
    closeTo(tower.z, FLOODLIGHT_RADIUS_M * Math.sin(tower.yaw), 1e-9, 'tower z');
    assert(Number.isFinite(tower.x) && Number.isFinite(tower.z), 'tower position is not finite');
  }

  // Yaws are PI/2 apart once sorted.
  const yaws = towers.map((t) => t.yaw).sort((a, b) => a - b);
  for (let i = 1; i < yaws.length; i++) {
    closeTo(yaws[i] - yaws[i - 1], Math.PI / 2, 1e-9, 'yaw spacing');
  }

  // Every tower stands outside the 65 m boundary radius.
  for (const tower of towers) {
    assert(
      Math.hypot(tower.x, tower.z) > 65,
      `tower at (${tower.x}, ${tower.z}) is inside the 65 m boundary radius`,
    );
  }

  // The four towers land in four different quadrants.
  const quadrants = new Set(towers.map((t) => `${t.x > 0 ? '+' : '-'}${t.z > 0 ? '+' : '-'}`));
  assert.equal(quadrants.size, 4, 'the four towers do not cover four quadrants');
});

await check('3 floodlightLamps(4, 2) grid order, symmetry and bounds', async () => {
  const lamps = floodlightLamps(4, 2);
  assert.equal(lamps.length, 8, `expected 8 lamps, got ${lamps.length}`);
  for (const lamp of lamps) {
    assert(Number.isFinite(lamp.x) && Number.isFinite(lamp.y), 'lamp offset is not finite');
  }

  // Row-major: the first four share the lowest y with strictly increasing x.
  const row0 = lamps.slice(0, 4);
  const row1 = lamps.slice(4);
  for (const lamp of row0) {
    assert.equal(lamp.y, row0[0].y, 'row 0 lamps do not share the lowest y');
  }
  for (const lamp of row1) {
    assert.equal(lamp.y, row1[0].y, 'row 1 lamps do not share the highest y');
  }
  assert(row0[0].y < row1[0].y, 'row-major order is not bottom row first');
  for (let i = 1; i < 4; i++) {
    assert(row0[i].x > row0[i - 1].x, `row 0 x is not strictly increasing at ${i}`);
  }

  // Symmetric about 0 on both axes (exact mirror pairs).
  for (let i = 0; i < 4; i++) {
    assert.equal(row0[i].x, -row0[3 - i].x, `row 0 x is not symmetric at ${i}`);
    assert.equal(lamps[i].y, -lamps[7 - i].y, `y is not symmetric across rows at ${i}`);
  }

  // Uniform gaps on both axes.
  const xGaps = [];
  for (let i = 1; i < 4; i++) {
    xGaps.push(row0[i].x - row0[i - 1].x);
  }
  for (const gap of xGaps) {
    closeTo(gap, xGaps[0], 1e-9, 'x gap is not uniform');
  }
  const yGap = row1[0].y - row0[0].y;
  assert(yGap > 0, 'y gap is not positive');

  // Every lamp stays inside the usable head rectangle.
  const maxX = FLOODLIGHT_HEAD_WIDTH_M / 2 - FLOODLIGHT_LAMP_MARGIN_M;
  const maxY = FLOODLIGHT_HEAD_HEIGHT_M / 2 - FLOODLIGHT_LAMP_MARGIN_M;
  for (const lamp of lamps) {
    assert(
      Math.abs(lamp.x) <= maxX + 1e-9,
      `lamp x ${lamp.x} escapes the head width bound ${maxX}`,
    );
    assert(
      Math.abs(lamp.y) <= maxY + 1e-9,
      `lamp y ${lamp.y} escapes the head height bound ${maxY}`,
    );
  }
});

await check('4 floodlightLamps single column and row sit at 0', async () => {
  const singleColumn = floodlightLamps(1, 2);
  assert.equal(singleColumn.length, 2, 'floodlightLamps(1, 2) did not return 2 lamps');
  for (const lamp of singleColumn) {
    assert.equal(lamp.x, 0, 'a single column is not centred on x = 0');
  }
  const singleRow = floodlightLamps(2, 1);
  assert.equal(singleRow.length, 2, 'floodlightLamps(2, 1) did not return 2 lamps');
  for (const lamp of singleRow) {
    assert.equal(lamp.y, 0, 'a single row is not centred on y = 0');
  }
});

await check('5 floodlightLamps rejects bad counts and floors fractions', async () => {
  for (const [cols, rows] of [
    [0, 2],
    [2, 0],
    [-1, 2],
    [NaN, 2],
    [2, Infinity],
  ]) {
    const lamps = floodlightLamps(cols, rows);
    assert(Array.isArray(lamps), 'a bad count did not return an array');
    assert.equal(lamps.length, 0, `floodlightLamps(${cols}, ${rows}) should return []`);
  }
  const floored = floodlightLamps(4.9, 2.9);
  assert.equal(floored.length, 8, 'floodlightLamps(4.9, 2.9) did not floor to 4 x 2');
});

await check('6 floodlightLampGlow maps presets to intensities', async () => {
  assert.equal(floodlightLampGlow('night'), FLOODLIGHT_LAMP_GLOW_NIGHT, 'night glow is wrong');
  assert.equal(floodlightLampGlow('night'), 3.0, 'night glow is not 3.0');
  assert.equal(floodlightLampGlow('golden'), FLOODLIGHT_LAMP_GLOW_GOLDEN, 'golden glow is wrong');
  assert.equal(floodlightLampGlow('golden'), 1.1, 'golden glow is not 1.1');
  assert.equal(floodlightLampGlow('daylight'), FLOODLIGHT_LAMP_GLOW_DAYLIGHT, 'daylight glow is wrong');
  assert.equal(floodlightLampGlow('daylight'), 0.35, 'daylight glow is not 0.35');
  // Unknown strings fall back to the daylight value.
  assert.equal(floodlightLampGlow('dusk'), FLOODLIGHT_LAMP_GLOW_DAYLIGHT, 'unknown mode did not fall back to daylight');
});

await check('7 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'stadiumShell.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('8 StadiumShell.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'StadiumShell.tsx'), 'utf8');
  assert(text.includes("from '../services/stadiumShell'"), 'StadiumShell.tsx does not import the module');
  for (const needle of [
    'name="stadium-shell"',
    'floodlightTowers().map',
    'floodlightLamps(FLOODLIGHT_LAMP_COLS, FLOODLIGHT_LAMP_ROWS)',
    'emissiveIntensity={floodlightLampGlow(lighting)}',
    'toneMapped={false}',
    'side={BackSide}',
    'cylinderGeometry args={[STADIUM_RIM_RADIUS_M, STADIUM_RIM_BASE_RADIUS_M, STADIUM_RIM_HEIGHT_M, 64, 1, true]}',
    'STADIUM_RIM_COLOR',
    'STADIUM_RIM_ROUGHNESS',
    'FLOODLIGHT_LAMP_COLOR',
    'Math.atan2(-tower.x, -tower.z)',
  ]) {
    assert(text.includes(needle), `StadiumShell.tsx is missing ${needle}`);
  }
});

await check('9 Scene.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(
    text.includes("import { StadiumShell } from './StadiumShell';"),
    'Scene.tsx is missing the StadiumShell import',
  );
  assert(
    text.includes('<StadiumShell lighting={lightingPreset} />'),
    'Scene.tsx is missing the StadiumShell render line',
  );
});

await check('10 package.json registers verify:stadium', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:stadium'],
    'node scripts/verify-stadium-shell.mjs',
    'package.json does not register verify:stadium',
  );
});

await check('11 stand constants', async () => {
  assert.equal(STADIUM_STAND_TIERS, 3, 'stand tier count is not 3');
  assert.equal(
    STADIUM_STAND_START_RADIUS_M,
    STADIUM_RIM_RADIUS_M,
    'stand start radius does not equal the rim radius',
  );
  assert(STADIUM_STAND_DEPTH_M > 0, 'stand depth is not positive');
  assert(STADIUM_STAND_RISE_M > 0, 'stand rise is not positive');
  assert.equal(
    STADIUM_STAND_BASE_Y_M,
    STADIUM_RIM_HEIGHT_M,
    'stand base height does not equal the rim height',
  );
  assert(isHex(STADIUM_STAND_COLOR), `stand colour ${STADIUM_STAND_COLOR} is not a hex colour`);
  assert.equal(STADIUM_STAND_COLOR, '#26333f', 'stand colour is not #26333f');
  assert(
    STADIUM_STAND_ROUGHNESS >= 0 && STADIUM_STAND_ROUGHNESS <= 1,
    `stand roughness ${STADIUM_STAND_ROUGHNESS} is outside [0, 1]`,
  );
  assert(STADIUM_STAND_SEGMENTS > 0, 'stand segment count is not positive');
});

await check('12 stadiumStandTiers geometry', async () => {
  const tiers = stadiumStandTiers();
  assert.equal(tiers.length, STADIUM_STAND_TIERS, `expected ${STADIUM_STAND_TIERS} tiers, got ${tiers.length}`);
  assert.equal(tiers[0].innerRadiusM, STADIUM_STAND_START_RADIUS_M, 'first tier inner radius is not the start radius');

  let previousOuter = STADIUM_STAND_START_RADIUS_M;
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    assert.equal(tier.index, i, `tier ${i} has index ${tier.index}`);
    for (const value of [tier.innerRadiusM, tier.outerRadiusM, tier.baseYM, tier.topYM]) {
      assert(Number.isFinite(value), `tier ${i} has a non-finite field`);
    }
    closeTo(tier.innerRadiusM, STADIUM_STAND_START_RADIUS_M + i * STADIUM_STAND_DEPTH_M, 1e-9, `tier ${i} inner radius`);
    closeTo(tier.outerRadiusM, tier.innerRadiusM + STADIUM_STAND_DEPTH_M, 1e-9, `tier ${i} outer radius`);
    closeTo(tier.baseYM, STADIUM_STAND_BASE_Y_M + i * STADIUM_STAND_RISE_M, 1e-9, `tier ${i} base y`);
    closeTo(tier.topYM, tier.baseYM + STADIUM_STAND_RISE_M, 1e-9, `tier ${i} top y`);
    closeTo(tier.innerRadiusM, previousOuter, 1e-9, `tier ${i} inner radius does not continue the previous outer radius`);
    assert(tier.outerRadiusM > tier.innerRadiusM, `tier ${i} radii are not strictly increasing`);
    assert(tier.topYM > tier.baseYM, `tier ${i} does not rise`);
    if (i > 0) {
      assert(tier.outerRadiusM > tiers[i - 1].outerRadiusM, `tier ${i} outer radius does not exceed tier ${i - 1}`);
    }
    previousOuter = tier.outerRadiusM;
  }

  const last = tiers[tiers.length - 1];
  closeTo(
    last.outerRadiusM,
    STADIUM_STAND_START_RADIUS_M + STADIUM_STAND_TIERS * STADIUM_STAND_DEPTH_M,
    1e-9,
    'last tier outer radius',
  );
});

await check('13 StadiumShell.tsx stand wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'StadiumShell.tsx'), 'utf8');
  for (const needle of [
    'stadiumStandTiers().map',
    'STADIUM_STAND_COLOR',
    'STADIUM_STAND_ROUGHNESS',
    'STADIUM_STAND_SEGMENTS',
    'tier.outerRadiusM',
    'tier.innerRadiusM',
    'side={BackSide}',
  ]) {
    assert(text.includes(needle), `StadiumShell.tsx is missing ${needle}`);
  }
});

process.exitCode = failures ? 1 : 0;