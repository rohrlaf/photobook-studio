import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo, Frame, Page } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import { auditDocument, summarizeViolations } from './index.js';

// Page geometry used across tests (approx. the Saal portrait format)
const PW = 604;
const PH = 782;

function makePhoto(id: string, w: number, h: number, filename?: string): Photo {
  return {
    id,
    path: `photos/${id}.jpg`,
    filename: filename ?? `${id}.jpg`,
    width: w,
    height: h,
    aspectRatio: w / h,
    collectionId: 'c1',
    placements: [],
  };
}

function makeFrame(id: string, photoId: string, x: number, y: number, w: number, h: number): Frame {
  return {
    id,
    type: 'image',
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    zIndex: 0,
    content: { type: 'image', photoId, fit: 'fill' },
  };
}

function makeDoc(): PhotobookDocument {
  const doc = createDocument({ title: 'Audit test' });
  doc.page.width = PW;
  doc.page.height = PH;
  doc.collections.push({ id: 'c1', name: 'Test', path: 'photos', photos: [] });
  return doc;
}

function addSpread(doc: PhotobookDocument): Page[] {
  insertSpread(doc, doc.spreads.length);
  return doc.spreads[doc.spreads.length - 1].pages;
}

function addPhoto(doc: PhotobookDocument, photo: Photo): void {
  doc.collections[0].photos.push(photo);
}

/** A clean spread: two pages, each one native-aspect portrait frame, shared
 *  top axis, equal margins, balanced voids, ~57% ink per page. */
function addCleanSpread(doc: PhotobookDocument, tag: string): void {
  const photo = makePhoto(`ph-${tag}`, 3000, 4000); // ar 0.75
  addPhoto(doc, photo);
  const pages = addSpread(doc);
  for (const [i, page] of pages.entries()) {
    // frame 450x600 (ar 0.75 = native, zero crop), centered horizontally,
    // top void == bottom void == 91
    page.frames.push(makeFrame(`f-${tag}-${i}`, photo.id, 77, 91, 450, 600));
  }
}

describe('auditDocument', () => {
  it('passes a clean document', () => {
    const doc = makeDoc();
    addCleanSpread(doc, 'a');
    const violations = auditDocument(doc);
    expect(violations).toEqual([]);
  });

  it('flags low print dpi', () => {
    const doc = makeDoc();
    const photo = makePhoto('lowres', 600, 800); // tiny sensor
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    // 450x600 frame needs 1875x2500 px at 300 dpi — 600x800 is far below
    pages[0].frames.push(makeFrame('f1', photo.id, 77, 91, 450, 600));
    pages[1].frames.push(makeFrame('f2', photo.id, 77, 91, 450, 600));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('DPI');
  });

  it('flags crop above the cap', () => {
    const doc = makeDoc();
    const photo = makePhoto('square', 3000, 3000); // ar 1.0
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    // frame ar 2.0 -> 50% crop
    pages[0].frames.push(makeFrame('f1', photo.id, 27, 291, 550, 275));
    pages[1].frames.push(makeFrame('f2', photo.id, 27, 291, 550, 275));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('CROP');
  });

  it('flags orientation mismatch', () => {
    const doc = makeDoc();
    const photo = makePhoto('portrait', 3000, 4000); // ar 0.75 portrait
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    // landscape frame ar 1.5
    pages[0].frames.push(makeFrame('f1', photo.id, 27, 291, 550, 366));
    pages[1].frames.push(makeFrame('f2', photo.id, 27, 291, 550, 366));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('ORIENT');
  });

  it('flags mid-book blank pages but not page 1', () => {
    const doc = makeDoc();
    addCleanSpread(doc, 'a');
    const photo = makePhoto('p2', 3000, 4000);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    pages[0].frames.push(makeFrame('f3', photo.id, 77, 91, 450, 600));
    // empty pages[1] entirely
    pages[1].frames.length = 0;
    const blanks = auditDocument(doc).filter((v) => v.code === 'BLANK');
    expect(blanks).toHaveLength(1);
    expect(blanks[0].page).toBe(pages[1].number);

    // page 1 empty is allowed (intentional blank left of a map spread)
    const doc2 = makeDoc();
    const p = addSpread(doc2);
    p[0].frames.length = 0;
    p[0].number = 1;
    p[1].frames.push(makeFrame('f1', 'x', 77, 91, 450, 600));
    addPhoto(doc2, makePhoto('x', 3000, 4000));
    const blanks2 = auditDocument(doc2).filter((v) => v.code === 'BLANK');
    expect(blanks2).toHaveLength(0);
  });

  it('flags small-pictures-in-white-space pages (WHITE + TINY)', () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 4000);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    pages[0].frames.push(makeFrame('f1', photo.id, 252, 341, 100, 100));
    pages[1].frames.push(makeFrame('f2', photo.id, 252, 341, 100, 100));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('WHITE');
    expect(codes).toContain('TINY');
  });

  it('flags one-sided vertical voids', () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 4000);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    // content crammed at the top: top void 20, bottom void ~500
    pages[0].frames.push(makeFrame('f1', photo.id, 77, 20, 450, 260));
    pages[1].frames.push(makeFrame('f2', photo.id, 77, 20, 450, 260));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('VOID');
  });

  it('flags unequal left/right margins', () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 4000);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    // left margin 30, right margin 124
    pages[0].frames.push(makeFrame('f1', photo.id, 30, 91, 450, 600));
    pages[1].frames.push(makeFrame('f2', photo.id, 77, 91, 450, 600));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('MARGINS');
  });

  it('flags facing pages that share no axis', () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 4000);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    pages[0].frames.push(makeFrame('f1', photo.id, 77, 91, 450, 600));
    // different top, bottom and center vs page 1
    pages[1].frames.push(makeFrame('f2', photo.id, 77, 150, 450, 400));
    const codes = auditDocument(doc).map((v) => v.code);
    expect(codes).toContain('AXIS');
  });

  it('flags identical geometry on consecutive spreads', () => {
    const doc = makeDoc();
    addCleanSpread(doc, 'a');
    addCleanSpread(doc, 'b'); // same geometry as spread a
    const repeats = auditDocument(doc).filter((v) => v.code === 'REPEAT');
    expect(repeats).toHaveLength(1);
  });

  it('flags collection mixing only when a location mapping is given', () => {
    const doc = makeDoc();
    const a = makePhoto('a', 3000, 4000, 'kyoto-1.jpg');
    const b = makePhoto('b', 3000, 4000, 'osaka-1.jpg');
    addPhoto(doc, a);
    addPhoto(doc, b);
    const pages = addSpread(doc);
    pages[0].frames.push(makeFrame('f1', a.id, 27, 91, 260, 600));
    pages[0].frames.push(makeFrame('f2', b.id, 297, 91, 260, 600));
    pages[1].frames.push(makeFrame('f3', a.id, 77, 91, 450, 600));

    // without mapping: collectionId is the same for both -> no PURITY
    expect(auditDocument(doc).map((v) => v.code)).not.toContain('PURITY');

    // with mapping: two bins on one page -> PURITY
    const withMap = auditDocument(doc, {
      locations: { 'kyoto-1.jpg': 'kyoto', 'osaka-1.jpg': 'osaka' },
    });
    expect(withMap.map((v) => v.code)).toContain('PURITY');
  });

  it('summarizes violations by code', () => {
    const doc = makeDoc();
    const photo = makePhoto('lowres', 600, 800);
    addPhoto(doc, photo);
    const pages = addSpread(doc);
    pages[0].frames.push(makeFrame('f1', photo.id, 77, 91, 450, 600));
    pages[1].frames.push(makeFrame('f2', photo.id, 77, 91, 450, 600));
    const summary = summarizeViolations(auditDocument(doc));
    expect(summary.DPI).toBeGreaterThan(0);
  });
});

describe('COLS (near-miss column geometry)', () => {
  /** Two stacked columns on one page; widths/tops/bottoms configurable. */
  function addColumnPage(
    doc: PhotobookDocument,
    w1: number,
    w2: number,
    topDelta = 0,
    bottomDelta = 0,
  ): void {
    const pages = addSpread(doc);
    const page = pages[0];
    const mk = (tag: string, x: number, y: number, w: number, h: number) => {
      const photo = makePhoto(`ph-${tag}`, Math.round(w * 4), Math.round(h * 4));
      addPhoto(doc, photo);
      page.frames.push(makeFrame(`fr-${tag}`, photo.id, x, y, w, h));
    };
    // left column: two stacked frames (heights 300 + 340)
    mk('c1a', 43, 50, w1, 300);
    mk('c1b', 43, 50 + 300 + 17, w1, 340 + bottomDelta);
    // right column: two stacked frames with a DIFFERENT height pattern
    // (280 + 360) so the layout reads as columns, not repeated rows;
    // bottoms align exactly when bottomDelta = 0
    mk('c2a', 43 + w1 + 17, 50 + topDelta, w2, 280);
    mk('c2b', 43 + w1 + 17, 50 + topDelta + 280 + 17, w2, 360);
    // facing page: one clean frame so the spread is not blank
    const photo = makePhoto('ph-face', 3000, 4000);
    addPhoto(doc, photo);
    pages[1].frames.push(makeFrame('fr-face', photo.id, 43, 50, 300, 400));
  }

  it('flags near-miss column widths (unequal but not clearly asymmetric)', () => {
    const doc = makeDoc();
    addColumnPage(doc, 311, 191); // 39% relative — clearly asymmetric, no flag
    addColumnPage(doc, 251, 212); // 16% relative — near-miss
    const v = auditDocument(doc).filter((x) => x.code === 'COLS');
    expect(v.length).toBe(1);
    expect(v[0].message).toContain('widths');
  });

  it('flags near-miss column bottoms (2-40 pt apart)', () => {
    const doc = makeDoc();
    addColumnPage(doc, 251, 251, 0, 8); // 8 pt bottom near-miss
    const v = auditDocument(doc).filter((x) => x.code === 'COLS');
    expect(v.some((x) => x.message.includes('bottoms'))).toBe(true);
  });

  it('accepts equal columns with flush tops and bottoms', () => {
    const doc = makeDoc();
    addColumnPage(doc, 251, 251);
    const v = auditDocument(doc).filter((x) => x.code === 'COLS');
    expect(v.length).toBe(0);
  });

  it('accepts a deliberate stagger (bottoms >= 40 pt apart)', () => {
    const doc = makeDoc();
    addColumnPage(doc, 251, 251, 0, 60);
    const v = auditDocument(doc).filter((x) => x.code === 'COLS');
    expect(v.length).toBe(0);
  });
});

describe('TITLE_SIDE (opt-in reading order)', () => {
  function addTitleSpread(doc: PhotobookDocument, titleOnRight: boolean): void {
    const pages = addSpread(doc);
    const photo = makePhoto('ph-t', 3000, 4000);
    addPhoto(doc, photo);
    const imgPage = titleOnRight ? pages[0] : pages[1];
    const textPage = titleOnRight ? pages[1] : pages[0];
    imgPage.frames.push(makeFrame('fr-t', photo.id, 43, 50, 300, 400));
    textPage.frames.push({
      id: 'fr-title',
      type: 'text',
      x: 43,
      y: 43,
      width: 500,
      height: 40,
      rotation: 0,
      zIndex: 0,
      content: {
        type: 'text',
        text: 'Kyoto',
        fontSize: 30,
        fontFamily: 'Lora',
        fontWeight: 'bold',
        color: '#1a1a1a',
        textAlign: 'left',
        verticalAlign: 'top',
      },
    } as unknown as Frame);
  }

  it('flags a title on the right page only when requireTitleLeft is set', () => {
    const doc = makeDoc();
    addTitleSpread(doc, true);
    expect(auditDocument(doc).filter((x) => x.code === 'TITLE_SIDE').length).toBe(0);
    expect(
      auditDocument(doc, { requireTitleLeft: true }).filter((x) => x.code === 'TITLE_SIDE').length,
    ).toBe(1);
  });

  it('accepts a title on the left page', () => {
    const doc = makeDoc();
    addTitleSpread(doc, false);
    expect(
      auditDocument(doc, { requireTitleLeft: true }).filter((x) => x.code === 'TITLE_SIDE').length,
    ).toBe(0);
  });
});

describe('GAPS (multiples of the modal gap)', () => {
  /** One page with two side-by-side frames separated by `gap` pt. */
  function addGapPage(doc: PhotobookDocument, tag: string, gap: number): void {
    const pages = addSpread(doc);
    const mk = (suffix: string, x: number) => {
      const photo = makePhoto(`ph-${tag}-${suffix}`, 3000, 2000);
      addPhoto(doc, photo);
      pages[0].frames.push(makeFrame(`fr-${tag}-${suffix}`, photo.id, x, 100, 200, 133));
    };
    mk('a', 43);
    mk('b', 43 + 200 + gap);
    // facing page: single frame (no gap sample)
    const photo = makePhoto(`ph-${tag}-face`, 3000, 4000);
    addPhoto(doc, photo);
    pages[1].frames.push(makeFrame(`fr-${tag}-face`, photo.id, 43, 100, 300, 400));
  }

  it('accepts a deliberate 2x modal gap', () => {
    const doc = makeDoc();
    addGapPage(doc, 'm1', 17);
    addGapPage(doc, 'm2', 17);
    addGapPage(doc, 'big', 34); // 2x modal — deliberate large gap
    expect(auditDocument(doc).filter((x) => x.code === 'GAPS').length).toBe(0);
  });

  it('flags a gap that is not a multiple of the modal gap', () => {
    const doc = makeDoc();
    addGapPage(doc, 'm1', 17);
    addGapPage(doc, 'm2', 17);
    addGapPage(doc, 'odd', 25); // 1.47x modal — near-miss
    const v = auditDocument(doc).filter((x) => x.code === 'GAPS');
    expect(v.length).toBe(1);
  });
});

describe('TITLE_SIDE (bin-aware)', () => {
  function addBinTitleSpread(doc: PhotobookDocument, leftBin: string, rightBin: string): void {
    const pages = addSpread(doc);
    const mkPhoto = (tag: string, bin: string) => {
      const photo = makePhoto(`ph-${tag}`, 3000, 4000, `${tag}.jpg`);
      (photo as unknown as { collectionId: string }).collectionId = bin;
      addPhoto(doc, photo);
      return photo;
    };
    const left = mkPhoto('left', leftBin);
    pages[0].frames.push(makeFrame('fr-left', left.id, 43, 50, 300, 400));
    const right = mkPhoto('right', rightBin);
    pages[1].frames.push(makeFrame('fr-right', right.id, 43, 200, 300, 400));
    pages[1].frames.push({
      id: 'fr-title',
      type: 'text',
      x: 43,
      y: 43,
      width: 500,
      height: 40,
      rotation: 0,
      zIndex: 0,
      content: {
        type: 'text',
        text: 'Title',
        fontSize: 30,
        fontFamily: 'Lora',
        fontWeight: 'bold',
        color: '#1a1a1a',
        textAlign: 'left',
        verticalAlign: 'top',
      },
    } as unknown as Frame);
  }

  const locations = { 'left.jpg': 'binA', 'right.jpg': 'binA' };

  it('flags title-right when the left page is the same bin (with mapping)', () => {
    const doc = makeDoc();
    addBinTitleSpread(doc, 'binA', 'binA');
    const v = auditDocument(doc, { requireTitleLeft: true, locations }).filter(
      (x) => x.code === 'TITLE_SIDE',
    );
    expect(v.length).toBe(1);
  });

  it('accepts title-right when the left page is a different bin (mid-spread start)', () => {
    const doc = makeDoc();
    addBinTitleSpread(doc, 'binB', 'binA');
    const locs = { 'left.jpg': 'binB', 'right.jpg': 'binA' };
    const v = auditDocument(doc, { requireTitleLeft: true, locations: locs }).filter(
      (x) => x.code === 'TITLE_SIDE',
    );
    expect(v.length).toBe(0);
  });
});

describe('COLS (row-layout artifact)', () => {
  it('does not flag repeated justified rows as near-miss columns', () => {
    const doc = makeDoc();
    const pages = addSpread(doc);
    const page = pages[0];
    // three justified rows; rows 2 and 3 repeat the same frame widths
    const row = (tag: string, y: number, w1: number, w2: number, h: number) => {
      const p1 = makePhoto(`ph-${tag}a`, Math.round(w1 * 4), Math.round(h * 4));
      const p2 = makePhoto(`ph-${tag}b`, Math.round(w2 * 4), Math.round(h * 4));
      addPhoto(doc, p1);
      addPhoto(doc, p2);
      page.frames.push(makeFrame(`fr-${tag}a`, p1.id, 43, y, w1, h));
      page.frames.push(makeFrame(`fr-${tag}b`, p2.id, 43 + w1 + 17, y, w2, h));
    };
    row('r1', 60, 149, 353, 265);
    row('r2', 360, 236, 266, 177);
    row('r3', 560, 236, 266, 177); // repeated widths — row artifact, not columns
    const face = makePhoto('ph-face2', 3000, 4000);
    addPhoto(doc, face);
    pages[1].frames.push(makeFrame('fr-face2', face.id, 43, 60, 300, 400));
    const v = auditDocument(doc).filter((x) => x.code === 'COLS');
    expect(v.length).toBe(0);
  });
});

describe('spread-level frames (Spread.frames)', () => {
  it('audits a cross-gutter panorama as ONE clean frame — no false per-page flags', () => {
    const doc = makeDoc();
    // Landscape photo whose aspect matches the full-spread frame
    // (2*604 x 782 -> ar 1.545): zero crop, orientation match, ~276 dpi
    // (above the 240 pano target).
    const photo = makePhoto('pano', 4640, 3000);
    addPhoto(doc, photo);
    addSpread(doc);
    const spread = doc.spreads[doc.spreads.length - 1];
    // One spread frame spanning both pages; pages carry NO page frames.
    spread.frames = [makeFrame('pano-f', photo.id, 0, 0, 2 * PW, PH)];
    expect(auditDocument(doc)).toEqual([]);
  });

  it('flags ORIENT when a portrait photo sits in a landscape spread frame', () => {
    const doc = makeDoc();
    const photo = makePhoto('portrait', 3000, 4000); // ar 0.75
    addPhoto(doc, photo);
    addSpread(doc);
    const spread = doc.spreads[doc.spreads.length - 1];
    spread.frames = [makeFrame('f', photo.id, 0, 0, 2 * PW, PH)];
    const v = auditDocument(doc).filter((x) => x.code === 'ORIENT');
    expect(v.length).toBe(1);
    expect(v[0].page).toBe(spread.pages[0].number);
  });

  it('flags CROP above the cap for a spread frame (honest evaluation, no pano exemption)', () => {
    const doc = makeDoc();
    const photo = makePhoto('wide', 6000, 3000); // ar 2.0 vs frame ar 1.545 -> ~23% crop
    addPhoto(doc, photo);
    addSpread(doc);
    const spread = doc.spreads[doc.spreads.length - 1];
    spread.frames = [makeFrame('f', photo.id, 0, 0, 2 * PW, PH)];
    const codes = auditDocument(doc).map((x) => x.code);
    expect(codes).toContain('CROP');
    expect(codes).not.toContain('ORIENT'); // both landscape
    expect(codes).not.toContain('DPI'); // ~276 dpi >= 240 pano target
  });

  it('uses the pano dpi threshold for wide spread frames, 300 for narrow ones', () => {
    const doc = makeDoc();
    // Spread A: full-spread frame, photo at ~276 dpi — passes the 240 pano bar.
    const photoA = makePhoto('panoA', 4640, 3000);
    addPhoto(doc, photoA);
    addSpread(doc);
    const spreadA = doc.spreads[doc.spreads.length - 1];
    spreadA.frames = [makeFrame('fA', photoA.id, 0, 0, 2 * PW, PH)];
    // Spread B: narrow spread frame (<= 1.5 page widths -> NOT a pano), photo
    // at ~270 dpi — fails the regular 300 bar.
    const photoB = makePhoto('panoB', 3000, 2932); // ar ~1.023 = frame ar
    addPhoto(doc, photoB);
    addSpread(doc);
    const spreadB = doc.spreads[doc.spreads.length - 1];
    spreadB.frames = [makeFrame('fB', photoB.id, 100, 0, 800, PH)];
    const dpi = auditDocument(doc).filter((x) => x.code === 'DPI');
    expect(dpi.length).toBe(1);
    expect(dpi[0].page).toBe(spreadB.pages[0].number);
    expect(dpi[0].message).toContain('300');
  });

  it('does not flag BLANK for a page covered only by a spread frame', () => {
    const doc = makeDoc();
    const photo = makePhoto('half', 3000, 3000);
    addPhoto(doc, photo);
    addSpread(doc);
    const spread = doc.spreads[doc.spreads.length - 1];
    // Covers only the LEFT page (x 0..PW); the right page stays empty.
    spread.frames = [makeFrame('f', photo.id, 0, 0, PW, PH)];
    const blank = auditDocument(doc).filter((x) => x.code === 'BLANK');
    // Right page (number 2) is genuinely empty -> flagged; left page (number
    // 1) is covered by the spread frame -> not flagged (and page 1 is exempt
    // anyway).
    expect(blank.map((b) => b.page)).toEqual([spread.pages[1].number]);
  });

  it('flags TINY spread frames against the spread area', () => {
    const doc = makeDoc();
    const photo = makePhoto('big', 3000, 3000);
    addPhoto(doc, photo);
    addSpread(doc);
    const spread = doc.spreads[doc.spreads.length - 1];
    spread.frames = [makeFrame('f', photo.id, 100, 100, 100, 100)];
    const codes = auditDocument(doc).map((x) => x.code);
    expect(codes).toContain('TINY');
  });
});
