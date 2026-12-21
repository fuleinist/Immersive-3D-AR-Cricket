/**
 * Headless sanity check for services/pitchDust.ts - the pitch dust puff and
 * turf skid decal on the first ball bounce (issue #38, Phase 5 slice).
 *
 * The failures this harness exists for:
 *  - a puff that fires on every pitch contact, so a soft rolling ball kicks
 *    up a full-size dust cloud (the strength floor or the clamp is broken);
 *  - particles that never rise, never fade, or stay live past
 *    BOUNCE_DUST_MS, so spent puffs keep drawing on the pitch;
 *  - a skid decal that does not scale with impact speed, does not fade, or
 *    outlives BOUNCE_SKID_MS;
 *  - the bounce event being dropped in components/Ball.tsx or the puff and
 *    decal never being wired into components/Scene.tsx (the source guards).
 *
 * Run: npm run verify:dust
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'pitch-dust');

const SOURCES = ['services/pitchDust.ts'];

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
  BOUNCE_DUST_MIN_MPS,
  BOUNCE_DUST_FULL_MPS,
  BOUNCE_DUST_MS,
  BOUNCE_DUST_PARTICLES,
  BOUNCE_DUST_SPREAD_M,
  BOUNCE_DUST_RISE_M,
  BOUNCE_DUST_MIN_SIZE_M,
  BOUNCE_DUST_MAX_SIZE_M,
  BOUNCE_SKID_MS,
  BOUNCE_SKID_MIN_M,
  BOUNCE_SKID_MAX_M,
  BOUNCE_SKID_PEAK_OPACITY,
  bounceDustStrength,
  dustParticle,
  skidDecalLength,
  skidDecalOpacity,
  createDustParticle,
} = await loadModule('services/pitchDust.ts');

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

await check('1 strength curve endpoints', async () => {
  assert.equal(bounceDustStrength(BOUNCE_DUST_MIN_MPS), 0, 'the floor-speed impact still puffs');
  assert.equal(bounceDustStrength(BOUNCE_DUST_MIN_MPS - 0.01), 0, 'a below-floor impact still puffs');
  assert.equal(bounceDustStrength(0), 0, 'a stationary ball still puffs');
  assert.equal(bounceDustStrength(-2), 0, 'an upward-moving ball still puffs');
  assert.equal(bounceDustStrength(Number.NaN), 0, 'a NaN speed still puffs');
  assert.equal(bounceDustStrength(Number.POSITIVE_INFINITY), 0, 'an infinite speed still puffs');
  assert.equal(bounceDustStrength(BOUNCE_DUST_FULL_MPS), 1, 'the full-strength impact does not reach strength 1');
  assert.equal(bounceDustStrength(BOUNCE_DUST_FULL_MPS + 5), 1, 'a speed above full is not clamped to 1');
});

await check('2 strength rises monotonically between the bounds', async () => {
  let previous = -1;
  for (let v = BOUNCE_DUST_MIN_MPS + 0.01; v < BOUNCE_DUST_FULL_MPS - 0.01; v += 0.05) {
    const value = bounceDustStrength(v);
    assert(value > previous, `strength is not rising at speed ${v}`);
    assert(value >= 0 && value <= 1, `strength ${value} left [0, 1] at speed ${v}`);
    previous = value;
  }
  const mid = (BOUNCE_DUST_MIN_MPS + BOUNCE_DUST_FULL_MPS) / 2;
  closeTo(
    bounceDustStrength(mid),
    (mid - BOUNCE_DUST_MIN_MPS) / (BOUNCE_DUST_FULL_MPS - BOUNCE_DUST_MIN_MPS),
    1e-12,
    'mid strength',
  );
});

await check('3 dust particle guards', async () => {
  const strength = bounceDustStrength(BOUNCE_DUST_FULL_MPS);
  const validElapsed = BOUNCE_DUST_MS / 2;
  // Every guard call must start from a dirty particle and leave it at zeros.
  const dirty = () => {
    const out = createDustParticle();
    out.x = 1; out.y = 1; out.z = 1; out.size = 1; out.opacity = 1;
    return out;
  };

  for (const index of [-1, BOUNCE_DUST_PARTICLES, 1.5]) {
    const out = dirty();
    assert.equal(dustParticle(index, strength, validElapsed, out), false, `index ${index} passed the guard`);
    assert.deepEqual(out, createDustParticle(), `index ${index} left a nonzero particle`);
  }
  for (const elapsed of [-1, Number.NaN, Number.POSITIVE_INFINITY, BOUNCE_DUST_MS]) {
    const out = dirty();
    assert.equal(dustParticle(0, strength, elapsed, out), false, `elapsed ${elapsed} passed the guard`);
    assert.deepEqual(out, createDustParticle(), `elapsed ${elapsed} left a nonzero particle`);
  }
  for (const bad of [0, Number.NaN]) {
    const out = dirty();
    assert.equal(dustParticle(0, bad, validElapsed, out), false, `strength ${bad} passed the guard`);
    assert.deepEqual(out, createDustParticle(), `strength ${bad} left a nonzero particle`);
  }
});

await check('4 dust particle life', async () => {
  const strength = bounceDustStrength(BOUNCE_DUST_FULL_MPS);
  const out = createDustParticle();

  // At elapsed 0 every particle is live: opaque, grown, and at pitch level.
  for (let i = 0; i < BOUNCE_DUST_PARTICLES; i++) {
    assert.equal(dustParticle(i, strength, 0, out), true, `particle ${i} is spent at elapsed 0`);
    assert(out.opacity > 0, `particle ${i} has no opacity at elapsed 0`);
    assert(out.size > 0, `particle ${i} has no size at elapsed 0`);
    assert.equal(out.y, 0, `particle ${i} is above the pitch at elapsed 0`);
  }
  closeTo(out.size, BOUNCE_DUST_MAX_SIZE_M, 1e-12, 'full-strength particle size at the bounce');

  // A weak-but-valid impact stays inside the size envelope.
  const weak = bounceDustStrength(BOUNCE_DUST_MIN_MPS + 0.01);
  assert(dustParticle(0, weak, 0, out), 'the weak particle is spent at elapsed 0');
  assert(
    out.size >= BOUNCE_DUST_MIN_SIZE_M && out.size <= BOUNCE_DUST_MAX_SIZE_M,
    `weak particle size ${out.size} left [${BOUNCE_DUST_MIN_SIZE_M}, ${BOUNCE_DUST_MAX_SIZE_M}]`,
  );

  // Mid-life at least one particle has risen off the pitch.
  let sawRise = false;
  for (let i = 0; i < BOUNCE_DUST_PARTICLES; i++) {
    assert.equal(dustParticle(i, strength, BOUNCE_DUST_MS / 2, out), true, `particle ${i} died mid-life`);
    if (out.y > 0) sawRise = true;
  }
  assert(sawRise, 'no particle ever rose');

  // A fixed index decays: opacity never rises over the window and the late
  // particle is smaller than at the bounce.
  const index = 3;
  let previousOpacity = Number.POSITIVE_INFINITY;
  for (let elapsed = 0; elapsed < BOUNCE_DUST_MS; elapsed += 4) {
    assert.equal(dustParticle(index, strength, elapsed, out), true, `particle ${index} died early at elapsed ${elapsed} ms`);
    assert(out.opacity <= previousOpacity, `particle ${index} opacity rose at elapsed ${elapsed} ms`);
    previousOpacity = out.opacity;
  }
  assert(dustParticle(index, strength, 0, out), 'the particle was spent at elapsed 0');
  const sizeAtBounce = out.size;
  assert.equal(dustParticle(index, strength, BOUNCE_DUST_MS - 1, out), true, 'the particle died before the window end');
  assert(out.size < sizeAtBounce, `the particle did not shrink: ${out.size} >= ${sizeAtBounce}`);

  // The window end itself: spent.
  assert.equal(dustParticle(index, strength, BOUNCE_DUST_MS, out), false, 'the puff is still live at the window end');
});

await check('5 speed scaling and determinism', async () => {
  const scan = (impactSpeed) => {
    const strength = bounceDustStrength(impactSpeed);
    const out = createDustParticle();
    let maxRadius = 0;
    let maxY = 0;
    for (let elapsed = 0; elapsed < BOUNCE_DUST_MS; elapsed += 2) {
      for (let i = 0; i < BOUNCE_DUST_PARTICLES; i++) {
        if (!dustParticle(i, strength, elapsed, out)) continue;
        maxRadius = Math.max(maxRadius, Math.hypot(out.x, out.z));
        maxY = Math.max(maxY, out.y);
      }
    }
    return { maxRadius, maxY };
  };

  const full = scan(BOUNCE_DUST_FULL_MPS);
  const weak = scan(BOUNCE_DUST_MIN_MPS + 0.2);
  assert(full.maxRadius > weak.maxRadius, 'the full-strength puff did not spread further than the weak one');
  assert(full.maxY > weak.maxY, 'the full-strength puff did not rise higher than the weak one');
  assert(full.maxRadius <= BOUNCE_DUST_SPREAD_M + 1e-9, `the puff spread past ${BOUNCE_DUST_SPREAD_M} m`);
  assert(full.maxY <= BOUNCE_DUST_RISE_M + 1e-9, `the puff rose past ${BOUNCE_DUST_RISE_M} m`);

  // Deterministic: the same arguments write the same particle twice.
  const first = createDustParticle();
  const second = createDustParticle();
  assert.equal(dustParticle(4, bounceDustStrength(6), 140, first), true);
  assert.equal(dustParticle(4, bounceDustStrength(6), 140, second), true);
  assert.deepEqual(first, second, 'the same dust particle was written twice with different values');
});

await check('6 skid decal length and fade', async () => {
  assert.equal(skidDecalLength(BOUNCE_DUST_MIN_MPS), 0, 'the floor-speed impact still leaves a skid');
  assert.equal(skidDecalLength(Number.NaN), 0, 'a NaN speed still leaves a skid');
  assert.equal(skidDecalLength(BOUNCE_DUST_FULL_MPS), BOUNCE_SKID_MAX_M, 'the full-strength impact does not draw the longest skid');
  assert.equal(skidDecalLength(BOUNCE_DUST_FULL_MPS + 10), BOUNCE_SKID_MAX_M, 'the skid length is not clamped above full strength');

  const mid = (BOUNCE_DUST_MIN_MPS + BOUNCE_DUST_FULL_MPS) / 2;
  const midLength = skidDecalLength(mid);
  assert(
    midLength > BOUNCE_SKID_MIN_M && midLength < BOUNCE_SKID_MAX_M,
    `mid-speed length ${midLength} left (${BOUNCE_SKID_MIN_M}, ${BOUNCE_SKID_MAX_M})`,
  );

  closeTo(skidDecalOpacity(BOUNCE_DUST_FULL_MPS, 0), BOUNCE_SKID_PEAK_OPACITY, 1e-12, 'peak skid opacity');

  let previous = Number.POSITIVE_INFINITY;
  for (let elapsed = 0; elapsed < BOUNCE_SKID_MS; elapsed += 8) {
    const value = skidDecalOpacity(BOUNCE_DUST_FULL_MPS, elapsed);
    assert(value > 0, `the skid died early at elapsed ${elapsed} ms`);
    assert(value <= previous, `the skid opacity is not decaying at elapsed ${elapsed} ms`);
    previous = value;
  }
  assert.equal(skidDecalOpacity(BOUNCE_DUST_FULL_MPS, BOUNCE_SKID_MS), 0, 'the skid is still on at the window end');
  assert.equal(skidDecalOpacity(BOUNCE_DUST_FULL_MPS, -1), 0, 'a negative elapsed skids');
  assert.equal(skidDecalOpacity(BOUNCE_DUST_FULL_MPS, Number.NaN), 0, 'a NaN elapsed skids');
  assert.equal(skidDecalOpacity(1, 0), 0, 'a below-floor impact still leaves a skid');
});

await check('7 Ball.tsx reports the first pitch contact', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Ball.tsx'), 'utf8');
  assert(
    text.includes('onBounce: (x: number, z: number, speed: number) => void;'),
    'the onBounce prop is not declared on BallProps',
  );
  assert(text.includes('const onBounceRef = useRef(onBounce);'), 'Ball.tsx does not keep onBounce in a ref');
  assert(
    text.includes('useEffect(() => { onBounceRef.current = onBounce; }, [onBounce]);'),
    'Ball.tsx never refreshes the onBounce ref',
  );
  assert(
    text.includes('onBounceRef.current(pos.x, pos.z, Math.abs(prevVel.y));'),
    'the onBounce call site is missing or drops the impact speed',
  );

  // The call must live inside the first-pitch-contact block, not somewhere
  // else that happens to mention the ref.
  const blockStart = text.indexOf('if (!pitchedRef.current && prevVel.y < 0');
  assert(blockStart >= 0, 'the first pitch contact block is gone');
  const blockEnd = text.indexOf('\n    }', blockStart);
  assert(blockEnd > blockStart, 'the first pitch contact block is not closed');
  const block = text.slice(blockStart, blockEnd);
  assert(block.includes('pitchedRef.current = true;'), 'the bounce block no longer latches pitchedRef');
  assert(
    block.includes('onBounceRef.current(pos.x, pos.z, Math.abs(prevVel.y));'),
    'the onBounce call is not inside the pitchedRef.current = true block',
  );
});

await check('8 Scene.tsx wires the bounce event and the dust', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');
  assert(/import\s*\{\s*BounceDust\s*\}\s*from\s*'\.\/BounceDust'/.test(text), 'Scene.tsx does not import BounceDust');
  assert(
    /import\s+type\s*\{\s*BounceImpact\s*\}\s*from\s*'\.\.\/services\/pitchDust'/.test(text),
    'Scene.tsx does not import the BounceImpact type',
  );
  assert(text.includes('const bounceRef = useRef<BounceImpact | null>(null);'), 'Scene.tsx never creates the bounce ref');
  assert(text.includes('const handleBounce = (x: number, z: number, speed: number) => {'), 'handleBounce is missing');
  assert(
    text.includes('bounceRef.current = { x, z, speed, startMs: performance.now() };'),
    'handleBounce never records the impact',
  );
  assert(text.includes('onBounce={handleBounce}'), 'Ball does not receive onBounce');
  assert(text.includes('<BounceDust bounceRef={bounceRef} />'), 'the BounceDust component is never rendered');

  const reset = text.match(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?\},\s*\[resetTrigger,\s*shake\]\);/);
  assert(reset, 'the reset effect is gone');
  assert(reset[0].includes('bounceRef.current = null;'), 'the reset effect does not clear the bounce ref');
});

await check('9 BounceDust.tsx draws the puff and decal from the pure models', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'BounceDust.tsx'), 'utf8');
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/pitchDust'/);
  assert(importMatch, 'BounceDust.tsx does not import from services/pitchDust');
  const imported = importMatch[1];
  for (const name of ['bounceDustStrength', 'dustParticle', 'skidDecalLength', 'skidDecalOpacity']) {
    assert(new RegExp(`\\b${name}\\b`).test(imported), `the ${name} import is missing`);
  }
  assert(text.includes('BOUNCE_DUST_PARTICLES'), 'the puff does not use the particle count constant');
  assert(text.includes('setMatrixAt('), 'the instanced mesh never gets its matrices written');
  assert(text.includes('instanceMatrix.needsUpdate = true'), 'the instance matrices are never flagged for upload');
  assert(text.includes('prefers-reduced-motion'), 'the reduced-motion path is missing');
  assert(text.includes('rotation={[-Math.PI / 2, 0, 0]}'), 'the skid decal is not lying flat on the pitch');
  assert(text.includes('dustParticle('), 'the puff is not driven by dustParticle');
  assert(text.includes('skidDecalLength('), 'the skid length is not driven by skidDecalLength');
  assert(text.includes('skidDecalOpacity('), 'the skid opacity is not driven by skidDecalOpacity');
  assert(text.includes('particle.opacity'), 'the particle opacity is never read');
  assert(
    text.includes('dustMat.opacity = DUST_OPACITY * dustOpacity;'),
    'the dust material opacity is never driven by the particle opacity',
  );
});

await check('10 the verify:dust script is registered', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:dust'],
    'node scripts/verify-pitch-dust.mjs',
    'package.json does not register verify:dust',
  );
});

process.exitCode = failures ? 1 : 0;