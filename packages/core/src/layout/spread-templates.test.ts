import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import { auditDocument } from '../audit/index.js';
import { buildSpreadViewData } from '../export/spreadView.js';
import { fillSpread, applyLayout, getTemplate, LAYOUT_TEMPLATES } from './index.js';

// The reference book format the full-spread templates are derived for:
// 603.78×782.36pt pages, content margin M = 42.5pt on every side.
const PW = 603.78;
const PH = 782.36;
const M = 42.5;
const SPREAD_W = 2 * PW;

function makePhoto(id: string, w: number, h: number): Photo {
  return {
    id,
    path: `photos/${id}.jpg`,
    filename: `${id}.jpg`,
    width: w,
    height: h,
    aspectRatio: w / h,
    collectionId: 'c1',
    placements: [],
  };
}

function makeDoc(): PhotobookDocument {
  const doc = createDocument({ title: 'Spread template test', pageWidth: PW, pageHeight: PH });
  doc.collections.push({ id: 'c1', name: 'Test', path: 'photos', photos: [] });
  return doc;
}

/** Adds a content spread and returns its index (createDocument starts with
 *  a cover spread at index 0). */
function addContentSpread(doc: PhotobookDocument): number {
  insertSpread(doc, doc.spreads.length);
  return doc.spreads.length - 1;
}

describe('full-spread layout templates (spreadFrames)', () => {
  it('registers both templates as spread-category, single-photo, with unique ids', () => {
    const ids = LAYOUT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length); // no id collisions
    for (const id of ['spread-full-matted', 'spread-full-bleed']) {
      const t = getTemplate(id);
      expect(t).toBeDefined();
      expect(t!.category).toBe('spread');
      expect(t!.photoCount).toBe(1);
      expect(t!.spreadFrames).toHaveLength(1);
      expect(t!.spreadFrames![0].type).toBe('image');
    }
  });

  it('matted: equal content margin on all four spread edges', () => {
    const f = getTemplate('spread-full-matted')!.spreadFrames![0];
    // Normalized to the FULL spread width (x/w) and page height (y/h).
    const left = f.x * SPREAD_W;
    const right = SPREAD_W - (f.x + f.width) * SPREAD_W;
    const top = f.y * PH;
    const bottom = PH - (f.y + f.height) * PH;
    expect(left).toBeCloseTo(M, 1);
    expect(right).toBeCloseTo(M, 1);
    expect(top).toBeCloseTo(M, 1);
    expect(bottom).toBeCloseTo(M, 1);
    // Continuous across the gutter: the frame strictly spans both pages.
    expect(f.x * SPREAD_W).toBeLessThan(PW);
    expect((f.x + f.width) * SPREAD_W).toBeGreaterThan(PW);
  });

  it('bleed: covers the entire spread, edge to edge', () => {
    const f = getTemplate('spread-full-bleed')!.spreadFrames![0];
    expect(f.x).toBe(0);
    expect(f.y).toBe(0);
    expect(f.width).toBe(1);
    expect(f.height).toBe(1);
  });

  it('fillSpread lands the matted template in spread.frames (pages stay empty)', () => {
    const doc = makeDoc();
    const photo = makePhoto('pano', 4830, 3000); // ar 1.61 ≈ matted frame ar
    doc.collections[0].photos.push(photo);
    const idx = addContentSpread(doc);
    const result = fillSpread(doc, idx, [photo], { templateId: 'spread-full-matted', minDpi: 0 });
    expect(result.errors).toEqual([]);
    expect(result.photosPlaced).toBe(1);

    const spread = doc.spreads[idx];
    expect(spread.frames).toHaveLength(1);
    expect(spread.pages.every((p) => p.frames.length === 0)).toBe(true);
    const f = spread.frames![0];
    expect(f.x).toBeCloseTo(M, 1);
    expect(f.y).toBeCloseTo(M, 1);
    expect(f.width).toBeCloseTo(SPREAD_W - 2 * M, 1);
    expect(f.height).toBeCloseTo(PH - 2 * M, 1);
    expect(f.content).toMatchObject({ type: 'image', photoId: photo.id, fit: 'fill' });
    // Placement tracked so the photo is not treated as unused.
    expect(photo.placements).toHaveLength(1);
    expect(photo.placements[0].frameId).toBe(f.id);
  });

  it('fillSpread lands the bleed template as a full-spread frame', () => {
    const doc = makeDoc();
    const photo = makePhoto('pano', 4640, 3000); // ar 1.547 ≈ bleed frame ar 1.54
    doc.collections[0].photos.push(photo);
    const idx = addContentSpread(doc);
    const result = fillSpread(doc, idx, [photo], { templateId: 'spread-full-bleed', minDpi: 0 });
    expect(result.photosPlaced).toBe(1);
    const f = doc.spreads[idx].frames![0];
    expect(f.x).toBe(0);
    expect(f.y).toBe(0);
    expect(f.width).toBeCloseTo(SPREAD_W, 6);
    expect(f.height).toBeCloseTo(PH, 6);
  });

  it('applyLayout refuses spread-frame templates instead of creating blank pages', () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 2000);
    doc.collections[0].photos.push(photo);
    const spreadsBefore = doc.spreads.length;
    const result = applyLayout(doc, [photo], { templateId: 'spread-full-matted' });
    expect(result.photosPlaced).toBe(0);
    expect(result.errors[0]).toContain('spread-level');
    expect(doc.spreads.length).toBe(spreadsBefore); // no blank pages created
  });

  it('spreadView renders the matted frame as one continuous spread frame', async () => {
    const doc = makeDoc();
    const photo = makePhoto('pano', 4830, 3000);
    doc.collections[0].photos.push(photo);
    const idx = addContentSpread(doc);
    fillSpread(doc, idx, [photo], { templateId: 'spread-full-matted', minDpi: 0 });
    const spread = doc.spreads[idx];

    const data = await buildSpreadViewData(
      doc,
      spread,
      async (p) => `https://example.com/${p.id}.jpg`,
    );
    expect(data.spreadFrames).toHaveLength(1);
    const sf = data.spreadFrames![0];
    // Normalized against the FULL row width, y/h against the page height.
    expect(sf.x).toBeCloseTo((M / SPREAD_W) * 100, 1);
    expect(sf.w).toBeCloseTo(((SPREAD_W - 2 * M) / SPREAD_W) * 100, 1);
    expect(sf.y).toBeCloseTo((M / PH) * 100, 1);
    expect(sf.h).toBeCloseTo(((PH - 2 * M) / PH) * 100, 1);
    expect(sf.src).toBe(`https://example.com/${photo.id}.jpg`);
    // Page frames stay empty — the photo lives only in the spread overlay.
    expect(data.pages.every((p) => p.frames.length === 0)).toBe(true);
  });

  it('auditor treats both templates as single clean spread frames (no false per-page flags)', () => {
    const doc = makeDoc();
    // Photos matched to each frame's aspect (minimal crop) at print dpi.
    const matted = makePhoto('matted', 4830, 3000); // ar 1.61 = matted frame ar
    const bleed = makePhoto('bleed', 4640, 3000); // ar 1.547 ≈ bleed frame ar 1.54
    doc.collections[0].photos.push(matted, bleed);

    const idxA = addContentSpread(doc);
    fillSpread(doc, idxA, [matted], { templateId: 'spread-full-matted', minDpi: 0 });
    const idxB = addContentSpread(doc);
    fillSpread(doc, idxB, [bleed], { templateId: 'spread-full-bleed', minDpi: 0 });

    expect(auditDocument(doc)).toEqual([]);
  });
});
