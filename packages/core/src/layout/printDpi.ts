/**
 * Effective print resolution of a photo placement, in dpi.
 *
 * Mirrors the geometry math in export/pdf.ts and the editor's
 * imageGeometry.ts: how many source pixels end up covering the visible
 * part of the frame, divided by the frame's physical print size.
 * Returns null when the frame/photo combination cannot be computed.
 */

export interface DpiFrameLike {
  width: number;
  height: number;
  content: {
    type: string;
    fit?: string;
    offsetX?: number;
    offsetY?: number;
    contentScale?: number;
    anchorX?: number;
    anchorY?: number;
  };
}

export interface DpiPhotoLike {
  width: number;
  height: number;
}

export function effectivePrintDpi(frame: DpiFrameLike, photo: DpiPhotoLike): number | null {
  if (frame.content.type !== 'image') return null;
  const fw = frame.width,
    fh = frame.height;
  const iw = photo.width,
    ih = photo.height;
  if (!iw || !ih || fw <= 0 || fh <= 0) return null;

  const c = frame.content;
  const fit = c.fit ?? 'fill';

  if (fit === 'stretch') {
    // Whole image stretched into the frame
    return Math.min(iw / (fw / 72), ih / (fh / 72));
  }

  const s0 = fit === 'fill' ? Math.max(fw / iw, fh / ih) : Math.min(fw / iw, fh / ih);
  const cw = iw * s0,
    ch = ih * s0;
  const k = c.contentScale ?? 1;
  const tx = c.offsetX ?? 0,
    ty = c.offsetY ?? 0;

  let ax = c.anchorX ?? 0.5;
  let ay = c.anchorY ?? 0.5;
  if (c.anchorX === undefined && c.anchorY === undefined && !tx && !ty && k === 1) {
    if (ih > iw && fh <= fw) ay = 0.3; // smart default: portrait photo in landscape frame
  }
  const x0 = (fw - cw) * ax;
  const y0 = (fh - ch) * ay;
  const left = fw / 2 + (x0 - fw / 2) * k + tx;
  const top = fh / 2 + (y0 - fh / 2) * k + ty;
  const width = cw * k;
  const height = ch * k;

  // Visible region = intersection of frame rect and geometry rect
  const visL = Math.max(0, left);
  const visT = Math.max(0, top);
  const visR = Math.min(fw, left + width);
  const visB = Math.min(fh, top + height);
  if (visR <= visL || visB <= visT) return null;

  const sw = ((visR - visL) / width) * iw;
  const visWpt = visR - visL;
  return sw / (visWpt / 72);
}
