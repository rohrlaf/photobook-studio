import type { EditorFrame, EditorPhoto } from './useEditorState';
import type { CSSProperties } from 'react';

/**
 * Cover board overhang in points — cover panels extend this far above and
 * below the interior pages (Saal cover is 28.8cm tall vs 27.6cm trim +
 * 3mm bleed). Must match COVER_OVERHANG_PT in core (document/cover.ts).
 */
export const COVER_OVERHANG_PT = 8.5; // 3mm

/**
 * Spine fold strip width in points, per binding — the folded strips at each
 * side of the spine panel, INSIDE the calculated spine width. The flat,
 * readable spine area is what remains between them. Editor guide lines only
 * (nothing prints); Saal Digital templates mark the same fold lines.
 *   layflat (hard cover): ~8mm hinge per side   perfect (soft cover): ~3mm
 * Spiral/saddle bindings have no spine folds (no entry). 1mm = 2.83465pt.
 */
export const SPINE_FOLD_PT: Record<string, number> = {
  layflat: 22.68, // 8mm
  perfect: 8.5, // 3mm
};

/** Content rotation of an image frame's photo (0/90/180/270), normalized. */
export function getContentRotation(frame: EditorFrame): number {
  if (frame.content.type !== 'image') return 0;
  const r = (frame.content as any).rotation ?? 0;
  return ((r % 360) + 360) % 360;
}

/**
 * CSS style for the <img> element so that AFTER rotating it by `rot` degrees
 * about its center, its bounding box equals the geometry rect (scaled by u).
 * For 90/270 the unrotated element dims are swapped accordingly.
 * Mirroring flips the displayed content about the img center in DISPLAY
 * space (applied after rotation, matching the PDF export's post-rotate
 * flop/flip).
 */
export function rotatedImgStyle(
  geo: ImageGeometry,
  u: number,
  rot: number,
  mirrorX = false,
  mirrorY = false,
): CSSProperties {
  const cx = (geo.left + geo.width / 2) * u;
  const cy = (geo.top + geo.height / 2) * u;
  const swap = rot === 90 || rot === 270;
  const w = (swap ? geo.height : geo.width) * u;
  const h = (swap ? geo.width : geo.height) * u;
  const transform =
    mirrorX || mirrorY
      ? `scale(${mirrorX ? -1 : 1}, ${mirrorY ? -1 : 1})${rot ? ` rotate(${rot}deg)` : ''}`
      : rot
        ? `rotate(${rot}deg)`
        : undefined;
  return {
    left: cx - w / 2,
    top: cy - h / 2,
    width: w,
    height: h,
    maxWidth: 'none',
    transform,
    transformOrigin: 'center center',
  };
}

/**
 * Explicit geometry of a photo inside its frame, in points (frame-local coords).
 *
 * This replicates exactly what the browser renders with:
 *   object-fit: cover|contain + object-position + transform: translate() scale()
 * (transform-origin: center). Rendering the photo with these explicit values
 * instead of object-fit produces a pixel-identical result, which lets us show
 * the photo overflowing its frame (WYSIWYG) without any visual jump.
 */
export interface ImageGeometry {
  left: number; // pt from frame left
  top: number; // pt from frame top
  width: number; // pt
  height: number; // pt
}

/**
 * The effective object-position anchor (fractions: 0 = left/top, 0.5 = center,
 * 1 = right/bottom).
 *
 * Legacy smart default (preserved for untouched frames so existing documents
 * render exactly as before): a portrait photo in a landscape frame favors the
 * upper third (faces are usually there). Once the user edits the photo, the
 * anchor is persisted explicitly via anchorX/anchorY and the smart default no
 * longer applies — this avoids jumps while dragging.
 */
export function getEffectiveAnchor(
  frame: EditorFrame,
  photo: EditorPhoto,
): { x: number; y: number } {
  if (frame.content.type !== 'image') return { x: 0.5, y: 0.5 };
  const c = frame.content;
  let x = c.anchorX ?? 0.5;
  let y = c.anchorY ?? 0.5;
  if (c.anchorX === undefined && c.anchorY === undefined) {
    const tx = c.offsetX ?? 0;
    const ty = c.offsetY ?? 0;
    const k = c.contentScale ?? 1;
    if (!tx && !ty && k === 1) {
      const photoPortrait = photo.height > photo.width;
      const framePortrait = frame.height > frame.width;
      if (photoPortrait && !framePortrait) y = 0.3;
    }
  }
  return { x, y };
}

/**
 * Compute the explicit rendered rect of the photo inside the frame.
 * Returns null for 'stretch' fit or invalid dimensions (caller falls back to
 * the classic object-fit rendering).
 */
export function getImageGeometry(frame: EditorFrame, photo: EditorPhoto): ImageGeometry | null {
  if (frame.content.type !== 'image') return null;
  const c = frame.content;
  const fw = frame.width;
  const fh = frame.height;
  // Content rotation (photo rotates inside the frame, frame stays axis-aligned):
  // 90/270 swap the effective photo dimensions for the fill/crop math.
  const rot = getContentRotation(frame);
  const swap = rot === 90 || rot === 270;
  const iw = swap ? photo.height : photo.width;
  const ih = swap ? photo.width : photo.height;
  if (!iw || !ih || fw <= 0 || fh <= 0) return null;

  const fit = c.fit ?? 'fill';
  if (fit === 'stretch') return null;

  // object-fit scale factor
  const s0 = fit === 'fill' ? Math.max(fw / iw, fh / ih) : Math.min(fw / iw, fh / ih);
  const cw = iw * s0; // content size before user zoom, in pt
  const ch = ih * s0;

  const k = c.contentScale ?? 1;
  const tx = c.offsetX ?? 0;
  const ty = c.offsetY ?? 0;
  const anchor = getEffectiveAnchor(frame, photo);

  // object-position offset within the frame box
  const x0 = (fw - cw) * anchor.x;
  const y0 = (fh - ch) * anchor.y;

  // CSS transform: translate(tx, ty) scale(k) with transform-origin at the
  // center of the (frame-sized) img element: p → center + k·(p − center) + t
  return {
    left: fw / 2 + (x0 - fw / 2) * k + tx,
    top: fh / 2 + (y0 - fh / 2) * k + ty,
    width: cw * k,
    height: ch * k,
  };
}

/**
 * Effective print resolution of this placement in dpi — how many source
 * pixels cover the visible part of the frame divided by its physical size.
 * Mirrors core's printDpi.ts / export math. Null when not computable.
 */
export function effectivePrintDpi(frame: EditorFrame, photo: EditorPhoto): number | null {
  if (frame.content.type !== 'image') return null;
  const fw = frame.width,
    fh = frame.height;
  const iw = photo.width,
    ih = photo.height;
  if (!iw || !ih || fw <= 0 || fh <= 0) return null;
  const c = frame.content as any;
  const fit = c.fit ?? 'fill';
  if (fit === 'stretch') return Math.min(iw / (fw / 72), ih / (fh / 72));
  const geo = getImageGeometry(frame, photo);
  if (!geo) return null;
  const visL = Math.max(0, geo.left);
  const visT = Math.max(0, geo.top);
  const visR = Math.min(fw, geo.left + geo.width);
  const visB = Math.min(fh, geo.top + geo.height);
  if (visR <= visL || visB <= visT) return null;
  const sw = ((visR - visL) / geo.width) * iw;
  return sw / ((visR - visL) / 72);
}
