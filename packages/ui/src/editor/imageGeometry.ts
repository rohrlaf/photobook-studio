import type { EditorFrame, EditorPhoto } from './useEditorState';
import type { CSSProperties } from 'react';
import {
  effectiveAnchor as coreEffectiveAnchor,
  getContentRotation as coreGetContentRotation,
  getImageGeometry as coreGetImageGeometry,
  rotatedImgRect,
  type ImageGeometryRect,
} from '@photobook/core/geometry';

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
  // rotation is an editor extension field not declared on the content type
  return coreGetContentRotation(frame.content as { rotation?: number });
}

export type ImageGeometry = ImageGeometryRect;

/**
 * CSS style for the <img> element so that AFTER rotating it by `rot` degrees
 * about its center, its bounding box equals the geometry rect (scaled by u).
 * For 90/270 the unrotated element dims are swapped accordingly.
 * Mirroring flips the displayed content about the img center in DISPLAY
 * space (applied after rotation, matching the PDF export's post-rotate
 * flop/flip). Math lives in core (shared with PDF export and MCP Apps).
 */
export function rotatedImgStyle(
  geo: ImageGeometry,
  u: number,
  rot: number,
  mirrorX = false,
  mirrorY = false,
): CSSProperties {
  const r = rotatedImgRect(geo, rot, mirrorX, mirrorY);
  return {
    left: r.left * u,
    top: r.top * u,
    width: r.width * u,
    height: r.height * u,
    maxWidth: 'none',
    transform: r.transform,
    transformOrigin: 'center center',
  };
}

/**
 * The effective object-position anchor (fractions: 0 = left/top, 0.5 = center,
 * 1 = right/bottom). Legacy smart default for untouched frames: a portrait
 * photo in a landscape frame favors the upper third. Math lives in core.
 */
export function getEffectiveAnchor(
  frame: EditorFrame,
  photo: EditorPhoto,
): { x: number; y: number } {
  if (frame.content.type !== 'image') return { x: 0.5, y: 0.5 };
  return coreEffectiveAnchor(frame.content, photo, frame.width, frame.height);
}

/**
 * Compute the explicit rendered rect of the photo inside the frame.
 * Returns null for 'stretch' fit or invalid dimensions (caller falls back to
 * the classic object-fit rendering). Math lives in core (shared with PDF
 * export and MCP Apps) so editor, print, and chat cards render identically.
 */
export function getImageGeometry(frame: EditorFrame, photo: EditorPhoto): ImageGeometry | null {
  if (frame.content.type !== 'image') return null;
  return coreGetImageGeometry(frame, photo);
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
