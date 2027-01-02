import { v4 as uuid } from 'uuid';
import type { DocumentResources, Frame, ParagraphStyle, CharacterStyle } from '@photobook/types';

// ============================================================================
// Theme master — text style resolution + caption geometry
//
// The document's style collection (resources.paragraphStyles /
// resources.characterStyles) is the single source of truth for text
// appearance. A text frame references a style by id (paragraphStyleId /
// characterStyleId); inline per-frame font props remain as overrides.
// Generators therefore only set paragraphStyleId and the theme applies
// automatically in every render path (editor, PDF, HTML, spread view).
//
// Pure TS + type-only imports so this module is browser-safe (the editor
// imports it via the '@photobook/core/text' subpath).
// ============================================================================

/** Effective render props for a text frame, keyed like the inline content
 *  props the renderers read (fontFamily/fontSize/.../textAlign), so callers
 *  can merge the result over the raw content: `{ ...content, ...resolved }`.
 *  Undefined means "no source provides it" — renderers keep their defaults. */
export interface ResolvedTextStyle {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontStyle?: string;
  color?: string;
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  /** Line-height multiplier (renderers default to 1.3 when absent) */
  lineHeight?: number;
  /** Letter spacing in em */
  letterSpacing?: number;
  textTransform?: 'none' | 'uppercase';
}

/**
 * Resolve the effective text render props for a frame's content.
 * Merge order (later wins): paragraph style ← character style ← inline
 * content props. A missing style id falls back gracefully (that level simply
 * contributes nothing). Pure function. `content` is loosely typed on purpose:
 * inline font props (fontFamily/fontSize/...) are not part of the TextContent
 * type but are what existing documents carry.
 */
export function resolveTextStyle(
  doc: { resources?: Partial<DocumentResources> } | null | undefined,
  content: any,
): ResolvedTextStyle {
  const resources = doc?.resources;
  const c: Record<string, any> = content ?? {};
  const pStyle: ParagraphStyle | undefined = resources?.paragraphStyles?.find(
    (s) => s.id === c.paragraphStyleId,
  );
  const cStyle: CharacterStyle | undefined = resources?.characterStyles?.find(
    (s) => s.id === c.characterStyleId,
  );
  return {
    fontFamily: c.fontFamily ?? cStyle?.fontFamily ?? pStyle?.fontFamily,
    fontSize: c.fontSize ?? cStyle?.fontSize ?? pStyle?.fontSize,
    fontWeight: c.fontWeight ?? cStyle?.fontWeight ?? pStyle?.fontWeight,
    fontStyle: c.fontStyle ?? cStyle?.fontStyle,
    color: c.color ?? cStyle?.color ?? pStyle?.color,
    // Renderers read the inline prop `textAlign`; the typed TextContent
    // field is `align` — accept both, inline first.
    textAlign: c.textAlign ?? c.align ?? pStyle?.align,
    lineHeight: c.lineHeight ?? pStyle?.lineHeight,
    letterSpacing: c.letterSpacing ?? pStyle?.letterSpacing,
    textTransform: c.textTransform ?? pStyle?.textTransform,
  };
}

// ============================================================================
// Caption geometry — approved theme constants, tunable in one place
// ============================================================================

export const CAPTION_GEOMETRY = {
  /** Gap from photo bottom edge to caption title top, in points.
   *  18pt keeps the caption visually attached to the photo; the previous
   *  24pt read as detached from the image it describes. */
  gapAbove: 18,
  /** Gap from caption title bottom to subtitle top, in points */
  gapTitleSubtitle: 3,
} as const;

/** Frame-height estimates for the caption styles (fontSize × 1.3 line-height,
 *  rounded up). Simple constants — the frames are sized to fit one line. */
const CAPTION_TITLE_HEIGHT_PT = 24; // 18pt × 1.3 ≈ 23.4
const CAPTION_SUBTITLE_HEIGHT_PT = 12; // 8pt × 1.3 ≈ 10.4

export interface CaptionText {
  title?: string;
  subtitle?: string;
}

export interface CaptionOptions {
  /**
   * Caption alignment relative to the photo frame — an artistic decision per
   * spread, so both variants are supported:
   * - 'left' (default): caption block left edge = photo left edge, text left-aligned.
   * - 'right': caption block right edge = photo right edge, text right-aligned.
   * The caption width equals the photo width in both variants, so only the
   * text alignment (and the x formula) differs.
   */
  align?: 'left' | 'right';
}

/**
 * Create the caption text frames for a photo frame per the approved theme:
 * title (paragraphStyleId 'style-caption-title') directly below the photo,
 * subtitle ('style-caption-subtitle') below the title. Both frames span the
 * photo's width. Frames with empty/missing text are skipped.
 * Pure function (ids are fresh uuids).
 */
export function createCaptionFrames(
  photoFrame: { x: number; y: number; width: number; height: number; zIndex?: number },
  text: CaptionText,
  options?: CaptionOptions,
): Frame[] {
  const frames: Frame[] = [];
  const baseZ = photoFrame.zIndex ?? 0;
  const align = options?.align ?? 'left';
  const captionWidth = photoFrame.width;
  // 'right' pins the caption block's right edge to the photo's right edge.
  const x = align === 'right' ? photoFrame.x + photoFrame.width - captionWidth : photoFrame.x;
  // Inline align overrides the paragraph style's align in the resolver, so
  // the right variant renders right-aligned without a separate style.
  const contentAlign = align === 'right' ? { align: 'right' as const } : {};
  // Cursor starts where the title goes; each placed frame advances it, so a
  // subtitle-only caption sits directly below the photo.
  let y = photoFrame.y + photoFrame.height + CAPTION_GEOMETRY.gapAbove;
  if (text.title) {
    frames.push({
      id: uuid(),
      type: 'text',
      x,
      y,
      width: captionWidth,
      height: CAPTION_TITLE_HEIGHT_PT,
      rotation: 0,
      zIndex: baseZ + frames.length + 1,
      content: {
        type: 'text',
        text: text.title,
        paragraphStyleId: 'style-caption-title',
        ...contentAlign,
      },
    });
    y += CAPTION_TITLE_HEIGHT_PT + CAPTION_GEOMETRY.gapTitleSubtitle;
  }
  if (text.subtitle) {
    frames.push({
      id: uuid(),
      type: 'text',
      x,
      y,
      width: captionWidth,
      height: CAPTION_SUBTITLE_HEIGHT_PT,
      rotation: 0,
      zIndex: baseZ + frames.length + 1,
      content: {
        type: 'text',
        text: text.subtitle,
        paragraphStyleId: 'style-caption-subtitle',
        ...contentAlign,
      },
    });
  }
  return frames;
}
