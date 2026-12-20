/**
 * Headless sanity check for services/qualityTier.ts - the adaptive quality
 * tiers driving crowd, skinned avatar, shadow map size and dpr cap
 * (issue #38, Phase 5 slice).
 *
 * The failures this harness exists for:
 *  - summarising frame times without a sample floor, so a stall classifies a
 *    tier from three readings;
 *  - a wrong percentile (median instead of p95) or a classifier boundary off
 *    by one, so 18 ms reads medium or 28 ms reads low;
 *  - switching the tier on a single window, so one hiccup flaps the crowd and
 *    the shadow map (no confirmation hysteresis);
 *  - invalid samples (NaN, Infinity, negatives) filling the window and
 *    producing zero or two verdicts instead of exactly one;
 *  - the explicit URL overrides being ignored, e.g. `crowd=on` at the low
 *    tier or a `quality=low` pin being outvoted by the adaptive tier;
 *  - the wiring hooks missing from Scene / Venue / Avatar or the verify
 *    script missing from package.json (the source guards).
 *
 * Run: npm run verify:quality
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'quality-tier');

const SOURCES = ['services/qualityTier.ts'];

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
  TIER_WINDOW_FRAMES,
  TIER_CONFIRM_ROUNDS,
  MIN_TIER_SAMPLES,
  HIGH_P95_MS,
  MEDIUM_P95_MS,
  summarizeFrameTimes,
  classifyTier,
  AdaptiveQuality,
  resolveQualitySettings,
} = await loadModule('services/qualityTier.ts');

let failures = 0;
let count = 0;

async function check(name, fn) {
  count++;
  try {
    await fn();
    console.log(`PASS ${count} ${name}`);
  } catch (err) {
    failures++;
    console.error(`FAIL ${count} ${name}: ${err.message}`);
  }
}

await check('summarize drops invalid samples and refuses small windows', async () => {
  assert.equal(MIN_TIER_SAMPLES, 30, 'the sample floor changed');

  const valid30 = Array.from({ length: 30 }, (_, i) => 10 + (i % 5));
  assert.equal(summarizeFrameTimes([]), null, 'an empty window summarised');
  assert.equal(summarizeFrameTimes(valid30.slice(0, 29)), null, 'a 29-sample window summarised');
  assert.equal(summarizeFrameTimes([Number.NaN, Number.POSITIVE_INFINITY, -1]), null,
    'an all-invalid window summarised');

  // Invalid samples are dropped, not counted: 30 valid + junk still answers.
  const withJunk = [...valid30, Number.NaN, Number.POSITIVE_INFINITY, -1];
  const stats = summarizeFrameTimes(withJunk);
  assert(stats !== null, 'a window with 30 valid samples plus junk did not summarise');
  assert.equal(stats.n, 30, 'the junk samples were counted');

  // The input array is never mutated.
  const input = Array.from({ length: 40 }, (_, i) => ((i * 7) % 40) + 1);
  const before = [...input];
  summarizeFrameTimes(input);
  assert.deepEqual(input, before, 'summarizeFrameTimes mutated its input array');
});

await check('exact median and p95 on 1..40 and 1..39', async () => {
  const s40 = Array.from({ length: 40 }, (_, i) => i + 1);
  const stats40 = summarizeFrameTimes(s40);
  assert(stats40 !== null, 'the 40-sample window did not summarise');
  assert.equal(stats40.n, 40);
  assert.equal(stats40.median, 20.5, 'the even-count median is wrong');
  assert.equal(stats40.p95, 38, 'the 40-sample p95 is wrong');

  const s39 = Array.from({ length: 39 }, (_, i) => i + 1);
  const stats39 = summarizeFrameTimes(s39);
  assert(stats39 !== null, 'the 39-sample window did not summarise');
  assert.equal(stats39.n, 39);
  assert.equal(stats39.median, 20, 'the odd-count median is wrong');
  assert.equal(stats39.p95, 38, 'the 39-sample p95 is wrong');
});

await check('classifyTier boundaries', async () => {
  assert.equal(HIGH_P95_MS, 18, 'the high boundary changed');
  assert.equal(MEDIUM_P95_MS, 28, 'the medium boundary changed');

  const stats = (p95) => ({ n: MIN_TIER_SAMPLES, median: p95, p95 });
  assert.equal(classifyTier(stats(18)), 'high', 'p95 18 is not high');
  assert.equal(classifyTier(stats(18.01)), 'medium', 'p95 18.01 is not medium');
  assert.equal(classifyTier(stats(28)), 'medium', 'p95 28 is not medium');
  assert.equal(classifyTier(stats(28.01)), 'low', 'p95 28.01 is not low');
  assert.equal(classifyTier(stats(Number.NaN)), 'low', 'a NaN p95 is not low');
  assert.equal(classifyTier(stats(Number.POSITIVE_INFINITY)), 'low', 'an infinite p95 is not low');
});

await check('AdaptiveQuality hysteresis: one window never flips', async () => {
  assert.equal(TIER_WINDOW_FRAMES, 60, 'the window size changed');
  assert.equal(TIER_CONFIRM_ROUNDS, 3, 'the confirmation count changed');

  const aq = new AdaptiveQuality();
  assert.equal(aq.tier, 'high', 'a fresh classifier is not high');

  // One slow window (60 frames at 40 ms) must not switch 'high'.
  for (let i = 0; i < TIER_WINDOW_FRAMES; i++) {
    assert.equal(aq.push(40), 'high', `the tier moved on frame ${i} of the first slow window`);
  }
  assert.equal(aq.tier, 'high', 'one slow window switched the tier');

  // Three consecutive slow windows switch to 'low'.
  for (let w = 0; w < 2; w++) {
    for (let i = 0; i < TIER_WINDOW_FRAMES; i++) aq.push(40);
  }
  assert.equal(aq.tier, 'low', 'three slow windows did not switch to low');

  // One fast window (10 ms) stays 'low'.
  for (let i = 0; i < TIER_WINDOW_FRAMES; i++) aq.push(10);
  assert.equal(aq.tier, 'low', 'one fast window switched back');

  // Three consecutive fast windows switch back to 'high'.
  for (let w = 0; w < 2; w++) {
    for (let i = 0; i < TIER_WINDOW_FRAMES; i++) aq.push(10);
  }
  assert.equal(aq.tier, 'high', 'three fast windows did not switch back to high');

  // Reset clears the window and the pending candidate.
  aq.reset('medium');
  assert.equal(aq.tier, 'medium', 'reset did not set the tier');
  for (let i = 0; i < TIER_WINDOW_FRAMES - 1; i++) aq.push(40);
  assert.equal(aq.tier, 'medium', 'reset left a partially filled window behind');
  aq.push(40); // completes the window; the verdict only arms a candidate.
  assert.equal(aq.tier, 'medium', 'one window after reset flipped the tier');
});

await check('invalid samples do not fill the window', async () => {
  // confirmRounds 1 makes every verdict observable as an immediate tier
  // change, so exactly one verdict (not zero, not two) can be counted.
  const aq = new AdaptiveQuality('high', TIER_WINDOW_FRAMES, 1);
  for (let i = 0; i < 59; i++) aq.push(40);
  for (let i = 0; i < 10; i++) aq.push(Number.NaN);
  assert.equal(aq.tier, 'high', 'NaN samples filled the window');
  aq.push(40); // the 60th valid sample: exactly one verdict.
  assert.equal(aq.tier, 'low', 'the 60th valid sample produced no verdict');

  // Negatives are ignored the same way.
  const b = new AdaptiveQuality('high', TIER_WINDOW_FRAMES, 1);
  for (let i = 0; i < 59; i++) b.push(40);
  for (let i = 0; i < 10; i++) b.push(-1);
  assert.equal(b.tier, 'high', 'negative samples filled the window');
  b.push(40);
  assert.equal(b.tier, 'low', 'the 60th valid sample produced no verdict');

  // An invalid sample never changes the tier on its own.
  assert.equal(aq.push(Number.NaN), aq.tier, 'an invalid sample moved the tier');
  assert.equal(aq.push(-5), aq.tier, 'a negative sample moved the tier');
});

await check('resolveQualitySettings defaults per tier', async () => {
  assert.deepEqual(resolveQualitySettings('', 'high'), {
    tier: 'high', avatarGltf: true, crowd: true, shadowMapSize: 2048, dprCap: 1.5,
  }, 'the high-tier defaults are wrong');
  assert.deepEqual(resolveQualitySettings('', 'medium'), {
    tier: 'medium', avatarGltf: false, crowd: false, shadowMapSize: 1024, dprCap: 1.25,
  }, 'the medium-tier defaults are wrong');
  assert.deepEqual(resolveQualitySettings('', 'low'), {
    tier: 'low', avatarGltf: false, crowd: false, shadowMapSize: 512, dprCap: 1,
  }, 'the low-tier defaults are wrong');
});

await check('explicit URL overrides win over the tier', async () => {
  const lowCrowd = resolveQualitySettings('?crowd=on', 'low');
  assert.equal(lowCrowd.crowd, true, 'crowd=on was ignored at the low tier');
  assert.equal(lowCrowd.tier, 'low', 'crowd=on moved the tier');
  assert.equal(lowCrowd.avatarGltf, false, 'crowd=on forced the avatar on');
  assert.equal(lowCrowd.shadowMapSize, 512, 'crowd=on moved the shadow map');

  const medAvatar = resolveQualitySettings('?avatar=gltf', 'medium');
  assert.equal(medAvatar.avatarGltf, true, 'avatar=gltf was ignored at the medium tier');
  assert.equal(medAvatar.crowd, false, 'avatar=gltf forced the crowd on');
  assert.equal(medAvatar.tier, 'medium', 'avatar=gltf moved the tier');

  const highCrowdOff = resolveQualitySettings('?crowd=off', 'high');
  assert.equal(highCrowdOff.crowd, false, 'crowd=off was ignored at the high tier');
  assert.equal(highCrowdOff.avatarGltf, true, 'crowd=off moved the avatar default');
  assert.equal(highCrowdOff.tier, 'high', 'crowd=off moved the tier');

  const pinnedLow = resolveQualitySettings('?quality=low', 'high');
  assert.deepEqual(pinnedLow, {
    tier: 'low', avatarGltf: false, crowd: false, shadowMapSize: 512, dprCap: 1,
  }, 'quality=low did not pin the low tier and its settings');

  const bogus = resolveQualitySettings('?quality=bogus', 'medium');
  assert.equal(bogus.tier, 'medium', 'an unknown quality value did not fall back to the adaptive tier');
  assert.equal(bogus.dprCap, 1.25, 'the fallback tier did not drive the dpr cap');
});

await check('Scene, Venue and Avatar wire the settings', async () => {
  const scene = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(
    /import\s*\{[^}]*AdaptiveQuality[^}]*\}\s*from\s*'\.\.\/services\/qualityTier'/.test(scene),
    'Scene.tsx does not import AdaptiveQuality from services/qualityTier',
  );
  assert(
    /import\s*\{[^}]*resolveQualitySettings[^}]*\}\s*from\s*'\.\.\/services\/qualityTier'/.test(scene),
    'Scene.tsx does not import resolveQualitySettings from services/qualityTier',
  );
  assert(scene.includes('new AdaptiveQuality()'), 'Scene.tsx never constructs the adaptive classifier');
  assert(scene.includes('<QualitySampler'), 'Scene.tsx never renders the QualitySampler');
  assert(scene.includes('dpr={[1, qualitySettings.dprCap]}'), 'the Canvas dpr cap is not the quality setting');
  assert(scene.includes('shadowMapSize={qualitySettings.shadowMapSize}'), 'Venue does not receive the shadow map size');
  assert(scene.includes('{qualitySettings.crowd &&'), 'the crowd is not gated on qualitySettings.crowd');
  assert(scene.includes('skinned={qualitySettings.avatarGltf}'), 'Avatar does not receive the skinned flag');

  const venue = await fs.readFile(path.join(root, 'components', 'Venue.tsx'), 'utf8');
  assert(venue.includes('shadowMapSize'), 'Venue.tsx has no shadowMapSize prop');
  assert(
    venue.includes('shadow-mapSize={[shadowMapSize, shadowMapSize]}'),
    'Venue.tsx does not feed shadowMapSize into the shadow map',
  );

  const avatar = await fs.readFile(path.join(root, 'components', 'Avatar.tsx'), 'utf8');
  assert(avatar.includes('skinned = SKINNED_AVATAR'), 'Avatar.tsx does not default skinned to SKINNED_AVATAR');
  assert(avatar.includes('{skinned && ('), 'Avatar.tsx does not render the skinned body on the prop');
  assert(
    !avatar.includes('{SKINNED_AVATAR && ('),
    'Avatar.tsx still renders the skinned body from the module constant',
  );
});

await check('the verify:quality script is registered', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:quality'],
    'node scripts/verify-quality-tier.mjs',
    'package.json does not register verify:quality',
  );
});

process.exitCode = failures ? 1 : 0;