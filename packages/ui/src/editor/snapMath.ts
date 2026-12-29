/**
 * Shared snap/guide math for frame moves — pure module (no React, no runtime
 * imports) so scripts/selfcheck-arrow-reposition.mjs can import it directly
 * with Node's type stripping — the ui package has no test runner.
 *
 * ONE system for drag moves and keyboard (arrow-key) moves: both route
 * through useEditorState.dragSelection, which decides snaps with these
 * functions and renders the winning guide lines as overlay chrome.
 */

/** A winning snap on one axis: `d` is the delta to add to the moving
 *  position, `line` is the guide position to render. */
export interface AxisSnap {
  d: number;
  line: number;
}

/** Best snap on one axis: the nearest target within `threshold` of any of
 *  the moving edges/centers. Returns null when nothing is in range — the
 *  move stays free (no forced snapping). Ties at exactly the threshold
 *  count as in range (<=), matching drag feel. */
export function bestAxisSnap(
  edges: number[],
  targets: number[],
  threshold: number,
): AxisSnap | null {
  let best: AxisSnap | null = null;
  for (const t of targets) {
    for (const e of edges) {
      const d = t - e;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.d))) {
        best = { d, line: t };
      }
    }
  }
  return best;
}

/** Equal-gap guide candidates: midpoints between adjacent edges where the
 *  moving selection actually fits. Snapping the selection's center to a
 *  midpoint makes the gaps on both sides equal (rows, columns, and gaps to
 *  page edges). Edges are deduplicated (rounded to 0.01pt) and sorted. */
export function equalGapTargets(edges: number[], size: number, threshold: number): number[] {
  const xs = [...new Set(edges.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b);
  const mids: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    if (size <= xs[i + 1] - xs[i] + threshold) mids.push((xs[i] + xs[i + 1]) / 2);
  }
  return mids;
}
