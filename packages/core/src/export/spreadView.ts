import * as path from 'path';
import sharp from 'sharp';
import type { PhotobookDocument, Photo, Spread } from '@photobook/types';
import {
  getImageGeometry,
  getContentRotation,
  type ImageGeometryRect,
} from '../layout/imageGeometry.js';
import { resolveTextStyle } from '../text/index.js';

// ============================================================================
// Spread view payload — renderer-agnostic data for showing one spread outside
// the editor (MCP Apps, chat previews). Image placement uses the SAME shared
// geometry math as the PDF export and the studio editor
// (core/layout/imageGeometry), so cards render pixel-identical crops to
// editor and print. Text frames carry the resolved text styles (theme
// master: style refs merged with inline overrides) the editor and PDF
// export read (fontSize/fontFamily/weight/color/align).
// ============================================================================

export interface SpreadViewFrame {
  type: 'image' | 'text';
  /** Position/size in % of page width/height */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Frame rotation in degrees (clockwise) */
  rotation: number;
  /** Z-order (higher = on top) */
  zIndex?: number;
  /** Image frames only */
  src?: string;
  /** Explicit photo rect in pt, frame-local — null when the fit needs the
   *  classic object-fit fallback (stretch / invalid dims) */
  geo?: ImageGeometryRect | null;
  /** Photo content rotation inside the frame (0/90/180/270) */
  contentRotation?: number;
  mirrorX?: boolean;
  mirrorY?: boolean;
  /** Fallback object-fit when geo is null */
  fit?: string;
  /** Text frames only — resolved text styles (theme master: paragraph/
   *  character style refs merged with inline overrides, as read by the
   *  editor & PDF export) */
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: string | number;
  fontStyle?: string;
  color?: string;
  textAlign?: string;
  /** Letter spacing in em */
  letterSpacing?: number;
  textTransform?: 'none' | 'uppercase';
  verticalAlign?: string;
}

export interface SpreadViewPage {
  number: number;
  frames: SpreadViewFrame[];
  /**
   * Panel width in points when panels of a spread differ (cover spine is
   * narrow). Embedders size panels proportionally to this; frame percentages
   * are normalized against it by the builder. Absent = data.pageWidth.
   */
  widthPt?: number;
}

export interface SpreadViewData {
  /** Page dimensions in points (both pages of a spread share them) */
  pageWidth: number;
  pageHeight: number;
  /**
   * Row height in points when it differs from pageHeight (cover panels extend
   * through the board overhang). Absent = pageHeight.
   */
  rowHeightPt?: number;
  pages: SpreadViewPage[];
  /**
   * Spread-level frames (Spread.frames) — one frame spanning both pages
   * across the gutter, rendered as a single continuous image ABOVE the page
   * frames (same order as the PDF export). Unlike page frames, x/w are
   * normalized against the FULL ROW width (sum of panel widths), y/h against
   * the row height — the card renders them in an overlay spanning the whole
   * row, so the image is continuous across the gutter gap. Absent when the
   * spread has no spread-level frames.
   */
  spreadFrames?: SpreadViewFrame[];
}

function findPhoto(doc: PhotobookDocument, photoId: string): Photo | null {
  for (const collection of doc.collections) {
    const photo = collection.photos.find((p) => p.id === photoId);
    if (photo) return photo;
  }
  return null;
}

/**
 * Build the view payload for one spread. Images are resolved through the
 * caller-supplied callback (data URI, file URL, …) so the same payload
 * serves sandboxed iframes and local HTML alike. Frames whose photo is
 * missing or unresolvable are skipped.
 */
export async function buildSpreadViewData(
  doc: PhotobookDocument,
  spread: Spread,
  resolveImage: (photo: Photo) => Promise<string | null>,
): Promise<SpreadViewData> {
  const { width, height } = doc.page;

  /** Map one frame to its view payload. `baseX`/`baseW` normalize x/w
   *  (page frames: against the page width; spread frames: against the full
   *  row width) — y/h always normalize against the page height. */
  const toViewFrame = async (
    frame: Spread['pages'][number]['frames'][number],
    baseX: number,
    baseW: number,
  ): Promise<SpreadViewFrame | null> => {
    const base = {
      x: (frame.x / baseX) * 100,
      y: (frame.y / height) * 100,
      w: (frame.width / baseW) * 100,
      h: (frame.height / height) * 100,
      rotation: frame.rotation ?? 0,
      zIndex: frame.zIndex,
    };
    if (frame.content.type === 'image') {
      const content = frame.content as {
        photoId: string;
        fit?: string;
        rotation?: number;
        mirrorX?: boolean;
        mirrorY?: boolean;
      };
      const photo = findPhoto(doc, content.photoId);
      if (!photo) return null;
      const src = await resolveImage(photo);
      if (!src) return null;
      return {
        ...base,
        type: 'image',
        src,
        geo: getImageGeometry(frame, photo),
        contentRotation: getContentRotation(content),
        mirrorX: !!content.mirrorX,
        mirrorY: !!content.mirrorY,
        fit: content.fit ?? 'fill',
      };
    }
    if (frame.content.type === 'text') {
      const content = frame.content as { text: string };
      // Theme master: resolve style refs with inline props as overrides, so
      // style-only frames carry their theme appearance in the payload.
      const r = resolveTextStyle(doc, frame.content);
      return {
        ...base,
        type: 'text',
        text: content.text,
        fontSize: r.fontSize ?? 14,
        fontFamily: r.fontFamily,
        fontWeight: r.fontWeight,
        fontStyle: r.fontStyle,
        color: r.color,
        textAlign: r.textAlign,
        letterSpacing: r.letterSpacing,
        textTransform: r.textTransform,
        verticalAlign: (frame.content as { verticalAlign?: string }).verticalAlign,
      };
    }
    return null;
  };

  const pages = await Promise.all(
    spread.pages.map(async (page) => {
      const frames = await Promise.all(page.frames.map((f) => toViewFrame(f, width, width)));
      return {
        number: page.number,
        frames: frames.filter((f): f is SpreadViewFrame => f !== null),
      };
    }),
  );

  // Spread-level frames: normalized against the full row width so the card's
  // row-spanning overlay renders them continuous across the gutter.
  const rowWidth = spread.pages.length * width;
  const spreadFrames = (
    await Promise.all((spread.frames ?? []).map((f) => toViewFrame(f, rowWidth, rowWidth)))
  ).filter((f): f is SpreadViewFrame => f !== null);

  return {
    pageWidth: width,
    pageHeight: height,
    pages,
    ...(spreadFrames.length > 0 ? { spreadFrames } : {}),
  };
}

/**
 * Downscale a project photo to an inline JPEG data URI (EXIF-rotated, like
 * the preview generation). Returns null when the file is unreadable.
 */
export async function photoToDataUri(
  projectRoot: string,
  photo: Photo,
  maxDim = 1400,
): Promise<string | null> {
  try {
    const buf = await sharp(path.join(projectRoot, photo.path))
      .rotate()
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}
