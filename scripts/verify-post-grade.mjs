/**
 * Headless sanity check for services/postGrade.ts and the PostPipeline
 * wiring - the issue #38 (Phase 2 slice: broadcast post grade) with its
 * lightweight HDR bloom + vignette over the live scene.
 *
 * The failures this harness exists for:
 *  - constants that drift out of their safe bands (a bloom threshold at or
 *    below 1.0 would make every pixel glow, a strength above 1 would blow
 *    the frame out);
 *  - the tier table flipping (low silently rendering the grade, high getting
 *    the medium strength);
 *  - the ?post= flag parser losing case-insensitivity, the off/on forcing,
 *    or reading garbage as a verdict;
 *  - the exposure table falling back to the wrong preset for an unknown
 *    lighting value;
 *  - the vignette shader losing its uniforms or its classic three math;
 *  - the module picking up a dependency (three, React, the DOM, a clock)
 *    and becoming untestable headlessly;
 *  - PostPipeline.tsx or Scene.tsx drifting away from the module (the source
 *    guards), including the composer stops being disposed or the exposure
 *    is never restored.
 *
 * Run: npm run verify:post
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'post-grade');

const SOURCES = ['services/postGrade.ts'];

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
  BLOOM_THRESHOLD,
  BLOOM_RADIUS,
  BLOOM_STRENGTH_HIGH,
  BLOOM_STRENGTH_MEDIUM,
  VIGNETTE_OFFSET,
  VIGNETTE_DARKNESS,
  EXPOSURE_BY_PRESET,
  VIGNETTE_SHADER,
  resolvePostGrade,
} = await loadModule('services/postGrade.ts');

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
  assert(BLOOM_THRESHOLD > 1, `BLOOM_THRESHOLD ${BLOOM_THRESHOLD} is not strictly above 1.0`);
  assert(BLOOM_RADIUS > 0 && BLOOM_RADIUS <= 1, `BLOOM_RADIUS ${BLOOM_RADIUS} is not in (0, 1]`);
  assert(
    BLOOM_STRENGTH_HIGH > 0 && BLOOM_STRENGTH_HIGH <= 1,
    `BLOOM_STRENGTH_HIGH ${BLOOM_STRENGTH_HIGH} is not in (0, 1]`,
  );
  assert(
    BLOOM_STRENGTH_MEDIUM > 0 && BLOOM_STRENGTH_MEDIUM <= 1,
    `BLOOM_STRENGTH_MEDIUM ${BLOOM_STRENGTH_MEDIUM} is not in (0, 1]`,
  );
  assert(
    VIGNETTE_OFFSET > 0 && VIGNETTE_OFFSET <= 1,
    `VIGNETTE_OFFSET ${VIGNETTE_OFFSET} is not in (0, 1]`,
  );
  assert(
    VIGNETTE_DARKNESS > 0 && VIGNETTE_DARKNESS <= 1,
    `VIGNETTE_DARKNESS ${VIGNETTE_DARKNESS} is not in (0, 1]`,
  );
  for (const preset of ['daylight', 'golden', 'night']) {
    const exposure = EXPOSURE_BY_PRESET[preset];
    assert(
      exposure >= 0.8 && exposure <= 1.5,
      `EXPOSURE_BY_PRESET.${preset} ${exposure} is not in [0.8, 1.5]`,
    );
  }
});

await check('2 resolvePostGrade tier table', async () => {
  const high = resolvePostGrade('high', null, '');
  assert.equal(high.enabled, true, 'high tier does not enable the grade by default');
  assert.equal(high.bloom.strength, BLOOM_STRENGTH_HIGH, 'high tier does not get the high strength');

  const medium = resolvePostGrade('medium', null, '');
  assert.equal(medium.enabled, true, 'medium tier does not enable the grade by default');
  assert.equal(medium.bloom.strength, BLOOM_STRENGTH_MEDIUM, 'medium tier does not get the medium strength');

  const low = resolvePostGrade('low', null, '');
  assert.equal(low.enabled, false, 'low tier enables the grade by default');

  for (const [label, grade] of [['high', high], ['medium', medium], ['low', low]]) {
    assert.equal(grade.bloom.threshold, BLOOM_THRESHOLD, `${label}: the threshold drifted`);
    assert.equal(grade.bloom.radius, BLOOM_RADIUS, `${label}: the radius drifted`);
    assert.deepEqual(
      grade.vignette,
      { offset: VIGNETTE_OFFSET, darkness: VIGNETTE_DARKNESS },
      `${label}: the vignette drifted`,
    );
  }
});

await check('3 ?post= flag table', async () => {
  assert.equal(
    resolvePostGrade('high', null, '?post=off').enabled,
    false,
    'post=off did not disable the grade on high',
  );

  const forcedOn = resolvePostGrade('low', null, '?post=on');
  assert.equal(forcedOn.enabled, true, 'post=on did not force the grade on low');
  assert.equal(forcedOn.bloom.strength, BLOOM_STRENGTH_MEDIUM, 'post=on on low did not keep the medium strength');

  assert.equal(
    resolvePostGrade('high', null, '?post=bogus').enabled,
    true,
    'post=bogus did not behave absent on high',
  );
  assert.equal(
    resolvePostGrade('low', null, '?post=bogus').enabled,
    false,
    'post=bogus did not behave absent on low',
  );

  assert.equal(resolvePostGrade('medium', null, '').enabled, true, 'an empty search did not behave absent');
  assert.equal(resolvePostGrade('low', null, null).enabled, false, 'a null search did not behave absent');

  assert.equal(
    resolvePostGrade('high', null, '?coach=on&post=off').enabled,
    false,
    'the flag is not read out of a longer query string',
  );
  assert.equal(
    resolvePostGrade('high', null, 'post=off').enabled,
    false,
    'a search without the leading ? is not parsed',
  );
});

await check('4 exposure fallback', async () => {
  assert.equal(resolvePostGrade('high', 'night', '').exposure, 1.15, 'night exposure drifted');
  assert.equal(resolvePostGrade('high', 'golden', '').exposure, 1.05, 'golden exposure drifted');
  assert.equal(resolvePostGrade('high', 'daylight', '').exposure, 1, 'daylight exposure drifted');
  assert.equal(
    resolvePostGrade('high', 'dusk', '').exposure,
    EXPOSURE_BY_PRESET.daylight,
    'dusk did not fall back to the daylight exposure',
  );
  assert.equal(
    resolvePostGrade('high', 'bogus', '').exposure,
    EXPOSURE_BY_PRESET.daylight,
    'an unknown preset did not fall back to the daylight exposure',
  );
  assert.equal(
    resolvePostGrade('high', null, '').exposure,
    EXPOSURE_BY_PRESET.daylight,
    'a null preset did not fall back to the daylight exposure',
  );
});

await check('5 vignette shader', async () => {
  assert.equal(VIGNETTE_SHADER.uniforms.offset.value, VIGNETTE_OFFSET, 'the offset uniform drifted');
  assert.equal(VIGNETTE_SHADER.uniforms.darkness.value, VIGNETTE_DARKNESS, 'the darkness uniform drifted');
  for (const needle of [
    'uniform float offset',
    'uniform float darkness',
    'varying vec2 vUv',
    'texture2D(tDiffuse, vUv)',
  ]) {
    assert(
      VIGNETTE_SHADER.fragmentShader.includes(needle),
      `the fragment shader is missing ${needle}`,
    );
  }
  assert(VIGNETTE_SHADER.vertexShader.includes('vUv'), 'the vertex shader does not carry vUv');
});

await check('6 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'postGrade.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('7 PostPipeline source', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'PostPipeline.tsx'), 'utf8');
  for (const needle of [
    "import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';",
    "import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';",
    "import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';",
    "import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';",
    "import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';",
    "import { VIGNETTE_SHADER, type PostGradeSettings } from '../services/postGrade';",
    'new EffectComposer(gl)',
    'new RenderPass(scene, camera)',
    'new UnrealBloomPass(',
    'new ShaderPass(VIGNETTE_SHADER)',
    'new OutputPass()',
    'grade.bloom.threshold',
    'grade.bloom.strength',
    'grade.bloom.radius',
    'grade.vignette.offset',
    'grade.vignette.darkness',
  ]) {
    assert(text.includes(needle), `PostPipeline.tsx is missing ${needle}`);
  }
});

await check('8 PostPipeline render', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'PostPipeline.tsx'), 'utf8');
  assert(text.includes('useFrame('), 'PostPipeline does not subscribe to the frame loop');
  assert(text.includes('composer.render(delta)'), 'the frame loop does not render the composer');
  assert(text.includes(', 1);'), 'the frame subscription is not priority 1');
  assert(
    /useFrame\([\s\S]*?composer\.render\(delta\);[\s\S]*?\}, 1\);/.test(text),
    'the priority-1 useFrame call is malformed',
  );
  assert(
    text.includes('gl.toneMappingExposure = grade.exposure'),
    'the exposure effect is missing',
  );
  assert(
    text.includes('composer.setSize(size.width, size.height)'),
    'the resize effect is missing',
  );
  assert(text.includes('composer.setPixelRatio(dpr)'), 'the pixel-ratio effect is missing');
  assert(text.includes('composer.dispose()'), 'the unmount cleanup is missing');
});

await check('9 Scene.tsx wiring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(
    text.includes("import { PostPipeline } from './PostPipeline';"),
    'Scene.tsx does not import PostPipeline',
  );
  assert(
    text.includes("import { resolvePostGrade } from '../services/postGrade';"),
    'Scene.tsx does not import resolvePostGrade',
  );
  assert(
    text.includes('const postGrade = resolvePostGrade(qualitySettings.tier, lightingPreset, initialSearch);'),
    'Scene.tsx does not resolve the post grade from the tier, the lighting preset and the search',
  );
  assert(
    text.includes('{postGrade.enabled && <PostPipeline grade={postGrade} />}'),
    'Scene.tsx does not mount PostPipeline behind the enabled flag',
  );
});

await check('10 Scene.tsx guard', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(text.includes('alpha: true'), 'the Canvas gl prop lost alpha: true');
  assert(!text.includes('flat'), 'the Canvas flat flag came back');
  assert(text.includes('<QualitySampler'), 'QualitySampler is no longer mounted');
});

await check('11 existing gates intact', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:lighting'],
    'node scripts/verify-lighting.mjs',
    'package.json drifted away from verify:lighting',
  );
  assert.equal(pkg.scripts['typecheck'], 'tsc --noEmit', 'package.json drifted away from typecheck');
});

await check('12 package.json registers verify:post', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:post'],
    'node scripts/verify-post-grade.mjs',
    'package.json does not register verify:post',
  );
});

process.exitCode = failures ? 1 : 0;
