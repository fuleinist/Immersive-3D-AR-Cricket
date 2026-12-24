/**
 * Headless sanity check for services/boundaryPresentation.ts - the braided
 * boundary rope texture helpers and the LED advertising perimeter ring
 * constants (issue #38, Phase 3 slice).
 *
 * The failures this harness exists for:
 *  - LED ring constants that put the boards inside the 65 m rope, underground,
 *    too tall, or with a non-positive animation period / emissive base;
 *  - ledBoardWidthM / ledBoards drifting from the ring circumference formula,
 *    two adjacent boards sharing a colour, or palette indexing not wrapping
 *    for negative or large indices;
 *  - ledScrollOffset escaping [0, 1) for negative time or not looping on the
 *    animation period, or ledPulse leaving [0.75, 1.25] or not pulsing around
 *    1;
 *  - the rope braid phase/colour losing its alternation or breaking on
 *    negative positions;
 *  - CricketGround.tsx drifting away from the module (missing imports, a rope
 *    without the braid map, no LED ring mesh, no per-frame animation);
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - package.json not registering the verify:boundary script.
 *
 * Run: npm run verify:boundary
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'boundary-presentation');

const SOURCES = ['services/boundaryPresentation.ts'];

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
  LED_BOARD_COUNT,
  LED_RING_RADIUS_M,
  LED_BOARD_HEIGHT_M,
  LED_RING_BOTTOM_Y_M,
  LED_ANIMATION_PERIOD_S,
  LED_EMISSIVE_BASE,
  ROPE_BRAID_TWISTS,
  ROPE_BRAID_COLORS,
  LED_BOARD_PALETTE,
  ledBoardWidthM,
  ledBoardColor,
  ledBoards,
  ledScrollOffset,
  ledPulse,
  ropeBraidPhase,
  ropeBraidColor,
} = await loadModule('services/boundaryPresentation.ts');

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

await check('1 led ring constants', async () => {
  assert(Number.isInteger(LED_BOARD_COUNT), 'LED_BOARD_COUNT is not an integer');
  assert(LED_BOARD_COUNT >= 24 && LED_BOARD_COUNT <= 96, `LED_BOARD_COUNT ${LED_BOARD_COUNT} left [24, 96]`);
  assert(LED_RING_RADIUS_M > 65 && LED_RING_RADIUS_M <= 70, `LED_RING_RADIUS_M ${LED_RING_RADIUS_M} left (65, 70]`);
  assert(LED_BOARD_HEIGHT_M >= 0.5 && LED_BOARD_HEIGHT_M <= 2, `LED_BOARD_HEIGHT_M ${LED_BOARD_HEIGHT_M} left [0.5, 2]`);
  assert(LED_RING_BOTTOM_Y_M >= 0 && LED_RING_BOTTOM_Y_M < 0.5, `LED_RING_BOTTOM_Y_M ${LED_RING_BOTTOM_Y_M} left [0, 0.5)`);
  assert(LED_ANIMATION_PERIOD_S > 0, 'LED_ANIMATION_PERIOD_S is not positive');
  assert(LED_EMISSIVE_BASE > 1, 'LED_EMISSIVE_BASE is not above 1');
  assert(ROPE_BRAID_TWISTS >= 8, 'ROPE_BRAID_TWISTS is below 8');
  assert.equal(ROPE_BRAID_COLORS.length, 2, 'ROPE_BRAID_COLORS does not hold two colours');
  for (const color of ROPE_BRAID_COLORS) {
    assert(isHex(color), `rope braid colour ${color} is not a hex string`);
  }
  assert.notEqual(ROPE_BRAID_COLORS[0], ROPE_BRAID_COLORS[1], 'the two rope braid colours are identical');
  assert(LED_BOARD_PALETTE.length >= 4, 'LED_BOARD_PALETTE holds fewer than four colours');
  for (const color of LED_BOARD_PALETTE) {
    assert(isHex(color), `palette colour ${color} is not a hex string`);
  }
});

await check('2 ledBoardWidthM formula', async () => {
  const expected = (2 * Math.PI * LED_RING_RADIUS_M) / LED_BOARD_COUNT;
  const actual = ledBoardWidthM();
  closeTo(actual, expected, 1e-9, 'ledBoardWidthM()');
  assert(actual >= 1 && actual <= 12, `the board width ${actual} m left [1, 12]`);
});

await check('3 ledBoards geometry', async () => {
  const boards = ledBoards();
  assert.equal(boards.length, LED_BOARD_COUNT, 'the board list length drifted');
  for (let i = 0; i < LED_BOARD_COUNT; i++) {
    const board = boards[i];
    assert.equal(board.index, i, `board ${i} carries the wrong index`);
    closeTo(board.angle, (i * 2 * Math.PI) / LED_BOARD_COUNT, 1e-9, `board ${i} angle`);
    closeTo(board.x, LED_RING_RADIUS_M * Math.cos(board.angle), 1e-9, `board ${i} x`);
    closeTo(board.z, LED_RING_RADIUS_M * Math.sin(board.angle), 1e-9, `board ${i} z`);
    assert.equal(board.color, ledBoardColor(i), `board ${i} colour does not match the palette cycle`);
    assert.equal(board.widthM, ledBoardWidthM(), `board ${i} width does not match ledBoardWidthM()`);
  }
  for (let i = 0; i < LED_BOARD_COUNT; i++) {
    const next = (i + 1) % LED_BOARD_COUNT;
    assert.notEqual(boards[i].color, boards[next].color, `boards ${i} and ${next} share a colour`);
  }
});

await check('4 ledBoardColor cycles', async () => {
  const paletteLen = LED_BOARD_PALETTE.length;
  for (let i = -1; i <= paletteLen + 2; i++) {
    const color = ledBoardColor(i);
    assert(isHex(color), `ledBoardColor(${i}) returned ${color}, which is not a hex string`);
    assert.equal(color, LED_BOARD_PALETTE[((i % paletteLen) + paletteLen) % paletteLen], `ledBoardColor(${i}) broke the palette cycle`);
  }
  for (let i = 0; i < paletteLen; i++) {
    assert.equal(ledBoardColor(i + paletteLen), ledBoardColor(i), `ledBoardColor does not repeat every ${paletteLen} boards`);
  }
  assert.equal(ledBoardColor(-1), LED_BOARD_PALETTE[paletteLen - 1], 'ledBoardColor(-1) is not the last palette colour');
});

await check('5 ledScrollOffset wraps', async () => {
  assert.equal(ledScrollOffset(0), 0, 'ledScrollOffset(0) is not 0');
  assert.equal(ledScrollOffset(LED_ANIMATION_PERIOD_S), 0, 'ledScrollOffset does not loop on the period');
  closeTo(ledScrollOffset(LED_ANIMATION_PERIOD_S / 2), 0.5, 1e-9, 'ledScrollOffset(half period)');
  for (let i = 0; i < 40; i++) {
    const seconds = (-3 + (8 * i) / 39) * LED_ANIMATION_PERIOD_S;
    const offset = ledScrollOffset(seconds);
    assert(Number.isFinite(offset), `ledScrollOffset(${seconds}) is not finite`);
    assert(offset >= 0 && offset < 1, `ledScrollOffset(${seconds}) = ${offset} left [0, 1)`);
  }
});

await check('6 ledPulse is bounded', async () => {
  closeTo(ledPulse(0), 1, 1e-9, 'ledPulse(0)');
  let sawAbove = false;
  let sawBelow = false;
  for (let i = 0; i < 200; i++) {
    const seconds = -20 + (40 * i) / 199;
    const pulse = ledPulse(seconds);
    assert(pulse >= 0.75 && pulse <= 1.25, `ledPulse(${seconds}) = ${pulse} left [0.75, 1.25]`);
    if (pulse > 1) sawAbove = true;
    if (pulse < 1) sawBelow = true;
    closeTo(pulse, ledPulse(seconds + LED_ANIMATION_PERIOD_S), 1e-9, `ledPulse(${seconds}) period equality`);
  }
  assert(sawAbove, 'ledPulse never rises above 1');
  assert(sawBelow, 'ledPulse never falls below 1');
});

await check('7 rope braid phase and colour', async () => {
  assert.equal(ropeBraidPhase(0), 0, 'ropeBraidPhase(0) is not 0');
  assert.equal(ropeBraidPhase(0.5), ROPE_BRAID_TWISTS / 2, 'ropeBraidPhase(0.5) is not half the twists');
  assert.equal(ropeBraidPhase(1), ROPE_BRAID_TWISTS, 'ropeBraidPhase(1) is not the twist count');
  assert.equal(ropeBraidColor(0), ROPE_BRAID_COLORS[0], 'ropeBraidColor(0) is not the first rope colour');
  assert.equal(
    ropeBraidColor(1.5 / ROPE_BRAID_TWISTS),
    ROPE_BRAID_COLORS[1],
    'stripe 1 (phase 1.5 floors to 1, an odd stripe) is not the second rope colour',
  );
  for (let i = 0; i <= ROPE_BRAID_TWISTS - 2; i++) {
    const expected = i % 2 === 0 ? ROPE_BRAID_COLORS[0] : ROPE_BRAID_COLORS[1];
    assert.equal(ropeBraidColor((i + 0.5) / ROPE_BRAID_TWISTS), expected, `stripe ${i} does not alternate`);
  }
  assert(
    ropeBraidColor(1) === ROPE_BRAID_COLORS[0] || ropeBraidColor(1) === ROPE_BRAID_COLORS[1],
    'ropeBraidColor(1) is not one of the two rope colours',
  );
  assert(isHex(ropeBraidColor(-0.1)), 'ropeBraidColor(-0.1) is not a hex string');
});

await check('8 CricketGround.tsx wires rope and LED ring', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'CricketGround.tsx'), 'utf8');
  assert(
    text.includes("import { useFrame } from '@react-three/fiber';"),
    'CricketGround.tsx does not import useFrame from @react-three/fiber',
  );
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/boundaryPresentation'/);
  assert(importMatch, 'CricketGround.tsx does not import from services/boundaryPresentation');
  for (const name of [
    'LED_BOARD_COUNT',
    'LED_BOARD_HEIGHT_M',
    'LED_EMISSIVE_BASE',
    'LED_RING_BOTTOM_Y_M',
    'LED_RING_RADIUS_M',
    'ledBoardColor',
    'ledPulse',
    'ledScrollOffset',
    'ropeBraidColor',
  ]) {
    assert(new RegExp(`\\b${name}\\b`).test(importMatch[1]), `the ${name} import is missing`);
  }
  for (const needle of [
    'name="led-boundary"',
    'map={ropeMap}',
    'emissiveMap={ledMap}',
    'emissiveIntensity={LED_EMISSIVE_BASE}',
    'ledScrollOffset(state.clock.elapsedTime)',
    'ledPulse(state.clock.elapsedTime)',
    'DoubleSide',
    'RepeatWrapping',
    'useFrame(',
  ]) {
    assert(text.includes(needle), `CricketGround.tsx is missing ${needle}`);
  }
  assert(
    /args=\{\[\s*LED_RING_RADIUS_M,\s*LED_RING_RADIUS_M,\s*LED_BOARD_HEIGHT_M,/.test(text),
    'the LED ring cylinder is not built from the ring constants',
  );
});

await check('9 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'boundaryPresentation.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('10 package.json registers verify:boundary', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:boundary'],
    'node scripts/verify-boundary.mjs',
    'package.json does not register verify:boundary',
  );
});

process.exitCode = failures ? 1 : 0;