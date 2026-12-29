#!/usr/bin/env node
/**
 * Self-check for crop-mode zoom UX: the gesture-proportional wheel zoom
 * mapping and the Fill-restore condition. The ui package has no test
 * runner, so — like scripts/selfcheck-spread-frames.mjs — this imports the
 * actual pure editor module directly (Node's type stripping runs the .ts
 * source; cropZoom.ts has no runtime imports).
 *
 * Covered invariants:
 *   1. Direction: deltaY < 0 (scroll up / pinch out) zooms in (factor > 1),
 *      deltaY > 0 zooms out (< 1), zero delta is neutral.
 *   2. Proportionality: the factor derives from the delta MAGNITUDE via an
 *      exponential mapping — doubling the delta doubles the log-factor —
 *      unlike the old fixed 1.08x-per-event step (a 1px delta must NOT
 *      zoom 1.08x).
 *   3. deltaMode: line-mode deltas are normalized to pixels (1 line = 32px,
 *      same units as the canvas wheel handler), so a 3-line detent behaves
 *      like a ~96px pixel delta.
 *   4. Per-event clamp: huge deltas (mouse detents, page mode) are capped
 *      so one event cannot leap the zoom; the cap is symmetric.
 *   5. No magnetic snap + clamp bounds: zooming out from just above scale 1
 *      lands continuously between 1 and the start (never snapped to
 *      exactly 1); the [1, 4] clamp holds — scale 1 (fill) is the floor,
 *      reached only through the clamp.
 *   6. Fill condition: the restore button shows exactly when scale/offsets
 *      deviate from the default cover fit; anchor overrides alone do not
 *      count (a baked anchor reproduces the smart default).
 *
 * Run: node scripts/selfcheck-crop-zoom.mjs
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  clampCropScale,
  cropZoomFactor,
  isCropAdjusted,
  CROP_SCALE_MIN,
  CROP_SCALE_MAX,
  CROP_ZOOM_SENSITIVITY,
} = await import(path.join(ROOT, 'packages/ui/src/editor/cropZoom.ts'));

let failures = 0;
function assert(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}`);
  }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// ── 1. Direction ──
assert(cropZoomFactor(-10, 0) > 1, 'deltaY < 0 (scroll up / pinch out) zooms in');
assert(cropZoomFactor(10, 0) < 1, 'deltaY > 0 zooms out');
assert(near(cropZoomFactor(0, 0), 1), 'zero delta is neutral (factor 1)');

// ── 2. Proportionality (exponential mapping, pre-clamp deltas) ──
// Sensitivity dial: exported constant, 0.003 (50% faster than the original
// 0.002), and the per-pixel log-factor equals it exactly.
assert(near(CROP_ZOOM_SENSITIVITY, 0.003), 'sensitivity dial is the exported 0.003 constant');
assert(
  near(CROP_ZOOM_SENSITIVITY / 0.002, 1.5),
  'sensitivity is 50% faster than the original 0.002 dial',
);
assert(
  near(Math.log(cropZoomFactor(-10, 0)) / 10, CROP_ZOOM_SENSITIVITY),
  'per-pixel log-factor equals the sensitivity constant',
);
const f2 = cropZoomFactor(-2, 0);
const f4 = cropZoomFactor(-4, 0);
assert(
  near(Math.log(f4) / Math.log(f2), 2, 1e-9),
  'doubling the delta doubles the log-factor (gesture-proportional)',
);
assert(
  cropZoomFactor(-1, 0) < 1.01,
  'a 1px trackpad delta zooms ~1.003x, not the old fixed 1.08x step',
);
assert(
  !near(cropZoomFactor(-1, 0), 1.08) && !near(cropZoomFactor(-50, 0), 1.08),
  'no fixed per-event factor remains',
);

// ── 3. deltaMode normalization (1 line = 32px, 1 page = 400px) ──
assert(near(cropZoomFactor(-1, 1), cropZoomFactor(-32, 0)), 'line mode: 1 line == 32px');
assert(
  near(cropZoomFactor(-3, 1), cropZoomFactor(-96, 0)),
  'line mode: a 3-line detent == a 96px pixel delta',
);

// ── 4. Per-event clamp ──
assert(
  near(cropZoomFactor(-10000, 0), cropZoomFactor(-60, 0)),
  'huge pixel delta is clamped to the per-event cap',
);
assert(
  near(cropZoomFactor(-1, 2), cropZoomFactor(-60, 0)),
  'page mode (400px/line) is clamped to the same cap',
);
assert(
  near(cropZoomFactor(-10000, 0), 1 / cropZoomFactor(10000, 0)),
  'the clamp is symmetric (zoom-in cap == 1 / zoom-out cap)',
);
assert(
  cropZoomFactor(-10000, 0) < 1.21,
  'one clamped event zooms at most ~1.20x — no leap from a mouse detent',
);

// ── 5. No magnetic snap; clamp bounds [1, 4] ──
assert(near(CROP_SCALE_MIN, 1) && near(CROP_SCALE_MAX, 4), 'clamp bounds are [1, 4]');
assert(near(clampCropScale(0.5), 1), 'scale clamps up to the fill floor (1)');
assert(near(clampCropScale(9), 4), 'scale clamps down to the ceiling (4)');
assert(near(clampCropScale(2.5), 2.5), 'in-range scale passes through untouched');
const nearFill = clampCropScale(1.05 * cropZoomFactor(2, 0));
assert(
  nearFill > 1 && nearFill < 1.05,
  `zoom-out from 1.05 lands continuously at ~${nearFill.toFixed(4)} — no snap to exactly 1`,
);
assert(!near(nearFill, 1), 'the old |k-1| < 0.06 magnetic snap is gone');
// Zoom-out repeatedly from 2x: values decrease smoothly and only reach
// exactly 1 through the clamp floor.
let k = 2;
let sawFloor = false;
let undershot = false;
for (let i = 0; i < 500; i++) {
  const next = clampCropScale(k * cropZoomFactor(5, 0));
  if (next < k) {
    if (next < 1) undershot = true;
    k = next;
  }
  if (k === 1) {
    sawFloor = true;
    break;
  }
}
assert(!undershot, 'zoom-out never undershoots below the fill floor');
assert(sawFloor, 'repeated zoom-out eventually rests exactly at the fill floor via the clamp');

// ── 6. Fill-restore condition ──
assert(
  !isCropAdjusted({ contentScale: 1, offsetX: 0, offsetY: 0 }),
  'default cover fit (scale 1, no offset) hides the Fill button',
);
assert(!isCropAdjusted({}), 'undefined scale/offsets read as the default fit');
assert(isCropAdjusted({ contentScale: 1.5 }), 'zoomed content shows the Fill button');
assert(isCropAdjusted({ offsetX: 5 }), 'panned content (offsetX) shows the Fill button');
assert(isCropAdjusted({ offsetY: -3 }), 'panned content (offsetY) shows the Fill button');
assert(
  !isCropAdjusted({ contentScale: 1, offsetX: 0, offsetY: 0, anchorX: 0.3, anchorY: 0.3 }),
  'anchor overrides alone do not show the Fill button (baked anchor == smart default)',
);

console.log(failures === 0 ? '\nAll crop-zoom self-checks passed.' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
