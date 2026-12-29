/**
 * Arrow-key repositioning hold ramp — pure module (no React, no runtime
 * imports) so scripts/selfcheck-arrow-reposition.mjs can import it directly
 * with Node's type stripping — the ui package has no test runner.
 *
 * Mechanism: steps are driven by the canvas's OWN hold timer (keydown starts
 * it, keyup stops it); OS key-repeat events (e.repeat) are ignored so the two
 * mechanisms never double-count. One mechanism, deterministic feel.
 */

/** Hold-duration ramp: [heldMs, stepPt] pairs, first match at or below the
 *  held time wins. 1pt steps for the first 350ms give fine control; the step
 *  then grows the longer the key is held, so a long press repositions fast.
 *  Shift multiplies the step by 10 (its 10pt base ramps the same way). */
export const ARROW_HOLD_RAMP: ReadonlyArray<readonly [number, number]> = [
  [0, 1], //   0–350ms: fine 1pt steps
  [350, 2], // 350–700ms
  [700, 5], // 0.7–1.2s
  [1200, 10], // 1.2–2s
  [2000, 25], // beyond 2s: coarse repositioning
];

/** Hold timer tick in ms. 50ms keeps fine steps smooth (20 steps/s at 1pt)
 *  while staying well under the first ramp threshold. */
export const ARROW_HOLD_TICK_MS = 50;

/** Unit direction per arrow key. */
export const ARROW_DIRS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Step size in pt for a hold of `heldMs` milliseconds. Shift multiplies the
 *  ramped base step by 10 (10/20/50/100/250pt over the same thresholds). */
export function arrowStepForHold(heldMs: number, shift: boolean): number {
  let step = ARROW_HOLD_RAMP[0][1];
  for (const [t, s] of ARROW_HOLD_RAMP) {
    if (heldMs >= t) step = s;
  }
  return step * (shift ? 10 : 1);
}
