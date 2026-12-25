/**
 * Headless sanity check for services/sightscreenFrame.ts - the metallic
 * truss border bars and the perforated slat panel geometry helpers
 * (issue #38, Phase 3 slice).
 *
 * The failures this harness exists for:
 *  - truss frame constants that put the bars off-screen, too thin, too
 *    thick, or with a non-metal material (metalness / roughness outside
 *    [0, 1], non-hex colours, a slat alpha outside (0, 1], a slat row count
 *    that is not an integer in [6, 20]);
 *  - trussBars() drifting from the four-bar frame formula: a missing rail
 *    or post, a rail at the wrong height, or a bar escaping the frame
 *    rectangle;
 *  - slatRows() losing its symmetry, its uniform spacing, or its inner-panel
 *    bound, or accepting a count of zero, a negative count, or NaN;
 *  - Sightscreen.tsx drifting away from the module (missing imports, a panel
 *    without the slat map, no truss mesh, no texture disposal, a screen that
 *    is no longer tone-mapping free);
 *  - the module picking up an import, require, or browser global and no
 *    longer being pure;
 *  - package.json not registering the verify:sightscreen script.
 *
 * Run: npm run verify:sightscreen
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, 'node_modules', '.cache', 'sightscreen-frame');

const SOURCES = ['services/sightscreenFrame.ts'];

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
  SIGHTS_FRAME_WIDTH_M,
  SIGHTS_FRAME_HEIGHT_M,
  TRUSS_BAR_M,
  TRUSS_DEPTH_M,
  TRUSS_METAL_COLOR,
  TRUSS_METALNESS,
  TRUSS_ROUGHNESS,
  SLAT_ROW_COUNT,
  SLAT_LINE_COLOR,
  SLAT_LINE_ALPHA,
  SLAT_TEXTURE_WIDTH,
  SLAT_TEXTURE_HEIGHT,
  trussBars,
  slatRows,
} = await loadModule('services/sightscreenFrame.ts');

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

const W = SIGHTS_FRAME_WIDTH_M;
const H = SIGHTS_FRAME_HEIGHT_M;
const BAR = TRUSS_BAR_M;

await check('1 sightscreen frame constants', async () => {
  assert.equal(W, 9, 'SIGHTS_FRAME_WIDTH_M is not 9');
  assert.equal(H, 4.5, 'SIGHTS_FRAME_HEIGHT_M is not 4.5');
  assert(TRUSS_BAR_M > 0.05 && TRUSS_BAR_M < 0.3, `TRUSS_BAR_M ${TRUSS_BAR_M} left (0.05, 0.3)`);
  assert(TRUSS_DEPTH_M > 0, 'TRUSS_DEPTH_M is not positive');
  assert(TRUSS_METALNESS >= 0 && TRUSS_METALNESS <= 1, `TRUSS_METALNESS ${TRUSS_METALNESS} left [0, 1]`);
  assert(TRUSS_ROUGHNESS >= 0 && TRUSS_ROUGHNESS <= 1, `TRUSS_ROUGHNESS ${TRUSS_ROUGHNESS} left [0, 1]`);
  assert(isHex(TRUSS_METAL_COLOR), `TRUSS_METAL_COLOR ${TRUSS_METAL_COLOR} is not a hex string`);
  assert(isHex(SLAT_LINE_COLOR), `SLAT_LINE_COLOR ${SLAT_LINE_COLOR} is not a hex string`);
  assert(SLAT_LINE_ALPHA > 0 && SLAT_LINE_ALPHA <= 1, `SLAT_LINE_ALPHA ${SLAT_LINE_ALPHA} left (0, 1]`);
  assert(Number.isInteger(SLAT_ROW_COUNT), 'SLAT_ROW_COUNT is not an integer');
  assert(SLAT_ROW_COUNT >= 6 && SLAT_ROW_COUNT <= 20, `SLAT_ROW_COUNT ${SLAT_ROW_COUNT} left [6, 20]`);
  assert(Number.isInteger(SLAT_TEXTURE_WIDTH) && SLAT_TEXTURE_WIDTH > 0, 'SLAT_TEXTURE_WIDTH is not a positive integer');
  assert(Number.isInteger(SLAT_TEXTURE_HEIGHT) && SLAT_TEXTURE_HEIGHT > 0, 'SLAT_TEXTURE_HEIGHT is not a positive integer');
  assert.equal(typeof trussBars, 'function', 'trussBars is not exported as a function');
  assert.equal(typeof slatRows, 'function', 'slatRows is not exported as a function');
});

await check('2 trussBars frame layout', async () => {
  const bars = trussBars();
  assert.equal(bars.length, 4, 'trussBars() does not return four bars');
  // Top rail.
  closeTo(bars[0].x, 0, 1e-9, 'top rail x');
  closeTo(bars[0].y, H / 2 - BAR / 2, 1e-9, 'top rail y');
  closeTo(bars[0].widthM, W, 1e-9, 'top rail width');
  closeTo(bars[0].heightM, BAR, 1e-9, 'top rail height');
  // Bottom rail.
  closeTo(bars[1].x, 0, 1e-9, 'bottom rail x');
  closeTo(bars[1].y, -(H / 2 - BAR / 2), 1e-9, 'bottom rail y');
  closeTo(bars[1].widthM, W, 1e-9, 'bottom rail width');
  closeTo(bars[1].heightM, BAR, 1e-9, 'bottom rail height');
  // Left post.
  closeTo(bars[2].x, -(W / 2 - BAR / 2), 1e-9, 'left post x');
  closeTo(bars[2].y, 0, 1e-9, 'left post y');
  closeTo(bars[2].widthM, BAR, 1e-9, 'left post width');
  closeTo(bars[2].heightM, H - 2 * BAR, 1e-9, 'left post height');
  // Right post.
  closeTo(bars[3].x, W / 2 - BAR / 2, 1e-9, 'right post x');
  closeTo(bars[3].y, 0, 1e-9, 'right post y');
  closeTo(bars[3].widthM, BAR, 1e-9, 'right post width');
  closeTo(bars[3].heightM, H - 2 * BAR, 1e-9, 'right post height');
});

await check('3 truss bars stay inside the frame', async () => {
  const bars = trussBars();
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    assert(
      Math.abs(bar.x) + bar.widthM / 2 <= W / 2 + 1e-9,
      `bar ${i} escapes the frame horizontally: x ${bar.x}, width ${bar.widthM}`,
    );
    assert(
      Math.abs(bar.y) + bar.heightM / 2 <= H / 2 + 1e-9,
      `bar ${i} escapes the frame vertically: y ${bar.y}, height ${bar.heightM}`,
    );
    assert(bar.widthM > 0 && bar.heightM > 0, `bar ${i} has a non-positive size`);
  }
});

await check('4 slatRows geometry', async () => {
  const rows = slatRows(SLAT_ROW_COUNT);
  assert.equal(rows.length, SLAT_ROW_COUNT, 'slatRows() returned the wrong number of rows');
  const last = rows.length - 1;
  for (let i = 0; i <= last; i++) {
    assert(Number.isFinite(rows[i]), `row ${i} is not finite`);
    assert(rows[i] === -rows[last - i], `row ${i} is not the mirror of row ${last - i}`);
    assert(Math.abs(rows[i]) <= H / 2 - BAR + 1e-9, `row ${i} at ${rows[i]} left the inner panel`);
  }
  for (let i = 1; i <= last; i++) {
    assert(rows[i] > rows[i - 1], `rows are not strictly increasing at ${i}`);
  }
  const expectedGap = (H - 2 * BAR) / SLAT_ROW_COUNT;
  for (let i = 1; i <= last; i++) {
    closeTo(rows[i] - rows[i - 1], expectedGap, 1e-9, `gap between rows ${i - 1} and ${i}`);
  }
});

await check('5 slatRows rejects bad counts', async () => {
  assert.deepEqual(slatRows(0), [], 'slatRows(0) is not empty');
  assert.deepEqual(slatRows(-3), [], 'slatRows(-3) is not empty');
  assert.deepEqual(slatRows(NaN), [], 'slatRows(NaN) is not empty');
  assert.deepEqual(slatRows(Infinity), [], 'slatRows(Infinity) is not empty');
  assert.equal(slatRows(12.9).length, 12, 'slatRows(12.9) does not floor to 12 rows');
  assert.deepEqual(slatRows(12.9), slatRows(12), 'slatRows(12.9) does not match slatRows(12)');
  assert.equal(slatRows(7.2).length, 7, 'slatRows(7.2) does not floor to 7 rows');
});

await check('6 Sightscreen.tsx imports the frame module', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Sightscreen.tsx'), 'utf8');
  const importMatch = text.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/services\/sightscreenFrame'/);
  assert(importMatch, 'Sightscreen.tsx does not import from services/sightscreenFrame');
  for (const name of [
    'SIGHTS_FRAME_HEIGHT_M',
    'SLAT_LINE_ALPHA',
    'SLAT_LINE_COLOR',
    'SLAT_ROW_COUNT',
    'SLAT_TEXTURE_HEIGHT',
    'SLAT_TEXTURE_WIDTH',
    'TRUSS_DEPTH_M',
    'TRUSS_METAL_COLOR',
    'TRUSS_METALNESS',
    'TRUSS_ROUGHNESS',
    'slatRows',
    'trussBars',
  ]) {
    assert(new RegExp(`\\b${name}\\b`).test(importMatch[1]), `the ${name} import is missing`);
  }
});

await check('7 Sightscreen.tsx wires truss and panel', async () => {
  const text = await fs.readFile(path.join(root, 'components', 'Sightscreen.tsx'), 'utf8');
  for (const needle of [
    'trussBars()',
    'slatRows(',
    'name="sightscreen"',
    'trussBars().map',
    'boxGeometry args={[bar.widthM, bar.heightM, TRUSS_DEPTH_M]}',
    'TRUSS_METAL_COLOR',
    'TRUSS_METALNESS',
    'TRUSS_ROUGHNESS',
    'SLAT_LINE_ALPHA',
    'SLAT_LINE_COLOR',
    'map={panelMap}',
    'panelMap?.dispose()',
    'toneMapped={false}',
  ]) {
    assert(text.includes(needle), `Sightscreen.tsx is missing ${needle}`);
  }
});

await check('8 module stays pure', async () => {
  const text = await fs.readFile(path.join(root, 'services', 'sightscreenFrame.ts'), 'utf8');
  for (const needle of ['import ', 'require(', 'window', 'document', 'performance.now']) {
    assert(!text.includes(needle), `the module is not pure: it contains ${needle}`);
  }
});

await check('9 package.json registers verify:sightscreen', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['verify:sightscreen'],
    'node scripts/verify-sightscreen.mjs',
    'package.json does not register verify:sightscreen',
  );
});

process.exitCode = failures ? 1 : 0;
