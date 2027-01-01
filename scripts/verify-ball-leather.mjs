/**
 * Headless sanity check for services/ballLeather.ts - the stitched leather
 * seam constants and the scuff / roughness / stitch helpers (issue #38,
 * Phase 4 slice).
 *
 * The failures this harness exists for:
 *  - leather, seam and stitch constants that put the atlas at the wrong size
 *    or the wrong colours, or roughness bounds that no longer make sense;
 *  - scuffAmount() losing its smoothstep shape: not 0 at or below the ramp
 *    start, not 1 at or above the ramp end, not 0.5 at v = 0.5, not monotone,
 *    or accepting non-finite input;
 *  - leatherRoughness() drifting from the shiny / scuffed endpoints or from
 *    the scuff ramp it is supposed to follow;
 *  - seamStitchU() losing its uniform spacing, its mirror symmetry about
 *    0.5, or its rejection of bad counts and flooring of fractions;
 *  - seamStitchTilt() no longer alternating between the two lean directions;
 *  - leatherHeightAt() losing the flat / seam / stitch relief levels, its
 *    clamping, or its refusal of non-finite input;
 *  - leatherNormalAt() no longer unit length, no longer positive in z, no
 *    longer gentle across the full atlas (every texel's z above 0.82, the
 *    35 degree tilt bound), no longer tilting across the seam in the right
 *    direction (with CanvasTexture's default flipY the top edge of a raised
 *    band must tilt +Y), or accepting non-finite input;
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - Ball.tsx drifting away from the module (missing imports, no painted
 *    maps, no dispose, the normal map wiring removed, or the SWING tell
 *    removed);
 *  - package.json not registering the verify:leather script.
 *
 * Run: npm run verify:leather
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'ball-leather');

const SOURCES = ['services/ballLeather.ts'];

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
  BALL_LEATHER_WIDTH,
  BALL_LEATHER_HEIGHT,
  BALL_LEATHER_COLOR,
  BALL_LEATHER_SCUFF_COLOR,
  BALL_SEAM_COLOR,
  BALL_SEAM_BAND_PX,
  BALL_STITCH_COLOR,
  BALL_STITCH_COUNT,
  BALL_STITCH_LENGTH_PX,
  BALL_STITCH_WIDTH_PX,
  BALL_STITCH_TILT_RAD,
  BALL_ROUGHNESS_SHINY,
  BALL_ROUGHNESS_SCUFFED,
  BALL_SCUFF_START_V,
  BALL_SCUFF_END_V,
  BALL_SEAM_RELIEF,
  BALL_STITCH_RELIEF,
  BALL_NORMAL_STRENGTH,
  scuffAmount,
  leatherRoughness,
  seamStitchU,
  seamStitchTilt,
  leatherHeightAt,
  leatherNormalAt,
} = await loadModule('services/ballLeather.ts');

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

await check('1 ball leather constants', async () => {
  assert(
    Number.isInteger(BALL_LEATHER_WIDTH) && BALL_LEATHER_WIDTH > 0,
    `leather width ${BALL_LEATHER_WIDTH} is not a positive integer`,
  );
  assert(
    Number.isInteger(BALL_LEATHER_HEIGHT) && BALL_LEATHER_HEIGHT > 0,
    `leather height ${BALL_LEATHER_HEIGHT} is not a positive integer`,
  );
  assert(isHex(BALL_LEATHER_COLOR), `leather colour ${BALL_LEATHER_COLOR} is not a hex colour`);
  assert(
    isHex(BALL_LEATHER_SCUFF_COLOR),
    `scuff colour ${BALL_LEATHER_SCUFF_COLOR} is not a hex colour`,
  );
  assert(isHex(BALL_SEAM_COLOR), `seam colour ${BALL_SEAM_COLOR} is not a hex colour`);
  assert(isHex(BALL_STITCH_COLOR), `stitch colour ${BALL_STITCH_COLOR} is not a hex colour`);
  assert(
    Number.isInteger(BALL_SEAM_BAND_PX) && BALL_SEAM_BAND_PX >= 4 && BALL_SEAM_BAND_PX <= 12,
    `seam band ${BALL_SEAM_BAND_PX} is not an integer in [4, 12]`,
  );
  assert(
    Number.isInteger(BALL_STITCH_COUNT) && BALL_STITCH_COUNT >= 24 && BALL_STITCH_COUNT <= 96,
    `stitch count ${BALL_STITCH_COUNT} is not an integer in [24, 96]`,
  );
  assert(
    Number.isInteger(BALL_STITCH_LENGTH_PX) && BALL_STITCH_LENGTH_PX > 0,
    `stitch length ${BALL_STITCH_LENGTH_PX} is not a positive integer`,
  );
  assert(
    Number.isInteger(BALL_STITCH_WIDTH_PX) && BALL_STITCH_WIDTH_PX > 0,
    `stitch width ${BALL_STITCH_WIDTH_PX} is not a positive integer`,
  );
  assert(
    BALL_ROUGHNESS_SHINY > 0 && BALL_ROUGHNESS_SHINY < 0.5,
    `shiny roughness ${BALL_ROUGHNESS_SHINY} is not in (0, 0.5)`,
  );
  assert(
    BALL_ROUGHNESS_SCUFFED > 0.5 && BALL_ROUGHNESS_SCUFFED < 1,
    `scuffed roughness ${BALL_ROUGHNESS_SCUFFED} is not in (0.5, 1)`,
  );
  assert(
    BALL_ROUGHNESS_SCUFFED > BALL_ROUGHNESS_SHINY,
    'scuffed roughness is not above the shiny roughness',
  );
  assert(
    BALL_SCUFF_START_V > 0 && BALL_SCUFF_START_V < 1 && BALL_SCUFF_END_V > 0 && BALL_SCUFF_END_V < 1,
    `scuff ramp ends ${BALL_SCUFF_START_V} / ${BALL_SCUFF_END_V} are not both in (0, 1)`,
  );
  assert(
    BALL_SCUFF_START_V < BALL_SCUFF_END_V,
    'scuff ramp start is not below the ramp end',
  );
  assert(
    BALL_STITCH_TILT_RAD > 0.1 && BALL_STITCH_TILT_RAD < 1,
    `stitch tilt ${BALL_STITCH_TILT_RAD} is not in (0.1, 1)`,
  );
});

await check('2 scuffAmount smoothstep shape and clamping', async () => {
  assert.equal(scuffAmount(0), 0, 'scuffAmount(0) is not 0');
  assert.equal(scuffAmount(BALL_SCUFF_START_V), 0, 'scuffAmount at the ramp start is not 0');
  assert.equal(scuffAmount(1), 1, 'scuffAmount(1) is not 1');
  assert.equal(scuffAmount(BALL_SCUFF_END_V), 1, 'scuffAmount at the ramp end is not 1');
  closeTo(scuffAmount(0.5), 0.5, 1e-12, 'scuffAmount(0.5)');

  // Monotone non-decreasing across a full 0..1 sweep.
  let previous = -1;
  for (let i = 0; i <= 1000; i++) {
    const v = i / 1000;
    const amount = scuffAmount(v);
    assert(amount >= previous, `scuffAmount is not monotone non-decreasing at v = ${v}`);
    previous = amount;
  }

  // Values outside the range clamp to the endpoints, NaN is 0.
  assert.equal(scuffAmount(-1), 0, 'scuffAmount(-1) is not clamped to 0');
  assert.equal(scuffAmount(2), 1, 'scuffAmount(2) is not clamped to 1');
  assert.equal(scuffAmount(NaN), 0, 'scuffAmount(NaN) is not 0');
});

await check('3 leatherRoughness endpoints and ramp', async () => {
  closeTo(leatherRoughness(0), BALL_ROUGHNESS_SHINY, 1e-12, 'leatherRoughness(0)');
  closeTo(leatherRoughness(1), BALL_ROUGHNESS_SCUFFED, 1e-12, 'leatherRoughness(1)');

  for (const v of [0, 0.2, 0.44, 0.5, 0.56, 0.8, 1]) {
    const expected =
      BALL_ROUGHNESS_SHINY + (BALL_ROUGHNESS_SCUFFED - BALL_ROUGHNESS_SHINY) * scuffAmount(v);
    closeTo(leatherRoughness(v), expected, 1e-12, `leatherRoughness(${v})`);
  }

  // The roughness never leaves the shiny / scuffed bracket.
  for (let i = 0; i <= 100; i++) {
    const v = i / 100;
    const rough = leatherRoughness(v);
    assert(
      rough >= BALL_ROUGHNESS_SHINY - 1e-12 && rough <= BALL_ROUGHNESS_SCUFFED + 1e-12,
      `leatherRoughness(${v}) escapes [${BALL_ROUGHNESS_SHINY}, ${BALL_ROUGHNESS_SCUFFED}]`,
    );
  }
});

await check('4 seamStitchU spacing and mirror symmetry', async () => {
  const u = seamStitchU(12);
  assert.equal(u.length, 12, `expected 12 stitch centres, got ${u.length}`);
  for (let i = 0; i < 12; i++) {
    assert(u[i] > 0 && u[i] < 1, `stitch centre u[${i}] = ${u[i]} is outside (0, 1)`);
    closeTo(u[i], (i + 0.5) / 12, 1e-12, `u[${i}]`);
    if (i > 0) {
      assert(u[i] > u[i - 1], `stitch centres are not strictly increasing at ${i}`);
    }
  }
  for (let i = 1; i < 12; i++) {
    closeTo(u[i] - u[i - 1], 1 / 12, 1e-12, 'stitch spacing');
  }
  for (let i = 0; i < 6; i++) {
    closeTo(u[i] + u[11 - i], 1, 1e-12, `mirror pair u[${i}] + u[${11 - i}]`);
  }
  assert.equal(seamStitchU(48).length, 48, 'seamStitchU(48) did not return 48 centres');
});

await check('5 seamStitchU rejects bad counts and floors fractions', async () => {
  for (const count of [0, -2, NaN, Infinity]) {
    const centres = seamStitchU(count);
    assert(Array.isArray(centres), `seamStitchU(${count}) did not return an array`);
    assert.equal(centres.length, 0, `seamStitchU(${count}) should return []`);
  }
  const floored = seamStitchU(7.2);
  assert.equal(floored.length, 7, 'seamStitchU(7.2) did not floor to 7 stitches');
  assert.deepEqual(floored, seamStitchU(7), 'seamStitchU(7.2) does not match seamStitchU(7)');
});

await check('6 seamStitchTilt alternates sign', async () => {
  for (let i = 0; i <= 7; i++) {
    const tilt = seamStitchTilt(i);
    const expected = i % 2 === 0 ? -BALL_STITCH_TILT_RAD : BALL_STITCH_TILT_RAD;
    assert.equal(tilt, expected, `seamStitchTilt(${i}) is not the expected lean`);
    closeTo(Math.abs(tilt), BALL_STITCH_TILT_RAD, 1e-12, `magnitude of tilt(${i})`);
    if (i > 0) {
      assert(
        Math.sign(tilt) !== Math.sign(seamStitchTilt(i - 1)),
        `stitch tilt sign does not alternate at ${i}`,
      );
    }
  }
});

await check('7 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'ballLeather.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('8 Ball.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Ball.tsx'), 'utf8');
  assert(text.includes("from '../services/ballLeather'"), 'Ball.tsx does not import the module');
  for (const needle of [
    'paintBallLeather',
    'useMemo(() => paintBallLeather(), [])',
    'map={leather?.map}',
    'roughnessMap={leather?.roughnessMap}',
    'roughness={leather ? 1 : 0.3}',
    "color={leather ? 'white' : BALL_LEATHER_COLOR}",
    'leather?.map.dispose()',
    'leather?.roughnessMap.dispose()',
    'seamStitchU(BALL_STITCH_COUNT)',
    'seamStitchTilt(i)',
    'scuffAmount(v)',
    'leatherRoughness(v)',
    'new CanvasTexture(canvas)',
    'colorSpace = SRGBColorSpace',
    "releaseTell(delivery) === 'SWING'",
    'torusGeometry args={[visualRadius, 0.008, 6, 32]}',
  ]) {
    assert(text.includes(needle), `Ball.tsx is missing ${needle}`);
  }
});

await check('9 package.json registers verify:leather', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:leather'],
    'node scripts/verify-ball-leather.mjs',
    'package.json does not register verify:leather',
  );
});

await check('10 leatherHeightAt relief field', async () => {
  // The relief constants are bounded and the seam plus a stitch never exceed 1.
  assert(
    BALL_SEAM_RELIEF > 0.2 && BALL_SEAM_RELIEF <= 1,
    `seam relief ${BALL_SEAM_RELIEF} is not in (0.2, 1]`,
  );
  assert(
    BALL_STITCH_RELIEF > 0 && BALL_STITCH_RELIEF <= 1,
    `stitch relief ${BALL_STITCH_RELIEF} is not in (0, 1]`,
  );
  assert(
    BALL_SEAM_RELIEF + BALL_STITCH_RELIEF <= 1,
    'seam relief plus stitch relief exceeds 1',
  );
  assert(
    BALL_NORMAL_STRENGTH > 0 && BALL_NORMAL_STRENGTH < 2,
    `normal strength ${BALL_NORMAL_STRENGTH} is not in (0, 2)`,
  );

  // Flat leather is 0 away from the equator band.
  for (const [u, v] of [[0, 0], [0.25, 0.25], [0.5, 0.2], [0.75, 0.8], [1, 1]]) {
    assert.equal(leatherHeightAt(u, v), 0, `flat leather height at (${u}, ${v}) is not 0`);
  }

  // The seam centre reaches the seam relief (a stitch may sit on top of it)
  // and the height never leaves [0, 1].
  const seamCentre = leatherHeightAt(0.5, 0.5);
  assert(seamCentre > 0.2, `seam centre height ${seamCentre} is not above 0.2`);
  assert(seamCentre <= 1, `seam centre height ${seamCentre} exceeds 1`);
  let bandMax = 0;
  for (let i = 0; i <= 200; i++) {
    const v = 0.46 + (i / 200) * 0.08;
    const h = leatherHeightAt(0.5, v);
    assert(h >= 0 && h <= 1, `leatherHeightAt(0.5, ${v}) escapes [0, 1]`);
    bandMax = Math.max(bandMax, h);
  }
  assert(bandMax >= BALL_SEAM_RELIEF - 1e-12, `the seam band never reaches ${BALL_SEAM_RELIEF}`);

  // Every stitch centre stands above the seam-only height: the painted
  // rectangle adds BALL_STITCH_RELIEF on top of the seam there.
  const centres = seamStitchU(BALL_STITCH_COUNT);
  assert(centres.length > 0, 'seamStitchU returned no stitch centres');
  for (let i = 0; i < centres.length; i++) {
    const h = leatherHeightAt(centres[i], 0.5);
    assert(
      h > BALL_SEAM_RELIEF,
      `stitch ${i} height ${h} does not exceed the seam-only height ${BALL_SEAM_RELIEF}`,
    );
    assert(h <= 1, `stitch ${i} height ${h} exceeds 1`);
  }
  closeTo(
    leatherHeightAt(centres[0], 0.5),
    Math.min(1, BALL_SEAM_RELIEF + BALL_STITCH_RELIEF),
    1e-12,
    'stitch centre height',
  );

  // Non-finite input is safely 0, and out-of-range u/v clamp like scuffAmount.
  for (const [u, v] of [[NaN, 0.5], [0.5, NaN], [Infinity, 0.5], [-Infinity, -Infinity]]) {
    assert.equal(leatherHeightAt(u, v), 0, `leatherHeightAt(${u}, ${v}) is not 0`);
  }
  assert.equal(leatherHeightAt(-1, 0.5), leatherHeightAt(0, 0.5), 'u = -1 does not clamp to 0');
  assert.equal(leatherHeightAt(2, 0.5), leatherHeightAt(1, 0.5), 'u = 2 does not clamp to 1');
  assert.equal(leatherHeightAt(0.5, -3), leatherHeightAt(0.5, 0), 'v = -3 does not clamp to 0');
  assert.equal(leatherHeightAt(0.5, 4), leatherHeightAt(0.5, 1), 'v = 4 does not clamp to 1');
});

await check('11 leatherNormalAt tangent-space normals', async () => {
  // Flat leather: the normal points straight out of the surface.
  const flat = leatherNormalAt(0.25, 0.25);
  closeTo(flat.x, 0, 1e-12, 'flat normal x');
  closeTo(flat.y, 0, 1e-12, 'flat normal y');
  closeTo(flat.z, 1, 1e-12, 'flat normal z');

  // Non-finite input falls back to the flat normal instead of NaN.
  for (const [u, v] of [[NaN, 0.5], [0.5, NaN], [Infinity, 0.5], [0.5, -Infinity]]) {
    const n = leatherNormalAt(u, v);
    closeTo(n.x, 0, 1e-12, `non-finite normal x at (${u}, ${v})`);
    closeTo(n.y, 0, 1e-12, `non-finite normal y at (${u}, ${v})`);
    closeTo(n.z, 1, 1e-12, `non-finite normal z at (${u}, ${v})`);
  }

  // Every texel of the atlas gives a unit-length normal with positive z, and
  // the whole atlas stays gentle: the one-texel height differences scaled by
  // BALL_NORMAL_STRENGTH must never tilt a normal past 35 degrees from flat,
  // i.e. every normal keeps z > 0.82. The seam band tilts the normal in y and
  // the tilted stitch edges tilt it in x, so those tilts must still appear.
  let sawY = false;
  let sawX = false;
  for (let y = 0; y < BALL_LEATHER_HEIGHT; y++) {
    const v = (y + 0.5) / BALL_LEATHER_HEIGHT;
    for (let x = 0; x < BALL_LEATHER_WIDTH; x++) {
      const u = (x + 0.5) / BALL_LEATHER_WIDTH;
      const n = leatherNormalAt(u, v);
      const length = Math.sqrt(n.x * n.x + n.y * n.y + n.z * n.z);
      closeTo(length, 1, 1e-6, `normal length at texel (${x}, ${y})`);
      assert(n.z > 0, `normal z at texel (${x}, ${y}) is not positive`);
      assert(
        n.z > 0.82,
        `normal z at texel (${x}, ${y}) is ${n.z}, below the 0.82 floor ` +
          `(the relief is embossing harder than the 35 degree tilt bound)`,
      );
      if (Math.abs(n.y) > 0.1) sawY = true;
      if (Math.abs(n.x) > 0.1) sawX = true;
    }
  }
  assert(sawY, 'no sampled normal tilted in y across the seam band');
  assert(sawX, 'no sampled normal tilted in x at a stitch edge');

  // One pixel column across the seam on its own must produce a y tilt.
  const columnX = Math.floor(BALL_LEATHER_WIDTH / 2);
  let columnTilted = false;
  for (let y = 0; y < BALL_LEATHER_HEIGHT; y++) {
    const n = leatherNormalAt(
      (columnX + 0.5) / BALL_LEATHER_WIDTH,
      (y + 0.5) / BALL_LEATHER_HEIGHT,
    );
    if (Math.abs(n.y) > 0.1) {
      columnTilted = true;
      break;
    }
  }
  assert(columnTilted, `column x = ${columnX} produced no |y| > 0.1 across the seam`);

  // Orientation: v is the image-row coordinate (top-down rows) and
  // CanvasTexture's default flipY maps texture +V upward, so the top edge of
  // the raised seam - where height increases with v - must tilt green
  // positive and the lower edge negative; the old -slopeV sign engraved the
  // seam instead of embossing it.
  const u = (64 + 0.5) / BALL_LEATHER_WIDTH;
  const top = leatherNormalAt(u, (60 + 0.5) / BALL_LEATHER_HEIGHT);
  assert(
    top.y > 0.1,
    `normal y at the seam top edge (row 60) is ${top.y}, expected above 0.1 ` +
      '(a raised band top edge must tilt +Y under the default flipY)',
  );
  const bottom = leatherNormalAt(u, (68 + 0.5) / BALL_LEATHER_HEIGHT);
  assert(
    bottom.y < -0.1,
    `normal y at the seam lower edge (row 68) is ${bottom.y}, expected below -0.1`,
  );
});

await check('12 Ball.tsx normal map wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Ball.tsx'), 'utf8');
  for (const needle of [
    'leatherNormalAt(',
    'normalMap={leather?.normalMap}',
    'leather?.normalMap.dispose()',
    'normalMap: new CanvasTexture(normalCanvas)',
    'normalCanvas',
    'NoColorSpace',
  ]) {
    assert(text.includes(needle), `Ball.tsx is missing ${needle}`);
  }
  assert(
    text.includes('leatherMaps.normalMap.colorSpace = NoColorSpace'),
    'Ball.tsx does not mark the normal map as NoColorSpace',
  );
  assert(
    text.includes('new CanvasTexture(normalCanvas)'),
    'Ball.tsx does not wrap normalCanvas in a CanvasTexture',
  );
});

process.exitCode = failures ? 1 : 0;
