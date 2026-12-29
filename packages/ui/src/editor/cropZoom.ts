/**
 * Crop-mode zoom math — pure module (no React, no runtime imports) so
 * scripts/selfcheck-crop-zoom.mjs can import it directly with Node's type
 * stripping — the ui package has no test runner.
 */

/** Crop zoom bounds: contentScale 1 = the default cover (fill) fit — the
 *  natural floor; 4x is the ceiling. */
export const CROP_SCALE_MIN = 1;
export const CROP_SCALE_MAX = 4;

/** Clamp a crop scale to [CROP_SCALE_MIN, CROP_SCALE_MAX]. Deliberately NO
 *  magnetic snap toward 1: an earlier build snapped |k-1| < 0.06 to exactly
 *  1, which made fine zooming around the fill position impossible — the
 *  zoom jumped to fill or leapt past it. Scale 1 is reached only through
 *  the clamp floor. */
export function clampCropScale(scale: number): number {
  return Math.min(CROP_SCALE_MAX, Math.max(CROP_SCALE_MIN, scale));
}

/** Per-event wheel delta clamp in pixels: one mouse-wheel detent (~100px)
 *  must not leap the zoom, while trackpad gestures arrive as many small
 *  deltas that stay well under the clamp. */
const MAX_EVENT_PX = 60;

/** Exponential sensitivity: factor = exp(-px * CROP_ZOOM_SENSITIVITY).
 *  Exported as a named constant so the zoom feel stays a one-line dial.
 *  0.003 (raised from 0.002 after feel-testing read as too slow): a clamped
 *  60px detent zooms ~1.20x per event — brisk for mouse users — while a 5px
 *  trackpad delta zooms ~1.015x, so gestures still track the finger
 *  continuously instead of jumping in fixed steps. */
export const CROP_ZOOM_SENSITIVITY = 0.003;

/** Gesture-proportional crop zoom factor for one wheel event. The delta is
 *  normalized to pixels (deltaMode: 0 = px, 1 = lines, 2 = pages — same
 *  units as the canvas wheel handler), clamped per event, then mapped
 *  exponentially so the zoom magnitude tracks the gesture magnitude.
 *  deltaY < 0 (scroll up / pinch out) zooms in (factor > 1). Trackpad
 *  pinch arrives as ctrlKey+wheel with small pixel deltas and needs no
 *  special case — the exponential mapping handles it. */
export function cropZoomFactor(deltaY: number, deltaMode: number): number {
  const unit = deltaMode === 1 ? 32 : deltaMode === 2 ? 400 : 1;
  const px = Math.max(-MAX_EVENT_PX, Math.min(MAX_EVENT_PX, deltaY * unit));
  return Math.exp(-px * CROP_ZOOM_SENSITIVITY);
}

/** Fill-button visibility: the crop counts as adjusted when the content is
 *  zoomed or panned away from the default cover fit (scale 1, no offset).
 *  Anchor overrides alone do not count — a baked anchor reproduces the
 *  smart default, so the rendering is still the fill position. */
export function isCropAdjusted(content: {
  contentScale?: number;
  offsetX?: number;
  offsetY?: number;
}): boolean {
  return (
    (content.contentScale ?? CROP_SCALE_MIN) !== CROP_SCALE_MIN ||
    (content.offsetX ?? 0) !== 0 ||
    (content.offsetY ?? 0) !== 0
  );
}
