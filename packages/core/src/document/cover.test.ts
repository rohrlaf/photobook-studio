import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { PhotobookDocument, Page, Frame, Photo } from '@photobook/types';
import { createDocument } from './index.js';
import { loadProject, saveProject } from '../export/index.js';
import {
  ensureCover,
  deletePages,
  movePageFrames,
  countContentPages,
  findCoverSpread,
  getCoverPanel,
  reindexPlacements,
  calculateSpineWidth,
  recalculateSpineWidth,
  placementLabel,
  formatPlacements,
  BACK_COVER_PAGE,
  SPINE_PAGE,
  FRONT_COVER_PAGE,
} from './cover.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeImageFrame(id: string, photoId: string): Frame {
  return {
    id,
    type: 'image',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    zIndex: 0,
    content: { type: 'image', photoId, fit: 'fill' },
  };
}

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

/** Simulate a pre-cover legacy document with `pageCount` content pages. */
function legacyDoc(pageCount: number): PhotobookDocument {
  const doc = createDocument({ title: 'Legacy' });
  doc.spreads = doc.spreads.filter((s) => s.type !== 'cover');
  doc.hasCover = false;
  doc.spineWidth = 0;
  let n = 1;
  while (n <= pageCount) {
    const pages: Page[] = [];
    for (let i = 0; i < 2 && n <= pageCount; i++, n++) {
      pages.push({ id: `page-${n}`, number: n, frames: [] });
    }
    doc.spreads.push({ id: `spread-${pages[0].number}`, pages });
  }
  return doc;
}

function contentPageNumbers(doc: PhotobookDocument): number[] {
  return doc.spreads.filter((s) => s.type !== 'cover').flatMap((s) => s.pages.map((p) => p.number));
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('createDocument', () => {
  it('includes the mandatory wrap-around cover by default', () => {
    const doc = createDocument({ title: 'New Book' });
    expect(doc.hasCover).toBe(true);
    expect(doc.spreads[0].type).toBe('cover');
    expect(doc.spreads[0].pages.map((p) => p.number)).toEqual([
      BACK_COVER_PAGE,
      SPINE_PAGE,
      FRONT_COVER_PAGE,
    ]);
    expect(doc.spineWidth).toBe(calculateSpineWidth(0)); // base spine, 0 content pages
    expect(countContentPages(doc)).toBe(0);
  });
});

describe('ensureCover', () => {
  it('migrates a legacy document without a cover', () => {
    const doc = legacyDoc(6);
    const { migrated } = ensureCover(doc);
    expect(migrated).toBe(true);
    expect(doc.hasCover).toBe(true);
    expect(doc.spreads[0].type).toBe('cover');
    expect(contentPageNumbers(doc)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(doc.spineWidth).toBe(calculateSpineWidth(6));
  });

  it('is idempotent', () => {
    const doc = legacyDoc(4);
    ensureCover(doc);
    const spine = doc.spineWidth;
    const { migrated } = ensureCover(doc);
    expect(migrated).toBe(false);
    expect(doc.spineWidth).toBe(spine);
    expect(doc.spreads.filter((s) => s.type === 'cover')).toHaveLength(1);
  });

  it('preserves existing cover panel frames and moves a misplaced cover to position 0', () => {
    const doc = legacyDoc(2);
    ensureCover(doc);
    const front = getCoverPanel(doc, 'front-cover')!;
    front.frames.push(makeImageFrame('frame-cover', 'photo-1'));
    // Simulate misplacement + flag loss
    const cover = findCoverSpread(doc)!;
    doc.spreads = [...doc.spreads.filter((s) => s !== cover), cover];
    doc.hasCover = false;

    ensureCover(doc);
    expect(doc.spreads[0].type).toBe('cover');
    expect(doc.hasCover).toBe(true);
    expect(getCoverPanel(doc, 'front-cover')!.frames).toHaveLength(1);
  });
});

describe('deletePages', () => {
  it('deletes pages, drops empty spreads, renumbers, and reindexes placements', () => {
    const doc = legacyDoc(4);
    ensureCover(doc);
    const photo = addPhoto(doc, 'photo-1');
    // After ensureCover: spreads[0]=cover, spreads[1]=pages 1-2, spreads[2]=pages 3-4
    // Place photo on old page 3 (survives) and old page 1 (deleted)
    const p3 = doc.spreads[2].pages[0];
    p3.frames.push(makeImageFrame('frame-keep', 'photo-1'));
    photo.placements.push({
      spreadId: doc.spreads[2].id,
      pageId: p3.id,
      frameId: 'frame-keep',
      pageNumber: 3,
    });
    const p1 = doc.spreads[1].pages[0];
    p1.frames.push(makeImageFrame('frame-gone', 'photo-1'));
    photo.placements.push({
      spreadId: doc.spreads[1].id,
      pageId: p1.id,
      frameId: 'frame-gone',
      pageNumber: 1,
    });

    const result = deletePages(doc, [1, 2]);
    expect(result.deleted).toEqual([1, 2]);
    expect(result.remaining).toBe(2);
    expect(contentPageNumbers(doc)).toEqual([1, 2]);
    // Old page 3 is now page 1; its placement was reindexed
    expect(photo.placements).toHaveLength(1);
    expect(photo.placements[0].pageNumber).toBe(1);
    expect(photo.placements[0].frameId).toBe('frame-keep');
    // Spine width recalculated for the new page count
    expect(doc.spineWidth).toBe(calculateSpineWidth(2));
  });

  it('never deletes cover panels', () => {
    const doc = legacyDoc(2);
    ensureCover(doc);
    deletePages(doc, [0, -1, -2]);
    expect(findCoverSpread(doc)).toBeDefined();
    expect(countContentPages(doc)).toBe(2);
  });
});

describe('movePageFrames', () => {
  it('moves frames to a cover panel and updates placements', () => {
    const doc = legacyDoc(2);
    ensureCover(doc);
    const photo = addPhoto(doc, 'photo-1');
    const page1 = doc.spreads[1].pages[0]; // spreads[0] is the cover
    page1.frames.push(makeImageFrame('frame-1', 'photo-1'));
    photo.placements.push({
      spreadId: doc.spreads[1].id,
      pageId: page1.id,
      frameId: 'frame-1',
      pageNumber: 1,
    });

    const result = movePageFrames(doc, 1, 'front-cover');
    expect(result.moved).toBe(1);
    expect(page1.frames).toHaveLength(0);
    const front = getCoverPanel(doc, 'front-cover')!;
    expect(front.frames.map((f) => f.id)).toEqual(['frame-1']);
    expect(photo.placements[0].pageNumber).toBe(FRONT_COVER_PAGE);
    expect(photo.placements[0].pageId).toBe(front.id);
  });

  it('moves frames to another content page', () => {
    const doc = legacyDoc(2);
    const page1 = doc.spreads[0].pages[0];
    const page2 = doc.spreads[0].pages[1];
    page1.frames.push(makeImageFrame('frame-1', 'photo-1'));
    movePageFrames(doc, 1, 2);
    expect(page1.frames).toHaveLength(0);
    expect(page2.frames).toHaveLength(1);
  });

  it('throws for unknown pages and missing cover', () => {
    const doc = legacyDoc(2);
    expect(() => movePageFrames(doc, 99, 'front-cover')).toThrow(/not found/);
    expect(() => movePageFrames(doc, 1, 'front-cover')).toThrow(/cover/);
  });
});

describe('reindexPlacements', () => {
  it('drops placements whose frame is gone or holds a different photo', () => {
    const doc = legacyDoc(1);
    const photo = addPhoto(doc, 'photo-1');
    const page = doc.spreads[0].pages[0];
    page.frames.push(makeImageFrame('frame-1', 'photo-1'));
    photo.placements.push(
      { spreadId: doc.spreads[0].id, pageId: page.id, frameId: 'frame-1', pageNumber: 1 },
      { spreadId: doc.spreads[0].id, pageId: page.id, frameId: 'frame-missing', pageNumber: 1 },
    );
    reindexPlacements(doc);
    expect(photo.placements.map((p) => p.frameId)).toEqual(['frame-1']);

    // Frame now holds a different photo → placement dropped
    page.frames[0] = makeImageFrame('frame-1', 'photo-2');
    reindexPlacements(doc);
    expect(photo.placements).toHaveLength(0);
  });
});

describe('placement labels', () => {
  it('names cover panels instead of numbering them', () => {
    expect(placementLabel(5)).toBe('page 5');
    expect(placementLabel(BACK_COVER_PAGE)).toBe('back cover');
    expect(placementLabel(SPINE_PAGE)).toBe('spine');
    expect(placementLabel(FRONT_COVER_PAGE)).toBe('front cover');
    expect(formatPlacements([{ pageNumber: 3 }, { pageNumber: FRONT_COVER_PAGE }])).toBe(
      'page 3, front cover',
    );
    expect(formatPlacements([])).toBe('unused');
  });
});

describe('loadProject', () => {
  it('migrates legacy files without a cover on load', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-test-'));
    try {
      const legacy = legacyDoc(4);
      await saveProject(dir, legacy);
      // Strip the cover from the saved file to simulate a legacy project
      const file = path.join(dir, 'photobook.json');
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
      raw.document.spreads = raw.document.spreads.filter(
        (s: { type?: string }) => s.type !== 'cover',
      );
      raw.document.hasCover = false;
      fs.writeFileSync(file, JSON.stringify(raw));

      const loaded = await loadProject(dir);
      expect(loaded.hasCover).toBe(true);
      expect(loaded.spreads[0].type).toBe('cover');
      expect(countContentPages(loaded)).toBe(4);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('calculateSpineWidth', () => {
  it('matches the Saal least-squares fit (59 + 0.52 pt per page)', () => {
    expect(calculateSpineWidth(26)).toBe(73);
    expect(calculateSpineWidth(82)).toBe(102);
    expect(calculateSpineWidth(160)).toBe(142);
  });

  it('rounds to whole points', () => {
    expect(Number.isInteger(calculateSpineWidth(70))).toBe(true);
    expect(Number.isInteger(calculateSpineWidth(72))).toBe(true);
  });
});

describe('recalculateSpineWidth', () => {
  const makeSpineFrame = (x: number) =>
    ({
      id: 'f1',
      type: 'text',
      x,
      y: 100,
      width: 260,
      height: 16,
      rotation: 90,
      zIndex: 1,
      content: { type: 'text', text: 'spine' },
    }) as any;

  it('shifts spine-panel frames by half the delta (center-anchored)', () => {
    const doc = createDocument({ title: 'T' });
    // Simulate an existing book: 82 content pages, spine frame centered on
    // the old 41pt spine (x = (41 - 260) / 2 = -109.5)
    doc.spineWidth = 41;
    const spine = doc.spreads[0].pages.find((p) => p.number === SPINE_PAGE)!;
    const frame = makeSpineFrame(-109.5);
    spine.frames.push(frame);
    for (let i = 0; i < 82; i++) {
      doc.spreads.push({
        id: `s${i}`,
        type: 'content',
        pages: [{ id: `p${i}`, number: i + 1, frames: [] }],
      });
    }
    recalculateSpineWidth(doc);
    expect(doc.spineWidth).toBe(102);
    // shift = (102 - 41) / 2 = 30.5 → frame stays centered: (102-260)/2 = -79
    expect(frame.x).toBeCloseTo(-79, 5);
  });

  it('does not shift frames when no previous spine width existed', () => {
    const doc = createDocument({ title: 'T' });
    doc.spineWidth = undefined;
    const spine = doc.spreads[0].pages.find((p) => p.number === SPINE_PAGE)!;
    const frame = makeSpineFrame(5);
    spine.frames.push(frame);
    recalculateSpineWidth(doc);
    expect(frame.x).toBe(5);
    expect(doc.spineWidth).toBe(calculateSpineWidth(0));
  });

  it('leaves frames untouched when the width is unchanged', () => {
    const doc = createDocument({ title: 'T' });
    const spine = doc.spreads[0].pages.find((p) => p.number === SPINE_PAGE)!;
    const frame = makeSpineFrame(7);
    spine.frames.push(frame);
    recalculateSpineWidth(doc);
    recalculateSpineWidth(doc);
    expect(frame.x).toBe(7);
  });
});
