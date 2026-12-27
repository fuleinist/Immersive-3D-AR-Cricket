/**
 * Headless sanity check for services/stumpsFinish.ts - the turned-wood grain
 * constants and the grain / roughness / sponsor-band helpers (issue #38,
 * Phase 4 slice) - plus the Stumps.tsx wiring that paints them.
 *
 * The failures this harness exists for:
 *  - finish, band and roughness constants that put the canvas at the wrong
 *    size or the wrong colours, or band / roughness bounds that no longer
 *    make sense;
 *  - woodGrainValue() losing its determinism or its [0, 1] bounds, accepting
 *    non-finite input, or becoming constant across u so the turned grain
 *    disappears;
 *  - stumpRoughness() drifting from the grain value or from its bounds;
 *  - inSponsorBand() dropping a band edge, or accepting NaN / Infinity;
 *  - sponsorMarkU() losing its uniform spacing, its mirror symmetry about
 *    0.5, or its rejection of bad counts and flooring of fractions;
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - Stumps.tsx drifting away from the module (missing imports, no painted
 *    maps, no dispose, the bail emissive zing removed, or the old flat grey
 *    material creeping back);
 *  - package.json not registering the verify:stumps-finish script.
 *
 * Run: npm run verify:stumps-finish
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'stumps-finish');

const SOURCES = ['services/stumpsFinish.ts'];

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
  STUMP_FINISH_WIDTH,
  STUMP_FINISH_HEIGHT,
  STUMP_WOOD_LIGHT,
  STUMP_WOOD_DARK,
  STUMP_BAND_COLOR,
  STUMP_BAND_TEXT_COLOR,
  STUMP_SPONSOR_TEXT,
  STUMP_GRAIN_LINES,
  STUMP_BAND_START_V,
  STUMP_BAND_END_V,
  STUMP_ROUGHNESS_MIN,
  STUMP_ROUGHNESS_MAX,
  woodGrainValue,
  stumpRoughness,
  inSponsorBand,
  sponsorMarkU,
} = await loadModule('services/stumpsFinish.ts');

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
    `${label}: expected ${expected}, got ${actual}`,
  );
};

const isHex = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/.test(s);

await check('1 stump finish constants', async () => {
  assert.equal(STUMP_FINISH_WIDTH, 128, 'finish canvas is not 128 wide');
  assert.equal(STUMP_FINISH_HEIGHT, 512, 'finish canvas is not 512 tall');
  assert(Number.isInteger(STUMP_FINISH_WIDTH) && STUMP_FINISH_WIDTH > 0);
  assert(Number.isInteger(STUMP_FINISH_HEIGHT) && STUMP_FINISH_HEIGHT > 0);

  assert(isHex(STUMP_WOOD_LIGHT), `STUMP_WOOD_LIGHT is not a hex colour: ${STUMP_WOOD_LIGHT}`);
  assert.equal(STUMP_WOOD_LIGHT, '#ead9b8', 'STUMP_WOOD_LIGHT drifted');
  assert(isHex(STUMP_WOOD_DARK), `STUMP_WOOD_DARK is not a hex colour: ${STUMP_WOOD_DARK}`);
  assert.equal(STUMP_WOOD_DARK, '#b89462', 'STUMP_WOOD_DARK drifted');
  assert(isHex(STUMP_BAND_COLOR), `STUMP_BAND_COLOR is not a hex colour: ${STUMP_BAND_COLOR}`);
  assert.equal(STUMP_BAND_COLOR, '#1e3a8a', 'STUMP_BAND_COLOR drifted');
  assert.equal(STUMP_BAND_TEXT_COLOR, '#f8fafc', 'STUMP_BAND_TEXT_COLOR drifted');
  assert.equal(STUMP_SPONSOR_TEXT, 'AR CRICKET', 'STUMP_SPONSOR_TEXT drifted');

  assert(Number.isInteger(STUMP_GRAIN_LINES) && STUMP_GRAIN_LINES > 0, 'grain lines must be a positive integer');
  assert.equal(STUMP_GRAIN_LINES, 28, 'STUMP_GRAIN_LINES drifted');

  assert(STUMP_BAND_START_V > 0 && STUMP_BAND_START_V < 1, 'band start must be inside (0, 1)');
  assert(STUMP_BAND_END_V > 0 && STUMP_BAND_END_V < 1, 'band end must be inside (0, 1)');
  assert(STUMP_BAND_START_V < STUMP_BAND_END_V, 'band start must be below band end');
  closeTo(STUMP_BAND_START_V, 0.68, 1e-12, 'STUMP_BAND_START_V');
  closeTo(STUMP_BAND_END_V, 0.82, 1e-12, 'STUMP_BAND_END_V');

  assert(STUMP_ROUGHNESS_MIN >= 0 && STUMP_ROUGHNESS_MIN <= 1, 'roughness min must be in [0, 1]');
  assert(STUMP_ROUGHNESS_MAX >= 0 && STUMP_ROUGHNESS_MAX <= 1, 'roughness max must be in [0, 1]');
  assert(STUMP_ROUGHNESS_MIN < STUMP_ROUGHNESS_MAX, 'roughness min must be below roughness max');
  closeTo(STUMP_ROUGHNESS_MIN, 0.52, 1e-12, 'STUMP_ROUGHNESS_MIN');
  closeTo(STUMP_ROUGHNESS_MAX, 0.86, 1e-12, 'STUMP_ROUGHNESS_MAX');
});

await check('2 woodGrainValue is deterministic and bounded', async () => {
  for (const [u, v] of [
    [0, 0],
    [0.25, 0.4],
    [0.5, 0.5],
    [0.75, 0.9],
    [1, 1],
  ]) {
    assert.equal(
      woodGrainValue(u, v),
      woodGrainValue(u, v),
      `woodGrainValue(${u}, ${v}) is not deterministic`,
    );
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i <= 200; i++) {
    for (let j = 0; j <= 200; j++) {
      const value = woodGrainValue(i / 200, j / 200);
      assert(Number.isFinite(value), `woodGrainValue(${i / 200}, ${j / 200}) is not finite`);
      assert(value >= 0 && value <= 1, `woodGrainValue(${i / 200}, ${j / 200}) left [0, 1]`);
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  assert(max - min > 0.5, `grain barely spreads: [${min}, ${max}]`);
});

await check('3 woodGrainValue rejects non-finite and varies across u', async () => {
  assert.equal(woodGrainValue(NaN, 0.5), 0, 'NaN u must give 0');
  assert.equal(woodGrainValue(0.5, NaN), 0, 'NaN v must give 0');
  assert.equal(woodGrainValue(Infinity, 0.5), 0, 'Infinity u must give 0');
  assert.equal(woodGrainValue(-Infinity, 0.5), 0, '-Infinity u must give 0');
  assert.equal(woodGrainValue(0.5, Infinity), 0, 'Infinity v must give 0');
  assert.equal(woodGrainValue(NaN, NaN), 0, 'NaN on both axes must give 0');

  for (const v of [0.1, 0.4, 0.7, 0.95]) {
    const seen = new Set();
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 64; i++) {
      const value = woodGrainValue(i / 64, v);
      seen.add(value.toFixed(6));
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
    assert(seen.size >= 6, `grain does not vary across u at v=${v} (only ${seen.size} distinct)`);
    assert(hi - lo > 0.3, `grain spread too small at v=${v}: [${lo}, ${hi}]`);
  }
});

await check('4 stumpRoughness tracks woodGrainValue inside its bounds', async () => {
  for (let i = 0; i <= 64; i++) {
    for (let j = 0; j <= 64; j++) {
      const u = i / 64;
      const v = j / 64;
      const grain = woodGrainValue(u, v);
      const expected = STUMP_ROUGHNESS_MIN + (STUMP_ROUGHNESS_MAX - STUMP_ROUGHNESS_MIN) * grain;
      closeTo(stumpRoughness(u, v), expected, 1e-12, `stumpRoughness(${u}, ${v})`);
      const rough = stumpRoughness(u, v);
      assert(
        rough >= STUMP_ROUGHNESS_MIN - 1e-12 && rough <= STUMP_ROUGHNESS_MAX + 1e-12,
        `stumpRoughness(${u}, ${v}) left its bounds`,
      );
    }
  }
  assert.equal(
    stumpRoughness(NaN, 0.5),
    STUMP_ROUGHNESS_MIN,
    'non-finite grain must sit at the roughness floor',
  );
});

await check('5 inSponsorBand includes both bounds and rejects the rest', async () => {
  assert.equal(inSponsorBand(STUMP_BAND_START_V), true, 'band start must be inside');
  assert.equal(inSponsorBand(STUMP_BAND_END_V), true, 'band end must be inside');
  assert.equal(
    inSponsorBand((STUMP_BAND_START_V + STUMP_BAND_END_V) / 2),
    true,
    'band middle must be inside',
  );
  assert.equal(inSponsorBand(STUMP_BAND_START_V - 1e-9), false, 'just below the band must be outside');
  assert.equal(inSponsorBand(STUMP_BAND_END_V + 1e-9), false, 'just above the band must be outside');
  assert.equal(inSponsorBand(0), false, 'v = 0 must be outside');
  assert.equal(inSponsorBand(1), false, 'v = 1 must be outside');
  assert.equal(inSponsorBand(NaN), false, 'NaN must be outside');
  assert.equal(inSponsorBand(Infinity), false, 'Infinity must be outside');
  assert.equal(inSponsorBand(-Infinity), false, '-Infinity must be outside');
});

await check('6 sponsorMarkU spacing and mirror symmetry', async () => {
  const pair = sponsorMarkU(2);
  assert.deepEqual(pair, [0.25, 0.75], 'the two component marks drifted');

  for (const count of [1, 3, 8, 12]) {
    const centres = sponsorMarkU(count);
    assert.equal(centres.length, count, `sponsorMarkU(${count}) has the wrong length`);
    let prev = -1;
    for (let i = 0; i < count; i++) {
      closeTo(centres[i], (i + 0.5) / count, 1e-12, `sponsorMarkU(${count})[${i}]`);
      assert(centres[i] > prev, `sponsorMarkU(${count}) is not strictly increasing`);
      prev = centres[i];
    }
    const spacing = centres[1] - centres[0] ?? 0;
    if (count > 1) {
      closeTo(spacing, 1 / count, 1e-12, `sponsorMarkU(${count}) spacing`);
    }
    for (let i = 0; i < count; i++) {
      closeTo(
        centres[i] + centres[count - 1 - i],
        1,
        1e-12,
        `sponsorMarkU(${count}) is not mirror-symmetric`,
      );
    }
  }
});

await check('7 sponsorMarkU rejects bad counts and floors fractions', async () => {
  for (const count of [0, -2, NaN, Infinity, -Infinity]) {
    assert.deepEqual(
      sponsorMarkU(count),
      [],
      `sponsorMarkU(${count}) must be empty`,
    );
  }
  assert.deepEqual(sponsorMarkU(0.5), [], 'a fractional count below 1 must floor to empty');
  assert.deepEqual(sponsorMarkU(7.9), sponsorMarkU(7), 'fractional counts must floor');
  assert.equal(sponsorMarkU(7.9).length, 7, '7.9 must floor to 7 marks');
  assert.deepEqual(sponsorMarkU(1), [0.5], 'a single mark sits at the centre');
});

await check('8 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'stumpsFinish.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `services/stumpsFinish.ts must not contain ${needle}`);
  }
  assert(!text.includes('Math.random'), 'services/stumpsFinish.ts must not read Math.random');
});

await check('9 Stumps.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Stumps.tsx'), 'utf8');
  for (const needle of [
    "from '../services/stumpsFinish'",
    'useMemo(() => paintStumpFinish(), [])',
    'new CanvasTexture(',
    'map={finish?.map}',
    'roughnessMap={finish?.roughnessMap}',
    'color="white"',
    'roughness={1}',
    'metalness={0}',
    'wrapS = RepeatWrapping',
    'colorSpace = SRGBColorSpace',
    'finish?.map.dispose()',
    'finish?.roughnessMap.dispose()',
    'inSponsorBand(v)',
    'sponsorMarkU(2)',
    'woodGrainValue(u, v)',
    'stumpRoughness(u, v)',
    'STUMP_GRAIN_LINES',
    'STUMP_WOOD_LIGHT',
    'STUMP_WOOD_DARK',
    'STUMP_BAND_COLOR',
    'STUMP_BAND_TEXT_COLOR',
    'STUMP_SPONSOR_TEXT',
    // Impact behaviour and colliders must survive the finish slice.
    'const STUMP_ARGS',
    'args={STUMP_ARGS}',
    'useCylinder',
    'visible={false}',
    'stumpRefs',
    'bailRefs',
    'advanceImpact(impact',
    'emissive="#ff1e1e"',
    'emissiveIntensity',
  ]) {
    assert(text.includes(needle), `Stumps.tsx is missing ${needle}`);
  }
  assert(
    !text.includes('color="#eeeeee"'),
    'Stumps.tsx still carries the old flat grey stump material',
  );
});

await check('10 package.json registers verify:stumps-finish', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:stumps-finish'],
    'node scripts/verify-stumps-finish.mjs',
    'package.json does not register verify:stumps-finish',
  );
});

process.exitCode = failures ? 1 : 0;
