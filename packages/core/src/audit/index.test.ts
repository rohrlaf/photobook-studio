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
