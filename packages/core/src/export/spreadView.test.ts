import { describe, it, expect } from 'vitest';
import type { PhotobookDocument, Photo, Frame } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import { buildSpreadViewData } from './spreadView.js';

const PW = 604;
const PH = 782;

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
  const doc = createDocument({ title: 'SpreadView test', pageWidth: PW, pageHeight: PH });
  doc.collections.push({ id: 'c1', name: 'Test', path: 'photos', photos: [] });
  return doc;
}

const resolveImage = async (photo: Photo) => `https://example.com/${photo.id}.jpg`;

describe('buildSpreadViewData — spread-level frames', () => {
  it('includes spread frames normalized against the FULL ROW width', async () => {
    const doc = makeDoc();
    const photo = makePhoto('pano', 4640, 3000);
    doc.collections[0].photos.push(photo);
    insertSpread(doc, 1);
    const spread = doc.spreads[1];
    // Page frame (panel-local normalization) + spread frame (row-local).
    spread.pages[0].frames.push(makeFrame('pf', photo.id, 0, 0, PW, PH));
    spread.frames = [makeFrame('sf', photo.id, 0, 0, 2 * PW, PH)];

    const data = await buildSpreadViewData(doc, spread, resolveImage);

    expect(data.spreadFrames).toBeDefined();
    expect(data.spreadFrames!.length).toBe(1);
    const sf = data.spreadFrames![0];
    // Full-row frame: x 0%, w 100% of the ROW (2 pages), not 200% of a page.
    expect(sf.x).toBe(0);
    expect(sf.w).toBe(100);
    expect(sf.y).toBe(0);
    expect(sf.h).toBe(100);
    expect(sf.type).toBe('image');
    expect(sf.src).toBe('https://example.com/pano.jpg');
    // Shared geometry math applies to spread frames too (one continuous crop).
    expect(sf.geo).not.toBeNull();

    // Page frames keep their panel-local normalization.
    const pf = data.pages[0].frames[0];
    expect(pf.w).toBe(100); // full PAGE width
    expect(pf.x).toBe(0);
  });

  it('normalizes a half-spread frame against the row width', async () => {
    const doc = makeDoc();
    const photo = makePhoto('half', 3000, 3000);
    doc.collections[0].photos.push(photo);
    insertSpread(doc, 1);
    const spread = doc.spreads[1];
    // Frame covering only the right page: spread x = PW..2*PW.
    spread.frames = [makeFrame('sf', photo.id, PW, 0, PW, PH)];

    const data = await buildSpreadViewData(doc, spread, resolveImage);
    const sf = data.spreadFrames![0];
    expect(sf.x).toBe(50);
    expect(sf.w).toBe(50);
  });

  it('omits spreadFrames for spreads without spread-level frames (back-compat)', async () => {
    const doc = makeDoc();
    const photo = makePhoto('p', 3000, 4000);
    doc.collections[0].photos.push(photo);
    insertSpread(doc, 1);
    const spread = doc.spreads[1];
    spread.pages[0].frames.push(makeFrame('pf', photo.id, 77, 91, 450, 600));

    const data = await buildSpreadViewData(doc, spread, resolveImage);
    expect(data.spreadFrames).toBeUndefined();
    expect(data.pages[0].frames.length).toBe(1);
    expect(data.pages[1].frames.length).toBe(0);
  });
});
