import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import {
  fillSpread,
  applyLayout,
  mirrorSlots,
  assignPhotosToSlots,
  dpiForSlot,
  getTemplate,
  listTemplates,
} from './index.js';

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
  const doc = createDocument({ title: 'Layout test' });
  doc.collections.push({ id: 'c1', name: 'Test', path: 'photos', photos: [] });
  return doc;
}

function addPhotos(doc: PhotobookDocument, photos: Photo[]): void {
  doc.collections[0].photos.push(...photos);
}

/** createDocument starts with a cover spread at index 0; content spreads are
 *  appended after it. Returns the new content spread's index. */
function addContentSpread(doc: PhotobookDocument): number {
  insertSpread(doc, doc.spreads.length);
  return doc.spreads.length - 1;
}

describe('mirrorSlots', () => {
  it('mirrors x within the page: x’ = 1 - x - width', () => {
    const slots = [
      { x: 0.1, y: 0.1, width: 0.3, height: 0.8 },
      { x: 0.5, y: 0.1, width: 0.4, height: 0.8 },
    ];
    const mirrored = mirrorSlots(slots);
    expect(mirrored[0].x).toBeCloseTo(0.6);
    expect(mirrored[1].x).toBeCloseTo(0.1);
    // y/width/height untouched
    expect(mirrored[0].y).toBe(0.1);
    expect(mirrored[0].width).toBe(0.3);
  });
});

describe('assignPhotosToSlots', () => {
  const PW = 600;
  const PH = 800;
  it('matches portrait photos to portrait slots and landscape to landscape', () => {
    const portrait = makePhoto('p', 3000, 4000); // ar 0.75
    const landscape = makePhoto('l', 4000, 3000); // ar 1.33
    // slot 0: portrait (0.5*600 / 0.8*800 = 0.47), slot 1: landscape (0.9*600/0.4*800 = 1.69)
    const slots = [
      { x: 0, y: 0, width: 0.5, height: 0.8 },
      { x: 0, y: 0, width: 0.9, height: 0.4 },
    ];
    const assignment = assignPhotosToSlots([landscape, portrait], slots, PW, PH);
    const byPhoto = Object.fromEntries(assignment.map((a) => [a.photo.id, a.slot]));
    expect(byPhoto['p']).toBe(slots[0]);
    expect(byPhoto['l']).toBe(slots[1]);
  });
});

describe('dpiForSlot', () => {
  it('computes effective dpi of a fill placement', () => {
    const photo = makePhoto('p', 3000, 4000);
    // full-page slot on a 600x800pt page: 3000px over 600pt = 360 dpi
    const dpi = dpiForSlot(photo, { x: 0, y: 0, width: 1, height: 1 }, 600, 800);
    expect(dpi).not.toBeNull();
    expect(dpi!).toBeGreaterThan(300);
    // tiny photo in the same slot falls far below 300
    const low = makePhoto('low', 600, 800);
    expect(dpiForSlot(low, { x: 0, y: 0, width: 1, height: 1 }, 600, 800)!).toBeLessThan(300);
  });
});

describe('fillSpread with mirror + minDpi', () => {
  it('mirrors frame positions when mirror: true', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    const photos = [makePhoto('a', 6000, 4000), makePhoto('b', 6000, 4000)];
    addPhotos(doc, photos);

    const plain = fillSpread(doc, idx, photos, { templateId: 'grid-2-horizontal-spaced' });
    expect(plain.photosPlaced).toBe(2);
    const xPlain = doc.spreads[idx].pages[0].frames.map((f) => f.x);

    // fresh doc for the mirrored run
    const doc2 = makeDoc();
    const idx2 = addContentSpread(doc2);
    addPhotos(doc2, [makePhoto('a', 6000, 4000), makePhoto('b', 6000, 4000)]);
    fillSpread(doc2, idx2, doc2.collections[0].photos, {
      templateId: 'grid-2-horizontal-spaced',
      mirror: true,
    });
    const xMirrored = doc2.spreads[idx2].pages[0].frames.map((f) => f.x);
    const pageW = doc2.page.width;
    // each mirrored frame sits at pageW - x - width of its unmirrored counterpart
    for (let i = 0; i < xPlain.length; i++) {
      const w = doc.spreads[idx].pages[0].frames[i].width;
      expect(xMirrored[i]).toBeCloseTo(pageW - xPlain[i] - w, 5);
    }
  });

  it('skips photos below minDpi instead of placing them', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    const lowRes = makePhoto('low', 600, 800); // far below 300 dpi in any real slot
    const ok = makePhoto('ok', 6000, 4000);
    addPhotos(doc, [lowRes, ok]);
    const result = fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'grid-2-horizontal-spaced',
    });
    expect(result.photosPlaced).toBe(1);
    expect(result.warnings?.some((w) => w.includes('low.jpg'))).toBe(true);
    const placedIds = doc.spreads[idx].pages.flatMap((p) =>
      p.frames.map((f) => (f.content as { photoId?: string }).photoId),
    );
    expect(placedIds).toContain('ok');
    expect(placedIds).not.toContain('low');
  });

  it('places low-dpi photos when minDpi: 0 (opt-out)', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    addPhotos(doc, [makePhoto('low', 600, 800)]);
    const result = fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'grid-2-horizontal-spaced',
      minDpi: 0,
    });
    expect(result.photosPlaced).toBe(1);
  });

  it('assigns photos orientation-aware (portrait photo not forced into landscape slot)', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    const portrait = makePhoto('p', 3000, 4000);
    addPhotos(doc, [portrait]);
    const result = fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'hero-left', // image slot + TEXT slot
    });
    // only the image slot receives a photo; the text slot is not filled with a photo
    expect(result.photosPlaced).toBe(1);
    const frames = doc.spreads[idx].pages[0].frames;
    expect(frames.every((f) => f.type === 'image')).toBe(true);
  });
});

describe('spread-level templates', () => {
  it('are listed under the spread category', () => {
    const spreads = listTemplates('spread');
    expect(spreads.length).toBeGreaterThanOrEqual(3);
    expect(spreads.map((t) => t.id)).toContain('spread-hero-stack');
  });

  it('fillSpread uses per-page geometry from template.pages', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    const photos = [
      makePhoto('a', 6000, 4000),
      makePhoto('b', 6000, 4000),
      makePhoto('c', 6000, 4000),
    ];
    addPhotos(doc, photos);
    const result = fillSpread(doc, idx, photos, { templateId: 'spread-hero-stack' });
    // page 0 gets 1 photo (hero), page 1 gets 2 (stack)
    expect(result.photosPlaced).toBe(3);
    expect(doc.spreads[idx].pages[0].frames).toHaveLength(1);
    expect(doc.spreads[idx].pages[1].frames).toHaveLength(2);
    // hero frame is large, stack frames are half-height
    const hero = doc.spreads[idx].pages[0].frames[0];
    const stack = doc.spreads[idx].pages[1].frames;
    expect(hero.height).toBeGreaterThan(stack[0].height * 1.5);
  });

  it('getTemplate exposes pages for spread templates', () => {
    const t = getTemplate('spread-duo-duo');
    expect(t?.pages).toHaveLength(2);
    expect(t?.pages?.[0]).toHaveLength(2);
  });
});

describe('applyLayout with minDpi', () => {
  it('skips low-dpi photos and reports warnings', () => {
    const doc = makeDoc();
    const low = makePhoto('low', 600, 800);
    addPhotos(doc, [low]);
    const result = applyLayout(doc, [low], { templateId: 'full-bleed' });
    expect(result.photosPlaced).toBe(0);
    expect(result.warnings?.length).toBeGreaterThan(0);
  });
});
