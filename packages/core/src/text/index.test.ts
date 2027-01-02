import { describe, it, expect } from 'vitest';
import type { DocumentResources } from '@photobook/types';
import { resolveTextStyle, createCaptionFrames, CAPTION_GEOMETRY } from './index.js';
import { createDocument } from '../document/index.js';

// Requirement: the document's style collection is the single source of truth
// for text appearance; inline per-frame props remain as overrides.

const resources: DocumentResources = {
  fonts: [],
  colors: [],
  paragraphStyles: [
    {
      id: 'style-caption-title',
      name: 'Caption Title',
      fontFamily: 'Lora, Georgia, serif',
      fontSize: 18,
      lineHeight: 1.3,
      align: 'left',
      spaceBefore: 0,
      spaceAfter: 0,
      color: '#1a1a1a',
      fontWeight: 'normal',
    },
    {
      id: 'style-caption-subtitle',
      name: 'Caption Subtitle',
      fontFamily: 'Inter, sans-serif',
      fontSize: 8,
      lineHeight: 1.3,
      align: 'left',
      spaceBefore: 0,
      spaceAfter: 0,
      color: '#1a1a1a',
    },
    {
      id: 'style-tracked-upper',
      name: 'Tracked Upper',
      fontFamily: 'Inter, sans-serif',
      fontSize: 8,
      lineHeight: 1.3,
      align: 'left',
      spaceBefore: 0,
      spaceAfter: 0,
      color: '#1a1a1a',
      textTransform: 'uppercase',
      letterSpacing: 0.08,
    },
  ],
  characterStyles: [
    { id: 'char-em', name: 'Emphasis', fontSize: 20, fontStyle: 'italic', color: '#ff0000' },
  ],
};

const doc = { resources };

describe('resolveTextStyle', () => {
  it('resolves a style-only frame from the paragraph style', () => {
    const r = resolveTextStyle(doc, { text: 'Hello', paragraphStyleId: 'style-caption-title' });
    expect(r.fontFamily).toBe('Lora, Georgia, serif');
    expect(r.fontSize).toBe(18);
    expect(r.fontWeight).toBe('normal');
    expect(r.color).toBe('#1a1a1a');
    expect(r.textAlign).toBe('left');
    expect(r.lineHeight).toBe(1.3);
  });

  it('resolves textTransform + letter-spacing from the paragraph style', () => {
    const r = resolveTextStyle(doc, { text: 'kyoto', paragraphStyleId: 'style-tracked-upper' });
    expect(r.fontSize).toBe(8);
    expect(r.textTransform).toBe('uppercase');
    expect(r.letterSpacing).toBe(0.08);
  });

  it('resolves the caption subtitle with no transform, no letter-spacing, near-black', () => {
    const r = resolveTextStyle(doc, { text: 'kyoto', paragraphStyleId: 'style-caption-subtitle' });
    expect(r.fontSize).toBe(8);
    expect(r.color).toBe('#1a1a1a');
    expect(r.textTransform).toBeUndefined();
    expect(r.letterSpacing).toBeUndefined();
  });

  it('lets inline props override the paragraph style', () => {
    const r = resolveTextStyle(doc, {
      text: 'Hello',
      paragraphStyleId: 'style-caption-title',
      fontSize: 99,
      fontFamily: 'Inter',
      color: '#00ff00',
    });
    expect(r.fontSize).toBe(99);
    expect(r.fontFamily).toBe('Inter');
    expect(r.color).toBe('#00ff00');
    // Non-overridden props still come from the style
    expect(r.fontWeight).toBe('normal');
  });

  it('merges character style between paragraph style and inline', () => {
    const r = resolveTextStyle(doc, {
      text: 'Hello',
      paragraphStyleId: 'style-caption-title',
      characterStyleId: 'char-em',
    });
    expect(r.fontSize).toBe(20); // character style beats paragraph style
    expect(r.fontStyle).toBe('italic');
    expect(r.color).toBe('#ff0000');
    expect(r.fontFamily).toBe('Lora, Georgia, serif'); // paragraph style still applies
    const r2 = resolveTextStyle(doc, {
      text: 'Hello',
      paragraphStyleId: 'style-caption-title',
      characterStyleId: 'char-em',
      fontSize: 7,
    });
    expect(r2.fontSize).toBe(7); // inline beats character style
  });

  it('falls back gracefully when the style id is missing', () => {
    const r = resolveTextStyle(doc, { text: 'Hello', paragraphStyleId: 'does-not-exist' });
    expect(r.fontFamily).toBeUndefined();
    expect(r.fontSize).toBeUndefined();
    expect(r.textAlign).toBeUndefined();
  });

  it('falls back gracefully with no doc or no content', () => {
    expect(() => resolveTextStyle(undefined, undefined)).not.toThrow();
    expect(resolveTextStyle(null, null)).toEqual({
      fontFamily: undefined,
      fontSize: undefined,
      fontWeight: undefined,
      fontStyle: undefined,
      color: undefined,
      textAlign: undefined,
      lineHeight: undefined,
      letterSpacing: undefined,
      textTransform: undefined,
    });
    expect(resolveTextStyle({ resources: undefined }, { text: 'x' }).fontSize).toBeUndefined();
  });

  it('honors the typed inline align field over the style align', () => {
    // Right-aligned caption variant: inline align wins over the style's 'left'.
    const r = resolveTextStyle(doc, {
      text: 'Hello',
      paragraphStyleId: 'style-caption-title',
      align: 'right',
    });
    expect(r.textAlign).toBe('right');
  });
});

describe('createCaptionFrames', () => {
  const photo = { x: 10, y: 20, width: 100, height: 50, zIndex: 3 };

  it('places title and subtitle below the photo with exact theme gaps (left variant)', () => {
    const frames = createCaptionFrames(photo, { title: 'Kyoto', subtitle: 'Spring 2025' });
    expect(frames).toHaveLength(2);
    const [title, subtitle] = frames;
    // Gap photo-bottom → caption-title-top = 18pt
    expect(title.y).toBe(20 + 50 + CAPTION_GEOMETRY.gapAbove);
    expect(CAPTION_GEOMETRY.gapAbove).toBe(18);
    expect(title.x).toBe(10);
    expect(title.width).toBe(100);
    expect(title.content).toMatchObject({
      type: 'text',
      text: 'Kyoto',
      paragraphStyleId: 'style-caption-title',
    });
    expect((title.content as any).align).toBeUndefined();
    // Gap title → subtitle = 3pt (title height estimate 24pt)
    expect(subtitle.y).toBe(title.y + title.height + CAPTION_GEOMETRY.gapTitleSubtitle);
    expect(CAPTION_GEOMETRY.gapTitleSubtitle).toBe(3);
    expect(subtitle.x).toBe(10);
    expect(subtitle.width).toBe(100);
    expect(subtitle.content).toMatchObject({
      type: 'text',
      text: 'Spring 2025',
      paragraphStyleId: 'style-caption-subtitle',
    });
    // Caption frames stack above the photo
    expect(title.zIndex).toBe(4);
    expect(subtitle.zIndex).toBe(5);
  });

  it('supports the right variant: right edge pinned to the photo, text right-aligned', () => {
    const frames = createCaptionFrames(
      photo,
      { title: 'Kyoto', subtitle: 'Spring 2025' },
      { align: 'right' },
    );
    expect(frames).toHaveLength(2);
    const [title, subtitle] = frames;
    // x = photoFrame.x + photoFrame.width - captionWidth (caption width =
    // photo width, so the block spans the photo; alignment carries the variant)
    expect(title.x).toBe(photo.x + photo.width - photo.width);
    expect(title.width).toBe(photo.width);
    expect((title.content as any).align).toBe('right');
    expect((subtitle.content as any).align).toBe('right');
    // Gaps per current theme constants
    expect(title.y).toBe(photo.y + photo.height + 18);
    expect(subtitle.y).toBe(title.y + title.height + 3);
    // The resolver honors the inline align over the style's 'left'
    expect(resolveTextStyle(doc, title.content).textAlign).toBe('right');
    expect(resolveTextStyle(doc, subtitle.content).textAlign).toBe('right');
  });

  it('defaults to the left variant when no options are given', () => {
    const frames = createCaptionFrames(photo, { title: 'Kyoto' });
    expect((frames[0].content as any).align).toBeUndefined();
    expect(resolveTextStyle(doc, frames[0].content).textAlign).toBe('left');
  });

  it('places a subtitle-only caption directly below the photo', () => {
    const frames = createCaptionFrames(photo, { subtitle: 'Spring 2025' });
    expect(frames).toHaveLength(1);
    expect(frames[0].y).toBe(photo.y + photo.height + 18);
    expect(frames[0].content).toMatchObject({ paragraphStyleId: 'style-caption-subtitle' });
  });

  it('skips frames with empty text', () => {
    expect(createCaptionFrames(photo, {})).toHaveLength(0);
    expect(createCaptionFrames(photo, { title: '', subtitle: 'x' })).toHaveLength(1);
  });
});

describe('default document theme', () => {
  it('new documents carry the approved caption styles', () => {
    const document = createDocument({ title: 'Test Book' });
    const styles = document.resources.paragraphStyles;
    const title = styles.find((s) => s.id === 'style-caption-title');
    const subtitle = styles.find((s) => s.id === 'style-caption-subtitle');
    expect(title).toMatchObject({
      fontFamily: 'Lora, Georgia, serif',
      fontSize: 18,
      fontWeight: 'normal',
      align: 'left',
    });
    expect(subtitle).toMatchObject({
      fontSize: 8,
      color: '#1a1a1a',
    });
    expect(subtitle?.textTransform).toBeUndefined();
    expect(subtitle?.letterSpacing).toBeUndefined();
    // A style-only caption frame resolves against the default theme
    const r = resolveTextStyle(document, {
      text: 'kyoto',
      paragraphStyleId: 'style-caption-subtitle',
    });
    expect(r.fontSize).toBe(8);
    expect(r.color).toBe('#1a1a1a');
    expect(r.textTransform).toBeUndefined();
    expect(r.letterSpacing).toBeUndefined();
  });
});
