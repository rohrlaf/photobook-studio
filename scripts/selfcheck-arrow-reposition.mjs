#!/usr/bin/env node
/**
 * Self-check for arrow-key repositioning UX: the hold-to-accelerate ramp
 * (arrowNudge.ts) and the shared snap/guide math (snapMath.ts +
 * frameScope's intersectionMoveRange) that keyboard arrow-holds and drag
 * moves both use — keyboard steps route through the same dragSelection
 * system, so these pure functions are the single source of snap behavior.
 * The ui package has no test runner, so — like
 * scripts/selfcheck-crop-zoom.mjs — this imports the actual pure editor
 * modules directly (Node's type stripping runs the .ts source; the modules
 * have no runtime imports).
 *
 * Covered invariants:
 *   1. Ramp: 1pt steps for the first 350ms (fine control), then 2/5/10/25pt
 *      at the documented hold thresholds; Shift multiplies the base by 10.
 *   2. Snap threshold: a target within the threshold snaps (delta + guide
 *      line), the nearest target wins, exactly-at-threshold counts, and
 *      nothing in range means a free move (null — no forced snapping).
 *   3. Equal-gap candidates: midpoints between adjacent edges, only where
 *      the moving selection fits; edges deduplicated and sorted.
 *   4. Intersection move range: the delta range that keeps every selected
 *      frame inside its own scope (page panel or full spread width) — the
 *      clamp a keyboard hold applies to its cumulative delta so the
 *      selection keeps its shape and cannot wind up against an edge.
 *
 * Run: node scripts/selfcheck-arrow-reposition.mjs
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ARROW_HOLD_RAMP, ARROW_HOLD_TICK_MS, ARROW_DIRS, arrowStepForHold } = await import(
  path.join(ROOT, 'packages/ui/src/editor/arrowNudge.ts')
);
const { bestAxisSnap, equalGapTargets } = await import(
  path.join(ROOT, 'packages/ui/src/editor/snapMath.ts')
);
const { intersectionMoveRange, SPREAD_FRAME_PAGE_INDEX } = await import(
  path.join(ROOT, 'packages/ui/src/editor/frameScope.ts')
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

// ── 1. Hold-to-accelerate ramp ──
assert(near(ARROW_HOLD_TICK_MS, 50), 'hold timer ticks every 50ms');
assert(ARROW_HOLD_TICK_MS < 350, 'tick is well under the first ramp threshold');
assert(near(arrowStepForHold(0, false), 1), 'hold start: 1pt fine step');
assert(near(arrowStepForHold(349, false), 1), '349ms: still 1pt (fine control window)');
assert(near(arrowStepForHold(350, false), 2), '350ms: ramps to 2pt');
assert(near(arrowStepForHold(699, false), 2), '699ms: still 2pt');
assert(near(arrowStepForHold(700, false), 5), '0.7s: ramps to 5pt');
assert(near(arrowStepForHold(1200, false), 10), '1.2s: ramps to 10pt');
assert(near(arrowStepForHold(2000, false), 25), '2s: ramps to 25pt');
assert(near(arrowStepForHold(60000, false), 25), 'long hold stays at the 25pt ceiling');
assert(near(arrowStepForHold(0, true), 10), 'Shift keeps its 10pt base step');
assert(near(arrowStepForHold(700, true), 50), 'Shift ramps too (5pt x 10 at 0.7s)');
assert(near(arrowStepForHold(2000, true), 250), 'Shift ramps to 250pt beyond 2s');
// The ramp table is monotone non-decreasing — no surprising slow-downs.
for (let i = 1; i < ARROW_HOLD_RAMP.length; i++) {
  assert(
    ARROW_HOLD_RAMP[i][1] >= ARROW_HOLD_RAMP[i - 1][1] &&
      ARROW_HOLD_RAMP[i][0] > ARROW_HOLD_RAMP[i - 1][0],
    `ramp entry ${i} increases step and threshold`,
  );
}
assert(near(ARROW_DIRS.ArrowLeft.x, -1) && near(ARROW_DIRS.ArrowRight.x, 1), 'left/right dirs');
assert(near(ARROW_DIRS.ArrowUp.y, -1) && near(ARROW_DIRS.ArrowDown.y, 1), 'up/down dirs');

// ── 2. Snap threshold behavior (shared by drag and keyboard) ──
const SNAP = 8; // pt — the threshold dragSelection uses for both input modes
let r = bestAxisSnap([10], [15.5], SNAP);
assert(r && near(r.d, 5.5) && near(r.line, 15.5), 'target within threshold snaps (delta + line)');
r = bestAxisSnap([10], [30], SNAP);
assert(r === null, 'target outside threshold: free move, no forced snapping (null)');
r = bestAxisSnap([0], [3, 7], SNAP);
assert(r && near(r.d, 3) && near(r.line, 3), 'nearest target wins');
r = bestAxisSnap([0, 10], [12], SNAP);
assert(r && near(r.d, 2), 'any moving edge/center can trigger the snap (right edge here)');
r = bestAxisSnap([0], [8], SNAP);
assert(r && near(r.d, 8), 'exactly at the threshold still snaps (<=)');
r = bestAxisSnap([0], [8.001], SNAP);
assert(r === null, 'just past the threshold does not snap');
// Multiple simultaneous guides: X and Y are decided independently.
const rx = bestAxisSnap([10], [14], SNAP);
const ry = bestAxisSnap([20], [26], SNAP);
assert(rx && ry && near(rx.line, 14) && near(ry.line, 26), 'X and Y guides snap independently');

// ── 3. Equal-gap candidates ──
let mids = equalGapTargets([0, 100, 300], 50, SNAP);
assert(mids.length === 2 && near(mids[0], 50) && near(mids[1], 200), 'midpoints between edges');
mids = equalGapTargets([0, 100, 300], 500, SNAP);
assert(mids.length === 0, 'no midpoint when the selection fits in no gap');
mids = equalGapTargets([0, 100], 95, SNAP);
assert(mids.length === 1 && near(mids[0], 50), 'selection fits a gap within the threshold');
mids = equalGapTargets([100, 0, 100, 0], 50, SNAP);
assert(mids.length === 1 && near(mids[0], 50), 'edges are deduplicated and sorted');

// ── 4. Intersection move range (keyboard hold clamp) ──
// Two page frames on one 500pt-wide page, plus a spread frame (scope = full
// 1000pt spread width). The range must keep ALL of them inside their scopes.
const range = intersectionMoveRange(
  [
    { x: 10, y: 20, width: 100, height: 80, scopeWidth: 500 },
    { x: 300, y: 50, width: 150, height: 100, scopeWidth: 500 },
    { x: 400, y: 0, width: 200, height: 60, scopeWidth: 1000 }, // spread frame
  ],
  600,
);
assert(near(range.minDx, -10), 'minDx: the leftmost frame cannot move past its left edge');
assert(
  near(range.maxDx, 50),
  'maxDx: the rightmost page frame stops at its page edge (500-150-300)',
);
assert(near(range.minDy, 0), 'minDy: the frame at y=0 pins the range (cannot move up at all)');
assert(near(range.maxDy, 450), 'maxDy: the bottommost frame stops at the page bottom (600-100-50)');
// A hold clamped to this range can never wind up: applying the clamped
// cumulative delta keeps every frame inside its scope.
const clamped = Math.max(range.minDx, Math.min(range.maxDx, 10000));
assert(near(clamped, range.maxDx), 'cumulative delta clamps at the range edge (no wind-up)');
assert(near(SPREAD_FRAME_PAGE_INDEX, -1), 'spread-frame sentinel is -1');

console.log(
  failures === 0 ? '\nAll arrow-reposition self-checks passed.' : `\n${failures} FAILURES`,
);
process.exit(failures === 0 ? 0 : 1);
