/**
 * Headless sanity check for services/lightingPresets.ts - the stadium lighting
 * presets (issue #38, Phase 2 slice: hemisphere light, lighting presets and a
 * shadow frustum cropped to the pitch).
 *
 * The failures this harness exists for:
 *  - a preset table that drifts from LIGHTING_PRESET_IDS, a missing label or
 *    a preset whose id does not match its key;
 *  - the ?light= flag parser losing the dusk -> golden mapping, dropping
 *    case-insensitivity, or accepting garbage instead of the default;
 *  - lightingFor handing back undefined (or the wrong preset) for an unknown
 *    id, so Venue would render with a broken rig;
 *  - light intensities or positions that leave the scene unlit or underground,
 *    or a shadow frustum that no longer covers the 20.12 m pitch;
 *  - the sky dome turning on for daylight (double sky) or off for golden and
 *    night (black sky);
 *  - Venue.tsx or Scene.tsx drifting away from the preset module (the source
 *    guards), including the old ambientLight / dusk= wiring coming back.
 *
 * Run: npm run verify:lighting
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'lighting-presets');

const SOURCES = ['services/lightingPresets.ts'];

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
  LIGHTING_PRESET_IDS,
  DEFAULT_LIGHTING_PRESET,
  LIGHTING_PRESETS,
  SHADOW_HALF_EXTENT_M,
  SHADOW_NEAR_M,
  SHADOW_FAR_M,
  parseLightingPreset,
  lightingFor,
} = await loadModule('services/lightingPresets.ts');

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

await check('1 preset table', async () => {
  assert.deepEqual([...LIGHTING_PRESET_IDS], ['daylight', 'golden', 'night'], 'the preset id list drifted');
  const keys = Object.keys(LIGHTING_PRESETS).sort();
  assert.deepEqual(keys, ['daylight', 'golden', 'night'], 'the preset table keys drifted');
  for (const key of keys) {
    assert.equal(LIGHTING_PRESETS[key].id, key, `the ${key} preset does not carry its own id`);
  }
  const labels = keys.map((key) => LIGHTING_PRESETS[key].label);
  for (const label of labels) {
    assert(typeof label === 'string' && label.length > 0, 'a preset label is empty');
  }
  assert.equal(new Set(labels).size, labels.length, 'two presets share a label');
  assert.equal(DEFAULT_LIGHTING_PRESET, 'daylight', 'the default preset is not daylight');
});

await check('2 parse ?light= table', async () => {
  assert.equal(parseLightingPreset('?light=daylight'), 'daylight');
  assert.equal(parseLightingPreset('?light=golden'), 'golden');
  assert.equal(parseLightingPreset('?light=night'), 'night');
  assert.equal(parseLightingPreset('?light=dusk'), 'golden', 'the pre-preset dusk flag does not map to golden');
  assert.equal(parseLightingPreset('?light=NIGHT'), 'night', 'the parser is not case-insensitive');
  assert.equal(parseLightingPreset('?light=bogus'), 'daylight', 'an unknown value did not fall back to the default');
  assert.equal(parseLightingPreset(''), 'daylight', 'an empty search did not fall back to the default');
  assert.equal(parseLightingPreset('?coach=on&light=night'), 'night', 'the flag is not read out of a longer query');
  assert.equal(parseLightingPreset(null), 'daylight', 'a null search did not fall back to the default');
  assert.equal(parseLightingPreset(undefined), 'daylight', 'an undefined search did not fall back to the default');
  assert.equal(parseLightingPreset('?light='), 'daylight', 'an empty light value did not fall back to the default');
  assert.equal(parseLightingPreset('light=night'), 'night', 'a search without the leading ? is not parsed');
});

await check('3 lightingFor fallbacks', async () => {
  assert.equal(lightingFor('night'), LIGHTING_PRESETS.night);
  assert.equal(lightingFor('golden'), LIGHTING_PRESETS.golden);
  assert.equal(lightingFor('nope'), LIGHTING_PRESETS.daylight, 'an unknown id did not fall back to daylight');
  assert.equal(lightingFor(null), LIGHTING_PRESETS.daylight, 'null did not fall back to daylight');
  assert.equal(lightingFor(undefined), LIGHTING_PRESETS.daylight, 'undefined did not fall back to daylight');
  assert.equal(lightingFor(DEFAULT_LIGHTING_PRESET), LIGHTING_PRESETS.daylight);
});

await check('4 preset numbers are sane', async () => {
  for (const id of LIGHTING_PRESET_IDS) {
    const preset = LIGHTING_PRESETS[id];
    assert(
      preset.hemisphere.intensity > 0 && preset.hemisphere.intensity <= 1,
      `${id}: hemisphere intensity ${preset.hemisphere.intensity} left (0, 1]`,
    );
    assert(preset.key.intensity > 0.5, `${id}: key intensity ${preset.key.intensity} is not above 0.5`);
    assert(preset.fill.intensity > 0, `${id}: fill intensity ${preset.fill.intensity} is not positive`);
    for (const which of ['key', 'fill']) {
      const position = preset[which].position;
      assert(Array.isArray(position) && position.length === 3, `${id}: ${which}.position is not a 3-tuple`);
      for (const value of position) {
        assert(Number.isFinite(value), `${id}: ${which}.position holds a non-finite value`);
      }
    }
    assert(preset.key.position[1] > 0, `${id}: the key light sits at or below ground level`);
    assert.notEqual(preset.hemisphere.sky, preset.hemisphere.ground, `${id}: hemisphere sky and ground are identical`);
    for (const color of [preset.hemisphere.sky, preset.hemisphere.ground, preset.key.color, preset.fill.color]) {
      assert(typeof color === 'string' && color.startsWith('#'), `${id}: colour ${color} is not a hex string`);
    }
  }
});

await check('5 shadow frustum covers the pitch', async () => {
  for (const id of LIGHTING_PRESET_IDS) {
    const { left, right, top, bottom, near, far } = LIGHTING_PRESETS[id].shadow;
    assert.equal(left, -right, `${id}: the shadow box is not symmetric left/right`);
    assert.equal(bottom, -top, `${id}: the shadow box is not symmetric top/bottom`);
    assert(-left >= 20.12 / 2 + 1, `${id}: the left bound does not cover the pitch plus margin`);
    assert(top >= 20.12 / 2 + 1, `${id}: the top bound does not cover the pitch plus margin`);
    assert(near >= 0.5, `${id}: the shadow near plane is too close`);
    assert(far > near, `${id}: the shadow far plane is not beyond near`);
    assert(far <= 100, `${id}: the shadow far plane is beyond 100 m`);
    assert.equal(left, -SHADOW_HALF_EXTENT_M, `${id}: left does not use SHADOW_HALF_EXTENT_M`);
    assert.equal(near, SHADOW_NEAR_M, `${id}: near does not use SHADOW_NEAR_M`);
    assert.equal(far, SHADOW_FAR_M, `${id}: far does not use SHADOW_FAR_M`);
  }
});

await check('6 sky dome visibility', async () => {
  assert.equal(LIGHTING_PRESETS.daylight.sky.visible, false, 'daylight must leave the dome off');
  assert.equal(LIGHTING_PRESETS.golden.sky.visible, true, 'golden must show the dome');
  assert.equal(LIGHTING_PRESETS.night.sky.visible, true, 'night must show the dome');
  for (const id of LIGHTING_PRESET_IDS) {
    for (const stop of ['top', 'mid', 'bottom']) {
      const value = LIGHTING_PRESETS[id].sky[stop];
      assert(typeof value === 'string' && value.length > 0, `${id}: sky.${stop} is not a non-empty string`);
    }
  }
  assert.notEqual(
    LIGHTING_PRESETS.night.sky.bottom,
    LIGHTING_PRESETS.daylight.sky.bottom,
    'the night and daylight horizons are identical',
  );
});

await check('7 Venue.tsx renders the rig', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Venue.tsx'), 'utf8');
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/lightingPresets'/);
  assert(importMatch, 'Venue.tsx does not import from services/lightingPresets');
  for (const name of ['lightingFor', 'LightingPresetId', 'SkyGradient']) {
    assert(new RegExp(`\\b${name}\\b`).test(importMatch[1]), `the ${name} import is missing`);
  }
  assert(text.includes("lighting = 'daylight'"), 'Venue does not default lighting to daylight');
  assert(text.includes('const rig = lightingFor(lighting);'), 'Venue does not resolve the rig with lightingFor');
  assert(
    text.includes('<hemisphereLight args={[rig.hemisphere.sky, rig.hemisphere.ground, rig.hemisphere.intensity]} />'),
    'the hemisphere light is not wired to the preset',
  );
  assert(!text.includes('ambientLight'), 'the ambient light is still around');
  for (const needle of [
    'rig.key.color',
    'rig.key.intensity',
    'rig.fill.intensity',
    'shadow-mapSize={[shadowMapSize, shadowMapSize]}',
    'shadow-camera-left={rig.shadow.left}',
    'shadow-camera-right={rig.shadow.right}',
    'shadow-camera-top={rig.shadow.top}',
    'shadow-camera-bottom={rig.shadow.bottom}',
    'shadow-camera-near={rig.shadow.near}',
    'shadow-camera-far={rig.shadow.far}',
    "paint('sky', rig.sky)",
    'rig.sky.visible',
    'sky?.top',
  ]) {
    assert(text.includes(needle), `Venue.tsx is missing ${needle}`);
  }
});

await check('8 Scene.tsx passes the preset', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(
    text.includes("import { parseLightingPreset } from '../services/lightingPresets';"),
    'Scene.tsx does not import parseLightingPreset',
  );
  assert(
    text.includes('const lightingPreset = parseLightingPreset(sceneFlags.toString());'),
    'Scene.tsx never parses the lighting preset from the URL',
  );
  assert(text.includes('lighting={lightingPreset}'), 'Venue does not receive the lighting prop');
  assert(text.includes('shadowMapSize={qualitySettings.shadowMapSize}'), 'Venue does not receive the shadow map size');
  assert(!text.includes('dusk='), 'the old dusk flag is still wired somewhere in Scene.tsx');
});

await check('9 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'lightingPresets.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('10 package.json registers verify:lighting', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:lighting'],
    'node scripts/verify-lighting.mjs',
    'package.json does not register verify:lighting',
  );
});

await check('11 shadow map mode is PCFShadowMap (three r187)', async () => {
  const scene = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(
    /shadows\s*=\s*["']percentage["']/.test(scene),
    'Scene.tsx does not pass shadows=percentage to Canvas',
  );
  assert(
    !/^\s*shadows\s*$/m.test(scene),
    'Scene.tsx still passes a bare boolean shadows prop on its own line',
  );
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies.three, '0.187.0', 'package.json does not pin three to exactly 0.187.0');
});

process.exitCode = failures ? 1 : 0;
