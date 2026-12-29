/**
 * Frame scope helpers — a frame lives either on a PAGE (page-local
 * coordinates) or on the SPREAD itself (Spread.frames, spread coordinates:
 * x from the spread's left edge, spanning both pages across the gutter).
 *
 * The editor's action layer is page-index-threaded, so spread scope is
 * expressed as a sentinel page index (SPREAD_FRAME_PAGE_INDEX = -1) that
 * every frame lookup resolves through framesOfScope. Pure module (no React,
 * type-only imports) so scripts/selfcheck-spread-frames.mjs can import it
 * directly with Node's type stripping — the ui package has no test runner.
 */
import type { EditorFrame, EditorPage, EditorSpread } from './useEditorState';

/** Sentinel pageIndex: the frame belongs to spread.frames, not to a page. */
export const SPREAD_FRAME_PAGE_INDEX = -1;

/** The frames container for a scope: pageIndex >= 0 → that page's frames;
 *  SPREAD_FRAME_PAGE_INDEX → the spread's own frames. */
export function framesOfScope(
  spread: EditorSpread | undefined,
  pageIndex: number,
): EditorFrame[] | undefined {
  if (!spread) return undefined;
  return pageIndex === SPREAD_FRAME_PAGE_INDEX ? spread.frames : spread.pages[pageIndex]?.frames;
}

/** Panel width in points — the cover's spine panel is narrower than a page. */
export function panelWidthOf(
  page: Pick<EditorPage, 'number'>,
  pageWidth: number,
  spineWidth: number,
): number {
  return page.number === -1 ? spineWidth || 20 : pageWidth;
}

/** Full spread width in points (sum of panel widths). Spread-frame geometry
 *  is clamped against this, not against a single page width. */
export function spreadWidthOf(spread: EditorSpread, pageWidth: number, spineWidth: number): number {
  return spread.pages.reduce((n, p) => n + panelWidthOf(p, pageWidth, spineWidth), 0);
}

/** Clamp a frame's position into its scope's bounds. Page frames clamp into
 *  their panel; spread frames clamp into the full spread width. */
export function clampFrameToScope(
  frame: Pick<EditorFrame, 'x' | 'y' | 'width' | 'height'>,
  scopeWidth: number,
  pageHeight: number,
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(scopeWidth - frame.width, frame.x)),
    y: Math.max(0, Math.min(pageHeight - frame.height, frame.y)),
  };
}

/** Intersection of every frame's allowed move range: the delta range that
 *  keeps ALL frames inside their own scopes (page panel, or the full spread
 *  width for spread frames). Keyboard arrow-holds clamp their cumulative
 *  delta to this range so the selection keeps its shape at borders, frames
 *  never cross the gutter under the keyboard, and a hold pinned against an
 *  edge cannot wind up delta the frames cannot use. */
export function intersectionMoveRange(
  frames: { x: number; y: number; width: number; height: number; scopeWidth: number }[],
  pageHeight: number,
): { minDx: number; maxDx: number; minDy: number; maxDy: number } {
  let minDx = -Infinity;
  let maxDx = Infinity;
  let minDy = -Infinity;
  let maxDy = Infinity;
  for (const f of frames) {
    minDx = Math.max(minDx, -f.x);
    maxDx = Math.min(maxDx, f.scopeWidth - f.width - f.x);
    minDy = Math.max(minDy, -f.y);
    maxDy = Math.min(maxDy, pageHeight - f.height - f.y);
  }
  return { minDx, maxDx, minDy, maxDy };
}

/** Viewport-aware toolbar placement — ONE shared rule for page frames and
 *  spread frames. The hover toolbar is right-anchored INSIDE the frame
 *  (right-1 = 4px from the frame's right edge), so it extends leftward and
 *  is fully visible whenever that edge is on-screen; it only clips when the
 *  edge is past the viewport's right edge. Flip to the frame's left edge
 *  only then. (An earlier rule flipped a full toolbar-width early, which
 *  put full-width frames' toolbars at top-left at fit zoom — where the
 *  centered spread sits only ~40px from the viewport edge — while their
 *  toolbars were still fully visible at top-right.) */
export function toolbarFlipsLeft(frameRightViewportPx: number, viewportWidthPx: number): boolean {
  return viewportWidthPx > 0 && frameRightViewportPx > viewportWidthPx + 4;
}

/** Photo counts for a spread's info bar — page frames AND spread frames.
 *  A spread whose only photo lives in a spread frame (e.g. a full-spread
 *  panorama) must not read "0 photos". */
export function countSpreadPhotos(spread: EditorSpread): {
  imageFrames: number;
  placedPhotos: number;
} {
  let imageFrames = 0;
  let placedPhotos = 0;
  const all = [...spread.pages.flatMap((p) => p.frames), ...(spread.frames ?? [])];
  for (const f of all) {
    if (f.content.type !== 'image') continue;
    imageFrames++;
    if ((f.content as { photoId?: string }).photoId) placedPhotos++;
  }
  return { imageFrames, placedPhotos };
}

/** Convert template spread-frame slots (normalized to the FULL spread width
 *  and the page height) to absolute spread-coordinate frame geometry — the
 *  same conversion core's fillSpread applies (margin 0, effective = full
 *  spread). Used when applying a spread-frame layout template in the editor. */
export function spreadSlotsToFrames(
  slots: { x: number; y: number; width: number; height: number }[],
  spreadWidth: number,
  pageHeight: number,
): { x: number; y: number; width: number; height: number }[] {
  return slots.map((s) => ({
    x: s.x * spreadWidth,
    y: s.y * pageHeight,
    width: s.width * spreadWidth,
    height: s.height * pageHeight,
  }));
}
