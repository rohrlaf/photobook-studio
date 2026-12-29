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
 *  count as in range (<=), matching drag feel.
 *
 *  `step` is the signed movement of the CURRENT step on this axis (edges are
 *  evaluated at their post-step positions, same convention as
 *  dragSelection). When given, the directional rule applies: a candidate
 *  only snaps when the step moves TOWARD it — the step must shrink the
 *  distance to the target (|d| after < |d + step| before). A step that moves
 *  AWAY from a guide never re-snaps, so a 1pt fine step escapes a snapped
 *  position immediately instead of being pulled back by the 8pt threshold
 *  (the snap-escape trap). Direction is per candidate: a step away from
 *  guide A may still snap to guide B it approaches. Landing exactly on a
 *  target (d === 0) always stays eligible — zero adjustment, guide line
 *  shown. Omit `step` for the undirected behavior. */
export function bestAxisSnap(
  edges: number[],
  targets: number[],
  threshold: number,
  step?: number,
): AxisSnap | null {
  let best: AxisSnap | null = null;
  for (const t of targets) {
    for (const e of edges) {
      const d = t - e;
      if (step !== undefined && d !== 0 && !(Math.abs(d) < Math.abs(d + step))) continue;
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
