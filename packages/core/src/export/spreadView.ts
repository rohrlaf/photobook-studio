import * as path from 'path';
import sharp from 'sharp';
import type { PhotobookDocument, Photo, Spread } from '@photobook/types';

// ============================================================================
// Spread view payload — renderer-agnostic data for showing one spread outside
// the editor (MCP Apps, chat previews). Mirrors the semantics of the
// interactive HTML preview (generatePrintHTML): frame geometry in % of page,
// fit mapping, paragraph-style text resolution.
// ============================================================================

export interface SpreadViewFrame {
  type: 'image' | 'text';
  /** Position/size in % of page width/height */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise rotation in degrees */
  rotation: number;
  /** Image frames only */
  src?: string;
  fit?: string;
  objectPosition?: string;
  /** Text frames only */
  text?: string;
  fontSize?: number;
  fontFamily?: string;
}

export interface SpreadViewPage {
  number: number;
  frames: SpreadViewFrame[];
}

export interface SpreadViewData {
  /** Page dimensions in points (both pages of a spread share them) */
  pageWidth: number;
  pageHeight: number;
  pages: SpreadViewPage[];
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
 * missing or unresolvable are skipped, like the HTML preview does.
 */
export async function buildSpreadViewData(
  doc: PhotobookDocument,
  spread: Spread,
  resolveImage: (photo: Photo) => Promise<string | null>,
): Promise<SpreadViewData> {
  const { width, height } = doc.page;
  const pages = await Promise.all(
    spread.pages.map(async (page) => {
      const frames = await Promise.all(
        page.frames.map(async (frame): Promise<SpreadViewFrame | null> => {
          const base = {
            x: (frame.x / width) * 100,
            y: (frame.y / height) * 100,
            w: (frame.width / width) * 100,
            h: (frame.height / height) * 100,
            rotation: frame.rotation ?? 0,
          };
          if (frame.content.type === 'image') {
            const photo = findPhoto(doc, frame.content.photoId);
            if (!photo) return null;
            const src = await resolveImage(photo);
            if (!src) return null;
            const focal = frame.content.focalPoint;
            return {
              ...base,
              type: 'image',
              src,
              fit: frame.content.fit === 'fill' ? 'cover' : 'contain',
              ...(focal ? { objectPosition: `${focal.x * 100}% ${focal.y * 100}%` } : {}),
            };
          }
          if (frame.content.type === 'text') {
            const content = frame.content;
            const style = doc.resources.paragraphStyles.find(
              (s) => s.id === content.paragraphStyleId,
            );
            return {
              ...base,
              type: 'text',
              text: content.text,
              fontSize: style?.fontSize ?? 12,
              fontFamily: style?.fontFamily ?? 'Inter',
            };
          }
          return null;
        }),
      );
      return {
        number: page.number,
        frames: frames.filter((f): f is SpreadViewFrame => f !== null),
      };
    }),
  );
  return { pageWidth: width, pageHeight: height, pages };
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
