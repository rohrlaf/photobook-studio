#!/usr/bin/env node
/**
 * Self-check for spread-level frame (Spread.frames) editor support: frame
 * scope resolution, spread-coordinate geometry, photo counts, and the
 * layout-template data path. The ui package has no test runner, so — like
 * scripts/selfcheck-crop-arrow-pan.mjs — this asserts the pure logic the
 * feature relies on, importing the actual ui modules directly (Node's type
 * stripping runs the .ts sources; frameScope.ts is import-type-only, and
 * layouts.ts resolves @photobook/core/layout through packages/ui/node_modules
 * after pnpm build).
 *
 * Covered invariants:
 *   1. Frame scope: pageIndex >= 0 resolves page frames, the sentinel (-1)
 *      resolves spread.frames — the threading every spread-frame action uses.
 *   2. Spread width: content spread = 2x page width; cover adds the spine
 *      panel. Spread frames clamp against this, not a page width.
 *   3. Photo counts include spread frames — a spread whose only photo lives
 *      in a spread frame must not read "0 photos" (the Pages panel bug).
 *   4. Template data path: core's spread-frame templates reach the editor
 *      with spreadFrames slots (normalized to full spread width) and empty
 *      per-page slots, and convert to absolute spread-coordinate geometry.
 *   5. Toolbar flip rule: the right-anchored hover toolbar extends leftward
 *      inside the frame, so it flips to the frame's left edge only when the
 *      frame's right edge is past the viewport's right edge — not a full
 *      toolbar-width early (which put full-width frames' toolbars at
 *      top-left at fit zoom while still fully visible at top-right).
 *
 * Run: node scripts/selfcheck-spread-frames.mjs   (after pnpm build)
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  SPREAD_FRAME_PAGE_INDEX,
  framesOfScope,
  panelWidthOf,
  spreadWidthOf,
  clampFrameToScope,
  countSpreadPhotos,
  spreadSlotsToFrames,
  toolbarFlipsLeft,
} = await import(path.join(ROOT, 'packages/ui/src/editor/frameScope.ts'));
const { LAYOUT_TEMPLATES, transformTemplate } = await import(
  path.join(ROOT, 'packages/ui/src/editor/layouts.ts')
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

const imageFrame = (id, photoId) => ({
  id,
  type: 'image',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
  zIndex: 0,
  content: { type: 'image', photoId, fit: 'fill' },
});
const textFrame = (id) => ({
  id,
  type: 'text',
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  rotation: 0,
  zIndex: 0,
  content: { type: 'text', text: 'hi' },
});
const page = (number, frames) => ({ id: `page-${number}`, number, frames });
const spread = (pages, frames) => ({ id: 'spread-1', pages, frames });

// ── 1. Frame scope resolution ──
console.log('frame scope:');
const s = spread(
  [page(1, [imageFrame('p1', 'photo-a')]), page(2, [imageFrame('p2', 'photo-b')])],
  [imageFrame('sf', 'photo-c')],
);
assert(SPREAD_FRAME_PAGE_INDEX === -1, 'spread scope sentinel is -1');
assert(
  framesOfScope(s, 0)?.[0]?.id === 'p1' && framesOfScope(s, 1)?.[0]?.id === 'p2',
  'page scope resolves that page’s frames',
);
assert(
  framesOfScope(s, SPREAD_FRAME_PAGE_INDEX)?.[0]?.id === 'sf',
  'sentinel scope resolves spread.frames',
);
assert(framesOfScope(s, 5) === undefined, 'out-of-range page index resolves undefined');
assert(framesOfScope(undefined, 0) === undefined, 'missing spread resolves undefined');

// ── 2. Spread width and clamping ──
console.log('spread geometry:');
const PAGE_W = 603.78;
const PAGE_H = 782.36;
assert(
  near(spreadWidthOf(spread([page(1, []), page(2, [])], []), PAGE_W, 0), 2 * PAGE_W),
  'content spread width = 2x page width',
);
const cover = spread([page(0, []), page(-1, []), page(-2, [])], []);
assert(
  near(spreadWidthOf(cover, PAGE_W, 25), 2 * PAGE_W + 25),
  'cover spread width includes the narrow spine panel',
);
assert(near(panelWidthOf(page(-1, []), PAGE_W, 25), 25), 'spine panel uses spine width');
assert(near(panelWidthOf(page(3, []), PAGE_W, 25), PAGE_W), 'content panel uses page width');

// A spread frame as wide as the full spread clamps at x=0, not at page width.
const wide = { x: 50, y: 10, width: 2 * PAGE_W, height: 100 };
const clamped = clampFrameToScope(wide, 2 * PAGE_W, PAGE_H);
assert(near(clamped.x, 0), 'full-spread-width frame clamps to spread x=0');
assert(near(clamped.y, 10), 'y within page height stays put');
const overY = clampFrameToScope(
  { x: 0, y: PAGE_H - 50, width: 100, height: 100 },
  2 * PAGE_W,
  PAGE_H,
);
assert(near(overY.y, PAGE_H - 100), 'y clamps into the page height');

// ── 3. Photo counts include spread frames ──
console.log('photo counts:');
const onlySpread = countSpreadPhotos(
  spread([page(1, []), page(2, [])], [imageFrame('sf', 'photo-c')]),
);
assert(
  onlySpread.imageFrames === 1 && onlySpread.placedPhotos === 1,
  'spread with ONLY a spread frame counts 1 placed photo (not 0)',
);
const mixed = countSpreadPhotos(
  spread(
    [page(1, [imageFrame('p1', 'photo-a'), textFrame('t1')]), page(2, [imageFrame('p2', '')])],
    [imageFrame('sf', 'photo-c')],
  ),
);
assert(
  mixed.imageFrames === 3 && mixed.placedPhotos === 2,
  'page + spread frames count together; empty image frame and text frame handled',
);
const none = countSpreadPhotos(spread([page(1, []), page(2, [])], []));
assert(none.imageFrames === 0 && none.placedPhotos === 0, 'blank spread counts zero');

// ── 4. Template data path (LayoutPicker previews + apply) ──
console.log('template data path:');
const matted = LAYOUT_TEMPLATES.find((t) => t.id === 'spread-full-matted');
const bleed = LAYOUT_TEMPLATES.find((t) => t.id === 'spread-full-bleed');
assert(!!matted && !!bleed, 'full-spread templates are in the editor template list');
assert(
  matted.spreadFrames?.length === 1 && matted.slots.length === 0 && !matted.pages,
  'matted template carries spreadFrames slots and no per-page slots',
);
assert(
  near(bleed.spreadFrames[0].x, 0) &&
    near(bleed.spreadFrames[0].width, 1) &&
    near(bleed.spreadFrames[0].height, 1),
  'bleed template frame covers the full spread (0,0,1,1)',
);
assert(
  matted.spreadFrames[0].x > 0 && matted.spreadFrames[0].width < 1,
  'matted template frame is inset (white margins visible in the preview)',
);

// Normalized slots -> absolute spread-coordinate geometry (the conversion
// applyLayoutTemplate uses; mirrors core fillSpread with margin 0).
const rects = spreadSlotsToFrames(matted.spreadFrames, 2 * PAGE_W, PAGE_H);
assert(
  near(rects[0].x, matted.spreadFrames[0].x * 2 * PAGE_W) &&
    near(rects[0].width, matted.spreadFrames[0].width * 2 * PAGE_W) &&
    near(rects[0].y, matted.spreadFrames[0].y * PAGE_H) &&
    near(rects[0].height, matted.spreadFrames[0].height * PAGE_H),
  'spread slots convert to absolute spread coordinates (x/w against full spread width)',
);
const bleedRect = spreadSlotsToFrames(bleed.spreadFrames, 2 * PAGE_W, PAGE_H)[0];
assert(
  near(bleedRect.x, 0) && near(bleedRect.width, 2 * PAGE_W) && near(bleedRect.height, PAGE_H),
  'bleed frame converts to the full spread rect',
);

// Mirror/flip leave the symmetric full-spread templates visually unchanged;
// gap presets must not inset the bleed frame (page-aspect scaling is
// meaningless against spread-width normalization — same rule as core).
const transformed = transformTemplate(bleed, true, true, 'large');
assert(
  near(transformed.spreadFrames[0].x, 0) && near(transformed.spreadFrames[0].width, 1),
  'mirror/flip/gap transforms keep the bleed frame full-spread',
);

// 5. Toolbar flip rule (shared by page and spread frames). The toolbar is
// right-anchored INSIDE the frame (right-1 = 4px), extending leftward, so
// it is fully visible whenever the frame's right edge is on-screen.
const VIEW_W = 1200;
assert(
  toolbarFlipsLeft(VIEW_W - 40, VIEW_W) === false,
  'fit-zoom full-width frame (right edge 40px inside viewport) keeps toolbar top-right',
);
assert(
  toolbarFlipsLeft(VIEW_W - 200, VIEW_W) === false,
  'comfortably on-screen right edge keeps toolbar top-right',
);
assert(
  toolbarFlipsLeft(VIEW_W + 4, VIEW_W) === false,
  'right edge exactly at the viewport edge (toolbar right edge at viewW-4) still visible',
);
assert(
  toolbarFlipsLeft(VIEW_W + 5, VIEW_W) === true,
  "right edge past the viewport edge flips the toolbar to the frame's left edge",
);
assert(
  toolbarFlipsLeft(VIEW_W + 500, VIEW_W) === true,
  'zoomed/panned frame with right edge far off-screen flips left',
);
assert(toolbarFlipsLeft(500, 0) === false, 'no viewport measurement yet (viewW 0) never flips');

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
