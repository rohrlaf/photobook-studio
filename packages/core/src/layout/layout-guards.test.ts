import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import {
  fillSpread,
  applyLayout,
  mirrorSlots,
  flipSlotsY,
  adjustGapSlots,
  assignPhotosToSlots,
  dpiForSlot,
  getTemplate,
  listTemplates,
  LAYOUT_TEMPLATES,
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

describe('spread mirroring, vertical flips, crop guards', () => {
  it('flipSlotsY mirrors y: y’ = 1 - y - height', () => {
    const slots = [{ x: 0.1, y: 0.1, width: 0.8, height: 0.3 }];
    const flipped = flipSlotsY(slots);
    expect(flipped[0].y).toBeCloseTo(0.6);
    expect(flipped[0].x).toBe(0.1);
  });

  it('mirroring a spread template SWAPS the page sides', () => {
    // spread-hero-stack: page 0 = 1 hero frame, page 1 = 2 stacked frames.
    // With mirror: true the hero must move to page 1 (the right side).
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    const photos = [
      makePhoto('a', 6000, 4000),
      makePhoto('b', 6000, 4000),
      makePhoto('c', 6000, 4000),
    ];
    addPhotos(doc, photos);
    const result = fillSpread(doc, idx, photos, {
      templateId: 'spread-hero-stack',
      mirror: true,
    });
    expect(result.photosPlaced).toBe(3);
    expect(doc.spreads[idx].pages[0].frames).toHaveLength(2); // stack now left
    expect(doc.spreads[idx].pages[1].frames).toHaveLength(1); // hero now right
  });

  it('mirrorY flips geometry within the page', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    addPhotos(doc, [makePhoto('a', 6000, 4000)]);
    fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'single-landscape-top',
      mirrorY: true,
    });
    const frame = doc.spreads[idx].pages[0].frames[0];
    const pageH = doc.page.height;
    // top-aligned template (y=0.07) flipped to bottom: y + height ≈ 0.93
    expect((frame.y + frame.height) / pageH).toBeCloseTo(0.93, 1);
  });

  it('maxCrop skips placements above the cap', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    // landscape photo in a portrait-ish slot crops heavily
    addPhotos(doc, [makePhoto('wide', 6000, 4000)]);
    const result = fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'grid-2-vertical-spaced', // wide slots... use hero-left portrait slot instead
    });
    // grid-2-vertical-spaced slots are landscape-ish; use a portrait template:
    const doc2 = makeDoc();
    const idx2 = addContentSpread(doc2);
    addPhotos(doc2, [makePhoto('wide', 6000, 4000)]);
    const strict = fillSpread(doc2, idx2, doc2.collections[0].photos, {
      templateId: 'trio-hero-stack', // large portrait-ish hero slot
      maxCrop: 0.08,
    });
    // landscape 1.5 into portrait hero slot (ar ~0.47) crops ~69% → skipped
    expect(strict.photosPlaced).toBe(0);
    expect(strict.warnings?.some((w) => w.includes('Crop'))).toBe(true);
    expect(result.photosPlaced).toBeGreaterThan(0); // uncapped default places it
  });

  it('assignment matches each photo to the aspect-closest slot', () => {
    const PW = 600;
    const PH = 800;
    // two landscape photos with different aspects
    const panoramic = makePhoto('pano', 6000, 2000); // ar 3.0
    const standard = makePhoto('std', 6000, 4000); // ar 1.5
    // two landscape slots with different aspects
    const wideSlot = { x: 0, y: 0, width: 0.9, height: 0.3 }; // ar ~4.5 on 600x800... (0.9*600)/(0.3*800)=2.25
    const normalSlot = { x: 0, y: 0.5, width: 0.9, height: 0.45 }; // (0.9*600)/(0.45*800)=1.5
    const assignment = assignPhotosToSlots([panoramic, standard], [wideSlot, normalSlot], PW, PH);
    const byPhoto = Object.fromEntries(assignment.map((a) => [a.photo.id, a.slot]));
    expect(byPhoto['pano']).toBe(wideSlot);
    expect(byPhoto['std']).toBe(normalSlot);
  });

  it('extended vocabulary templates are registered', () => {
    const ids = listTemplates().map((t) => t.id);
    for (const id of [
      'single-landscape-top',
      'trio-hero-stack',
      'cloud-4',
      'spread-fullpage-pair',
      'spread-single-hero',
      'spread-landscape-pair',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('spread-single-hero leaves the facing page empty and mirror swaps sides', () => {
    const doc = makeDoc();
    const idx = addContentSpread(doc);
    addPhotos(doc, [makePhoto('a', 6000, 4000)]);
    const result = fillSpread(doc, idx, doc.collections[0].photos, {
      templateId: 'spread-single-hero',
    });
    expect(result.photosPlaced).toBe(1);
    expect(doc.spreads[idx].pages[0].frames).toHaveLength(1);
    expect(doc.spreads[idx].pages[1].frames).toHaveLength(0);

    const doc2 = makeDoc();
    const idx2 = addContentSpread(doc2);
    addPhotos(doc2, [makePhoto('a', 6000, 4000)]);
    fillSpread(doc2, idx2, doc2.collections[0].photos, {
      templateId: 'spread-single-hero',
      mirror: true,
    });
    expect(doc2.spreads[idx2].pages[0].frames).toHaveLength(0); // hero moved right
    expect(doc2.spreads[idx2].pages[1].frames).toHaveLength(1);
  });
});

describe('spread template cross-gutter alignment', () => {
  // Doctrine: facing pages must share edges EXACTLY or stay clearly
  // different — never a near-miss (3–60pt apart reads as accidental).
  // Flip/mirror/gap transforms act per page, so the invariant must hold in
  // every variant, not just the original geometry. Full-bleed spreads are
  // exempt (edge-to-edge by design); empty facing pages have no block.
  const EPS_EXACT = 0.005;
  const EPS_CLEAR = 0.04; // ≈ 30pt on a 782pt page

  function blockRange(frames: { type: string; y: number; height: number }[]) {
    const imgs = frames.filter((f) => f.type === 'image');
    if (imgs.length === 0) return null;
    const top = Math.min(...imgs.map((f) => f.y));
    const bottom = Math.max(...imgs.map((f) => f.y + f.height));
    return { top, bottom, center: (top + bottom) / 2 };
  }

  it('no near-miss axes between facing pages in any transform variant', () => {
    const spreads = LAYOUT_TEMPLATES.filter((t) => t.pages && t.pages.length >= 2);
    expect(spreads.length).toBeGreaterThan(0);
    for (const t of spreads) {
      const pages = t.pages!;
      const ranges = pages.map((p) => blockRange(p));
      const fullBleed = ranges.some((r) => r && r.top < 0.01 && r.bottom > 0.99);
      if (fullBleed) continue; // exempt by design
      if (ranges.some((r) => r === null)) continue; // empty facing page

      const variants: [string, typeof pages][] = [
        ['orig', pages],
        ['flip', pages.map((p) => flipSlotsY(p))],
        ['mirror', pages.map((p) => mirrorSlots(p))],
        ['gapS', pages.map((p) => adjustGapSlots(p, 'small'))],
        ['gapL', pages.map((p) => adjustGapSlots(p, 'large'))],
        ['flip+gapS', pages.map((p) => adjustGapSlots(flipSlotsY(p), 'small'))],
        ['flip+gapL', pages.map((p) => adjustGapSlots(flipSlotsY(p), 'large'))],
      ];
      for (const [variant, variantPages] of variants) {
        const [a, b] = variantPages.map((p) => blockRange(p));
        if (!a || !b) continue;
        for (const key of ['top', 'bottom', 'center'] as const) {
          const diff = Math.abs(a[key] - b[key]);
          const nearMiss = diff >= EPS_EXACT && diff <= EPS_CLEAR;
          expect(nearMiss, `${t.id} [${variant}]: ${key} near-miss diff=${diff.toFixed(4)}`).toBe(
            false,
          );
        }
      }
    }
  });
});
