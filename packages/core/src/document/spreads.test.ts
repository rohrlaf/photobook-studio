import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo } from '@photobook/types';
import { createDocument } from './index.js';
import { moveSpread, insertSpread } from './spreads.js';
import { countContentPages, findCoverSpread } from './cover.js';
import { fillSpread } from '../layout/index.js';

function addPhoto(doc: PhotobookDocument, id: string): Photo {
  const photo: Photo = {
    id,
    path: `photos/${id}.jpg`,
    filename: `${id}.jpg`,
    width: 4000,
    height: 3000,
    aspectRatio: 4 / 3,
    collectionId: 'col-1',
    placements: [],
  };
  let col = doc.collections.find((c) => c.id === 'col-1');
  if (!col) {
    col = { id: 'col-1', name: 'Test', path: 'photos', photos: [] };
    doc.collections.push(col);
  }
  col.photos.push(photo);
  return photo;
}

/** createDocument + n empty content spreads (2 pages each), properly renumbered */
function docWithSpreads(n: number): PhotobookDocument {
  const doc = createDocument({ title: 'Test' });
  for (let i = 0; i < n; i++) {
    insertSpread(doc, doc.spreads.length);
  }
  return doc;
}

describe('moveSpread', () => {
  it('moves a content spread and renumbers pages', () => {
    const doc = docWithSpreads(4);
    const movedId = doc.spreads[1].id;
    const result = moveSpread(doc, 1, 3);
    expect(result.moved).toBe(true);
    expect(doc.spreads[0].type).toBe('cover');
    expect(doc.spreads[3].id).toBe(movedId);
    // Pages renumbered sequentially across content spreads
    const nums = doc.spreads.slice(1).flatMap((s) => s.pages.map((p) => p.number));
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('pins the cover and clamps targets below it', () => {
    const doc = docWithSpreads(3);
    expect(() => moveSpread(doc, 0, 2)).toThrow(/pinned/);
    const result = moveSpread(doc, 2, 0); // target clamped to 1
    expect(result.to).toBe(1);
    expect(doc.spreads[0].type).toBe('cover');
  });
});

describe('insertSpread', () => {
  it('inserts an empty spread and renumbers', () => {
    const doc = docWithSpreads(2);
    const result = insertSpread(doc, 2);
    expect(result.index).toBe(2);
    expect(countContentPages(doc)).toBe(6);
    expect(doc.spreads[2].pages).toHaveLength(2);
    expect(doc.spreads[2].pages.every((p) => p.frames.length === 0)).toBe(true);
    const nums = doc.spreads.slice(1).flatMap((s) => s.pages.map((p) => p.number));
    expect(nums).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('never inserts above the cover', () => {
    const doc = docWithSpreads(2);
    const result = insertSpread(doc, 0);
    expect(result.index).toBe(1);
    expect(doc.spreads[0].type).toBe('cover');
  });
});

describe('fillSpread', () => {
  it('fills spread pages with unused photos and tracks placements', () => {
    const doc = docWithSpreads(1);
    const photos = [addPhoto(doc, 'p1'), addPhoto(doc, 'p2'), addPhoto(doc, 'p3')];
    const result = fillSpread(doc, 1, photos, { templateId: 'grid-2x2-spaced' });
    expect(result.photosPlaced).toBe(3);
    const spread = doc.spreads[1];
    const frameCount = spread.pages.reduce((n, p) => n + p.frames.length, 0);
    expect(frameCount).toBe(3);
    for (const photo of photos) {
      expect(photo.placements).toHaveLength(1);
      expect(photo.placements[0].pageNumber).toBeGreaterThan(0);
      expect(photo.placements[0].spreadId).toBe(spread.id);
    }
  });

  it('respects maxPhotos and skips already-placed photos', () => {
    const doc = docWithSpreads(1);
    const photos = [
      addPhoto(doc, 'p1'),
      addPhoto(doc, 'p2'),
      addPhoto(doc, 'p3'),
      addPhoto(doc, 'p4'),
    ];
    fillSpread(doc, 1, photos, { templateId: 'grid-2x2-spaced', maxPhotos: 2 });
    expect(photos[0].placements).toHaveLength(1);
    expect(photos[1].placements).toHaveLength(1);
    expect(photos[2].placements).toHaveLength(0);
    // Second call only places the remaining unused photos
    const result = fillSpread(doc, 1, photos, { templateId: 'grid-2x2-spaced' });
    expect(result.photosPlaced).toBe(2);
  });

  it('refuses to fill the cover spread', () => {
    const doc = docWithSpreads(1);
    expect(() => fillSpread(doc, 0, [], { templateId: 'grid-2x2-spaced' })).toThrow(/cover/);
    expect(findCoverSpread(doc)).toBeDefined();
  });
});
