/**
 * Shared image-placement geometry — the single source of truth for how a
 * photo renders inside its frame. Used by the PDF export (print), the
 * studio editor (WYSIWYG canvas), and the MCP Apps spread card, so all
 * three render pixel-identical crops by construction.
 *
 * The math replicates what the browser renders with
 *   object-fit: cover|contain + object-position + transform: translate() scale()
 * (transform-origin: center), expressed as an explicit rect so callers can
 * clip/overflow freely. Frame content fields are read loosely (the document
 * JSON carries editor extensions like anchorX/offsetX/contentScale that the
 * shared types do not declare).
 */

export interface GeoSize {
  width: number;
  height: number;
}

export interface ImageGeometryRect {
  left: number; // pt from frame left
  top: number; // pt from frame top
  width: number; // pt
  height: number; // pt
}

/** Content rotation of an image frame's photo (0/90/180/270), normalized. */
export function getContentRotation(content: { rotation?: number }): number {
  const r = content.rotation ?? 0;
  return ((r % 360) + 360) % 360;
}

/**
 * The effective object-position anchor (fractions: 0 = left/top, 0.5 = center,
 * 1 = right/bottom).
 *
 * Legacy smart default (preserved for untouched frames so existing documents
 * render exactly as before): a portrait photo in a landscape frame favors the
 * upper third (faces are usually there). Once the user edits the photo, the
 * anchor is persisted explicitly via anchorX/anchorY and the smart default no
 * longer applies.
 */
export function effectiveAnchor(
  c: {
    anchorX?: number;
    anchorY?: number;
    offsetX?: number;
    offsetY?: number;
    contentScale?: number;
  },
  photo: GeoSize,
  fw: number,
  fh: number,
): { x: number; y: number } {
  let x = c.anchorX ?? 0.5;
  let y = c.anchorY ?? 0.5;
  if (c.anchorX === undefined && c.anchorY === undefined) {
    const tx = c.offsetX ?? 0;
    const ty = c.offsetY ?? 0;
    const k = c.contentScale ?? 1;
    if (!tx && !ty && k === 1) {
      const photoPortrait = photo.height > photo.width;
      const framePortrait = fh > fw;
      if (photoPortrait && !framePortrait) y = 0.3;
    }
  }
  return { x, y };
}

/**
 * Explicit rendered rect of a photo inside its frame, in points (frame-local
 * coords). Returns null for 'stretch' fit or invalid dimensions (callers fall
 * back to plain object-fit rendering).
 */
export function getImageGeometry(
  frame: { width: number; height: number; content: unknown },
  photo: GeoSize,
): ImageGeometryRect | null {
  const c = frame.content as {
    type?: string;
    fit?: string;
    rotation?: number;
    contentScale?: number;
    offsetX?: number;
    offsetY?: number;
    anchorX?: number;
    anchorY?: number;
  };
  if (!c || c.type !== 'image') return null;
  const fw = frame.width;
  const fh = frame.height;
  // Content rotation (photo rotates inside the frame, frame stays
  // axis-aligned): 90/270 swap the effective photo dimensions for the
  // fill/crop math.
  const rot = getContentRotation(c);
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
  const anchor = effectiveAnchor(c, photo, fw, fh);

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

export interface RotatedImgRect {
  left: number;
  top: number;
  width: number;
  height: number;
  transform?: string;
}

/**
 * Rect + CSS transform for an <img> element so that AFTER rotating it by
 * `rot` degrees about its center, its bounding box equals the geometry rect
 * (all values in points; scale by your pt→px factor). For 90/270 the
 * unrotated element dims are swapped accordingly. Mirroring flips the
 * displayed content about the img center in DISPLAY space (applied after
 * rotation, matching the PDF export's post-rotate flop/flip).
 */
export function rotatedImgRect(
  geo: ImageGeometryRect,
  rot: number,
  mirrorX = false,
  mirrorY = false,
): RotatedImgRect {
  const cx = geo.left + geo.width / 2;
  const cy = geo.top + geo.height / 2;
  const swap = rot === 90 || rot === 270;
  const w = swap ? geo.height : geo.width;
  const h = swap ? geo.width : geo.height;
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
    transform,
  };
}
