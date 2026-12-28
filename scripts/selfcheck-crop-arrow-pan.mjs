#!/usr/bin/env node
/**
 * Self-check for crop-mode arrow-key panning (arrows pan the photo inside the
 * frame while crop/reposition mode is active). The ui package has no test
 * runner, so — like scripts/selfcheck-mcp-app.mjs — this asserts the
 * document-math invariants the feature relies on, using the same core
 * geometry functions the editor and the PDF export share:
 *   1. offsetX/offsetY move the rendered photo 1:1 (linearity — the property
 *      both drag-to-pan and arrow-key panning rely on)
 *   2. bakeAnchor continuity: with the smart-default anchor (portrait photo
 *      in a landscape frame → y=0.3), persisting the effective anchor before
 *      the first pan makes panning jump-free; without baking, the first 1pt
 *      pan would visibly jump the photo (anchor silently falls back 0.3→0.5)
 * Run: node scripts/selfcheck-crop-arrow-pan.mjs   (after pnpm build)
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { effectiveAnchor, getImageGeometry } = await import(
  path.join(ROOT, 'packages/core/dist/layout/imageGeometry.js')
);

let failures = 0;
function assert(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}`);
  }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// Landscape frame, portrait photo → triggers the smart-default upper-third
// anchor (y=0.3), the case where baking matters.
const frame = { width: 200, height: 100 };
const photo = { width: 400, height: 800 };
const img = (content) => ({
  ...frame,
  content: { type: 'image', fit: 'fill', ...content },
});

// ── 1. Offsets pan the rendered photo 1:1 ──
const base = getImageGeometry(img({ anchorX: 0.5, anchorY: 0.5 }), photo);
const panned = getImageGeometry(
  img({ anchorX: 0.5, anchorY: 0.5, offsetX: -10, offsetY: 1 }),
  photo,
);
assert(near(panned.left, base.left - 10), 'offsetX -10 moves photo left edge by exactly -10pt');
assert(near(panned.top, base.top + 1), 'offsetY +1 moves photo top edge by exactly +1pt');
assert(
  near(panned.width, base.width) && near(panned.height, base.height),
  'panning never rescales the photo',
);

// ── 2. bakeAnchor continuity (smart-default anchor case) ──
const smart = effectiveAnchor({}, photo, frame.width, frame.height);
assert(near(smart.y, 0.3), 'smart default anchor is upper-third (y=0.3) for portrait-in-landscape');

const untouched = getImageGeometry(img({}), photo);
const bakedZero = getImageGeometry(
  img({ anchorX: smart.x, anchorY: smart.y, offsetX: 0, offsetY: 0 }),
  photo,
);
assert(
  near(bakedZero.left, untouched.left) && near(bakedZero.top, untouched.top),
  'baking the effective anchor at offset 0 does not move the photo',
);

const bakedPan = getImageGeometry(
  img({ anchorX: smart.x, anchorY: smart.y, offsetX: 0, offsetY: 1 }),
  photo,
);
assert(near(bakedPan.top, untouched.top + 1), 'first 1pt arrow pan after baking is jump-free');

// Without baking, the same 1pt pan jumps: a non-zero offset disables the
// smart default and the anchor silently falls back to 0.5.
const unbakedPan = getImageGeometry(img({ offsetX: 0, offsetY: 1 }), photo);
assert(
  Math.abs(unbakedPan.top - (untouched.top + 1)) > 1,
  'without baking, the first pan would jump the photo (why bakeAnchor is required)',
);

// ── 3. Relative accumulation (mirrors useEditorState.panContent) ──
// offsetX = (offsetX ?? 0) + dx — undefined start must behave as 0.
let acc = {};
acc = { ...acc, offsetX: (acc.offsetX ?? 0) + 1 };
acc = { ...acc, offsetX: (acc.offsetX ?? 0) + 10, offsetY: (acc.offsetY ?? 0) - 1 };
const accGeo = getImageGeometry(img({ anchorX: smart.x, anchorY: smart.y, ...acc }), photo);
assert(
  near(accGeo.left, bakedZero.left + 11) && near(accGeo.top, bakedZero.top - 1),
  'repeated relative pans accumulate from an undefined start (1pt then Shift-10pt)',
);

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll crop-mode arrow-pan checks passed');
