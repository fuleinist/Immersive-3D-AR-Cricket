/**
 * Headless sanity check for services/contactFeedback.ts - the contact camera
 * shake and contact flash on middled shots (issue #38, Phase 5 slice).
 *
 * The failures this harness exists for:
 *  - feedback that fires on every contact, so an edge snick shakes the camera
 *    exactly like a middled shot (an always-on strength passes nothing);
 *  - a shake whose vector magnitude runs past CONTACT_SHAKE_MAX_M, so the
 *    "subtle micro shake" becomes a visible lurch;
 *  - a shake that never reports its end frame, so the base camera pose is
 *    never restored, or restores every frame instead of exactly once;
 *  - the quality signal being dropped in components/Ball.tsx or the gate and
 *    flash never being wired into components/Scene.tsx (the source guards).
 *
 * Run: npm run verify:contact
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'contact-feedback');

const SOURCES = ['services/contactFeedback.ts'];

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
  CONTACT_QUALITY_MIN,
  CONTACT_SHAKE_MS,
  CONTACT_SHAKE_MAX_M,
  CONTACT_FLASH_MS,
  contactFeedbackStrength,
  flashIntensity,
  ContactShakeGate,
} = await loadModule('services/contactFeedback.ts');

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
  assert.equal(contactFeedbackStrength(CONTACT_QUALITY_MIN), 0, 'the threshold contact still gives feedback');
  assert.equal(contactFeedbackStrength(CONTACT_QUALITY_MIN - 0.01), 0, 'an edge contact still gives feedback');
  assert.equal(contactFeedbackStrength(0.35), 0, 'a toe contact still gives feedback');
  assert.equal(contactFeedbackStrength(0), 0, 'a zero contact still gives feedback');
  assert.equal(contactFeedbackStrength(Number.NaN), 0, 'a NaN quality gives feedback');
  assert.equal(contactFeedbackStrength(Number.POSITIVE_INFINITY), 0, 'an infinite quality gives feedback');
  assert.equal(contactFeedbackStrength(1), 1, 'a perfect contact is not full strength');
  assert.equal(contactFeedbackStrength(1.5), 1, 'a quality above 1 is not clamped');
});

await check('2 strength rises monotonically between the bounds', async () => {
  let previous = -1;
  for (let q = CONTACT_QUALITY_MIN + 0.01; q < 1; q += 0.01) {
    const value = contactFeedbackStrength(q);
    assert(value > previous, `strength is not rising at quality ${q}`);
    assert(value >= 0 && value <= 1, `strength ${value} left [0, 1] at quality ${q}`);
    previous = value;
  }
  // Linear from the threshold to 1.
  closeTo(contactFeedbackStrength(0.85), (0.85 - CONTACT_QUALITY_MIN) / (1 - CONTACT_QUALITY_MIN), 1e-12, 'mid strength');
});

await check('3 flash window', async () => {
  const middled = 0.9;
  const snicked = 0.4;
  assert.equal(flashIntensity(snicked, 0), 0, 'a non-middled contact flashes');
  assert.equal(flashIntensity(middled, 0), contactFeedbackStrength(middled), 'the flash does not start at full strength');
  assert.equal(flashIntensity(middled, CONTACT_FLASH_MS), 0, 'the flash is still on at the window end');
  assert.equal(flashIntensity(middled, CONTACT_FLASH_MS + 1), 0, 'the flash is still on past the window');
  assert.equal(flashIntensity(middled, -1), 0, 'a negative elapsed flashes');
  assert.equal(flashIntensity(middled, Number.NaN), 0, 'a NaN elapsed flashes');
  assert.equal(flashIntensity(middled, Number.POSITIVE_INFINITY), 0, 'an infinite elapsed flashes');

  // Monotonic decay to zero.
  let previous = Number.POSITIVE_INFINITY;
  for (let t = 0; t < CONTACT_FLASH_MS; t += 5) {
    const value = flashIntensity(middled, t);
    assert(value > 0, `the flash died early at elapsed ${t} ms`);
    assert(value <= previous, `the flash is not decaying at elapsed ${t} ms`);
    previous = value;
  }
});

await check('4 shake gate: idle and low quality never shake', async () => {
  const gate = new ContactShakeGate();
  const out = { x: 0, y: 0, z: 0 };

  assert.equal(gate.isActive, false, 'a fresh gate reports active');
  assert.equal(gate.advance(0, out), false, 'an idle gate reports active');
  assert.deepEqual(out, { x: 0, y: 0, z: 0 }, 'an idle gate wrote a nonzero offset');
  assert.equal(gate.consumeEnded(), false, 'an idle gate reported an end');

  assert.equal(gate.begin(0.5, 1000), false, 'an edge contact armed the shake');
  assert.equal(gate.isActive, false, 'an edge contact left the gate active');
  assert.equal(gate.advance(1010, out), false, 'an unarmed gate reported active');
  assert.deepEqual(out, { x: 0, y: 0, z: 0 }, 'an unarmed gate wrote a nonzero offset');

  assert.equal(gate.begin(1, Number.NaN), false, 'a non-finite clock armed the shake');
  assert.equal(gate.isActive, false, 'a non-finite clock left the gate active');
});

await check('5 shake gate: a middled contact shakes and ends once', async () => {
  const gate = new ContactShakeGate();
  const out = { x: 0, y: 0, z: 0 };

  assert.equal(gate.begin(1, 1000), true, 'a middled contact did not arm the shake');
  assert.equal(gate.isActive, true, 'the armed gate does not report active');

  // Deterministic: the same inputs give the same offsets.
  const probe = { x: 0, y: 0, z: 0 };
  const again = new ContactShakeGate();
  again.begin(1, 1000);

  let sawMotion = false;
  for (let elapsed = 0; elapsed < CONTACT_SHAKE_MS; elapsed += 4) {
    const now = 1000 + elapsed;
    const active = gate.advance(now, out);
    const probeActive = again.advance(now, probe);
    assert.equal(active, probeActive, `the gate desynced at elapsed ${elapsed} ms`);
    assert.deepEqual(out, probe, `the offsets differ at elapsed ${elapsed} ms`);
    if (!active) break;

    const magnitude = Math.hypot(out.x, out.y, out.z);
    assert(
      magnitude <= CONTACT_SHAKE_MAX_M + 1e-9,
      `the offset magnitude ${magnitude} exceeds ${CONTACT_SHAKE_MAX_M} at elapsed ${elapsed} ms`,
    );
    if (magnitude > 1e-6) sawMotion = true;
  }
  assert(sawMotion, 'the shake never moved the camera');

  // The window end: zero offset, deactivated, end flag set exactly once.
  assert.equal(gate.advance(1000 + CONTACT_SHAKE_MS, out), false, 'the gate is still active past the window');
  assert.deepEqual(out, { x: 0, y: 0, z: 0 }, 'the gate wrote a nonzero offset past the window');
  assert.equal(gate.isActive, false, 'the gate is still active past the window');
  assert.equal(gate.consumeEnded(), true, 'the end frame was not reported');
  assert.equal(gate.consumeEnded(), false, 'the end frame was reported twice');
  assert.equal(gate.advance(1000 + CONTACT_SHAKE_MS + 10, out), false, 'a spent gate reports active');
});

await check('6 shake gate: reset clears an active shake', async () => {
  const gate = new ContactShakeGate();
  const out = { x: 0, y: 0, z: 0 };

  assert.equal(gate.begin(0.85, 500), true, 'the middled contact did not arm the shake');
  gate.advance(550, out);
  assert.equal(gate.isActive, true, 'the armed gate went inactive early');

  gate.reset();
  assert.equal(gate.isActive, false, 'reset left the gate active');
  assert.equal(gate.advance(600, out), false, 'reset left the gate reporting active');
  assert.deepEqual(out, { x: 0, y: 0, z: 0 }, 'reset left a nonzero offset');
  assert.equal(gate.consumeEnded(), false, 'reset left an end flag set');

  // A fresh contact after a reset arms again.
  assert.equal(gate.begin(1, 700), true, 'the gate did not re-arm after reset');
});

await check('7 weak contacts shake weaker than middled ones', async () => {
  const weak = new ContactShakeGate();
  const strong = new ContactShakeGate();
  const weakOut = { x: 0, y: 0, z: 0 };
  const strongOut = { x: 0, y: 0, z: 0 };

  weak.begin(CONTACT_QUALITY_MIN + 0.05, 0);
  strong.begin(1, 0);

  let weakMax = 0;
  let strongMax = 0;
  for (let elapsed = 0; elapsed < CONTACT_SHAKE_MS; elapsed += 2) {
    if (weak.advance(elapsed, weakOut)) weakMax = Math.max(weakMax, Math.hypot(weakOut.x, weakOut.y));
    if (strong.advance(elapsed, strongOut)) strongMax = Math.max(strongMax, Math.hypot(strongOut.x, strongOut.y));
  }
  assert(weakMax > 0, 'the weakest middled contact never shook');
  assert(weakMax < strongMax, 'a weak contact shook at least as hard as a perfect one');
  assert(strongMax <= CONTACT_SHAKE_MAX_M + 1e-9, 'the perfect contact exceeded the shake cap');
});

await check('8 Ball.tsx passes the quality into onHit', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Ball.tsx'), 'utf8');
  assert(
    /onHit:\s*\(velocity:\s*Vector3,\s*position:\s*Vector3,\s*quality:\s*number\)\s*=>\s*void/.test(text),
    'the onHit prop does not carry the quality argument',
  );
  assert(
    text.includes('onHitRef.current(exitVelocity, contactPoint, impact.quality)'),
    'the bat-contact call site drops impact.quality',
  );
});

await check('9 Scene.tsx wires the gate and the flash', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Scene.tsx'), 'utf8');

  assert(
    /import\s*\{[^}]*ContactShakeGate[^}]*\}\s*from\s*'\.\.\/services\/contactFeedback'/.test(text),
    'Scene.tsx does not import ContactShakeGate from services/contactFeedback',
  );
  assert(
    /import\s*\{[^}]*flashIntensity[^}]*\}\s*from\s*'\.\.\/services\/contactFeedback'/.test(text),
    'Scene.tsx does not import flashIntensity from services/contactFeedback',
  );
  assert(text.includes('new ContactShakeGate()'), 'Scene.tsx never constructs the shake gate');
  assert(
    /handleHit\s*=\s*\(vel:\s*Vector3,\s*pos:\s*Vector3,\s*quality:\s*number\)/.test(text),
    'handleHit does not carry the quality argument',
  );
  assert(text.includes('shake.begin(quality'), 'handleHit never arms the shake gate');
  assert(text.includes('shake.advance('), 'the camera block never advances the shake gate');
  assert(text.includes('flashIntensity('), 'the flash is never driven by flashIntensity');
  assert(/shake=\{shake\}/.test(text), 'FollowCamRig does not receive the shake gate');
  assert(/<ContactFlash\s/.test(text), 'the ContactFlash component is never rendered');
  assert(text.includes('shake.reset()'), 'the reset path never clears the shake gate');
});

await check('10 the verify:contact script is registered', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:contact'],
    'node scripts/verify-contact-feedback.mjs',
    'package.json does not register verify:contact',
  );
});

process.exitCode = failures ? 1 : 0;