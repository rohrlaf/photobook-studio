import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { exportPdf, computeFrameExtension, sanitizeFilename } from './pdf.js';
import { COVER_OVERHANG_PT } from '../document/cover.js';
import type { PhotobookDocument } from '@photobook/types';

const BLEED = 8.5;
const TRIM_W = 603.78;
const TRIM_H = 782.36;
const OVERHANG = { top: COVER_OVERHANG_PT, bottom: COVER_OVERHANG_PT };

describe('computeFrameExtension', () => {
  it('extends a full-panel back cover photo through bleed + overhang on cut edges', () => {
    // Back cover (page 0): cut on the left, fold on the right (spine side)
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: true, right: false, top: true, bottom: true },
      BLEED, OVERHANG,
    );
    expect(ext).toEqual({
      extL: BLEED,
      extR: 0,
      extT: BLEED + COVER_OVERHANG_PT,
      extB: BLEED + COVER_OVERHANG_PT,
    });
  });

  it('extends a full-panel front cover photo on the right cut edge only', () => {
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: false, right: true, top: true, bottom: true },
      BLEED, OVERHANG,
    );
    expect(ext).toEqual({
      extL: 0,
      extR: BLEED,
      extT: BLEED + COVER_OVERHANG_PT,
      extB: BLEED + COVER_OVERHANG_PT,
    });
  });

  it('never extends spine panel side edges — folds, not cuts', () => {
    const spineW = 41;
    const frame = { x: 0, y: 0, width: spineW, height: TRIM_H };
    const ext = computeFrameExtension(
      frame, spineW, TRIM_H,
      { left: false, right: false, top: true, bottom: true },
      BLEED, OVERHANG,
    );
    expect(ext.extL).toBe(0);
    expect(ext.extR).toBe(0);
    expect(ext.extT).toBe(BLEED + COVER_OVERHANG_PT);
    expect(ext.extB).toBe(BLEED + COVER_OVERHANG_PT);
  });

  it('leaves frames that touch no panel edge unchanged', () => {
    const frame = { x: 60, y: 240, width: 483, height: 78 };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED, OVERHANG,
    );
    expect(ext).toEqual({ extL: 0, extR: 0, extT: 0, extB: 0 });
  });

  it('extends interior solo pages on all four cut edges by bleed only', () => {
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
    );
    expect(ext).toEqual({ extL: BLEED, extR: BLEED, extT: BLEED, extB: BLEED });
  });

  it('returns zeros when bleed is disabled and no overhang applies', () => {
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      0,
    );
    expect(ext).toEqual({ extL: 0, extR: 0, extT: 0, extB: 0 });
  });

  it('tolerates 1pt of inset before deciding a frame touches an edge', () => {
    const frame = { x: 0.5, y: 0.5, width: TRIM_W - 1, height: TRIM_H - 1 };
    const ext = computeFrameExtension(
      frame, TRIM_W, TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED, OVERHANG,
    );
    expect(ext.extT).toBe(BLEED + COVER_OVERHANG_PT);
    expect(ext.extB).toBe(BLEED + COVER_OVERHANG_PT);
  });
});

describe('exportPdf cover geometry', () => {
  it(
    'produces a cover page that includes bleed and the board overhang',
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-export-test-'));
      try {
        // Tiny synthetic photo so the export has something to embed
        const photosDir = path.join(dir, 'photos');
        fs.mkdirSync(photosDir, { recursive: true });
        await sharp({
          create: { width: 1200, height: 800, channels: 3, background: { r: 90, g: 120, b: 160 } },
        })
          .jpeg()
          .toFile(path.join(photosDir, 'test.jpg'));

        const trimW = 300;
        const trimH = 400;
        const spineW = 41;
        const doc = {
          version: '1.0',
          meta: { title: 'Test Book', created: new Date().toISOString(), modified: new Date().toISOString() },
          page: { width: trimW, height: trimH, bleed: BLEED, facingPages: true },
          hasCover: true,
          spineWidth: spineW,
          collections: [
            {
              id: 'c1',
              name: 'Test',
              path: 'photos',
              photos: [
                {
                  id: 'p1',
                  path: 'photos/test.jpg',
                  filename: 'test.jpg',
                  width: 1200,
                  height: 800,
                  aspectRatio: 1.5,
                  collectionId: 'c1',
                  placements: [],
                },
              ],
            },
          ],
          spreads: [
            {
              id: 'spread-cover',
              type: 'cover',
              pages: [
                {
                  id: 'page-back',
                  number: 0,
                  frames: [
                    {
                      id: 'f1',
                      type: 'image',
                      x: 0,
                      y: 0,
                      width: trimW,
                      height: trimH,
                      rotation: 0,
                      zIndex: 1,
                      content: { type: 'image', photoId: 'p1', fit: 'fill' },
                    },
                  ],
                },
                { id: 'page-spine', number: -1, frames: [] },
                { id: 'page-front', number: -2, frames: [] },
              ],
            },
            {
              id: 'spread-1',
              type: 'content',
              pages: [{ id: 'page-1', number: 1, frames: [] }],
            },
          ],
          resources: { fonts: [], colors: [], paragraphStyles: [], characterStyles: [] },
          components: [],
        } as unknown as PhotobookDocument;

        const result = await exportPdf(dir, doc, { outputDir: dir });

        // Inner pages: trim + bleed on all sides, no overhang
        const inner = await PDFDocument.load(fs.readFileSync(result.innerPath));
        const innerSize = inner.getPage(0).getSize();
        expect(innerSize.width).toBeCloseTo(trimW + 2 * BLEED, 1);
        expect(innerSize.height).toBeCloseTo(trimH + 2 * BLEED, 1);

        // Cover: wrap-around width plus bleed, height plus bleed AND the
        // board overhang top and bottom (Saal cover model)
        const cover = await PDFDocument.load(fs.readFileSync(result.coverPath));
        expect(cover.getPageCount()).toBe(1);
        const coverSize = cover.getPage(0).getSize();
        expect(coverSize.width).toBeCloseTo(2 * trimW + spineW + 2 * BLEED, 1);
        expect(coverSize.height).toBeCloseTo(trimH + 2 * BLEED + 2 * COVER_OVERHANG_PT, 1);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    30000,
  );
});

describe('sanitizeFilename', () => {
  it('collapses invalid runs to a single dash and trims edge dashes', () => {
    expect(sanitizeFilename('My Book!!')).toBe('My-Book');
    expect(sanitizeFilename('japan/a4: 2026')).toBe('japan-a4-2026');
    expect(sanitizeFilename('--x--')).toBe('x');
    expect(sanitizeFilename('a-!-b')).toBe('a---b');
    expect(sanitizeFilename('a--!!--b')).toBe('a-----b');
  });

  it('falls back to photobook for empty or fully-invalid titles', () => {
    expect(sanitizeFilename('')).toBe('photobook');
    expect(sanitizeFilename('---')).toBe('photobook');
    expect(sanitizeFilename('***')).toBe('photobook');
  });

  it('handles unicode and emoji like the original regex did', () => {
    expect(sanitizeFilename('Ünïcödé🎉emoji')).toBe('n-c-d-emoji');
  });

  it('is linear on dash-heavy input (ReDoS regression)', () => {
    const dashHeavy = 'a' + '-'.repeat(100000) + 'b';
    const start = performance.now();
    expect(sanitizeFilename(dashHeavy)).toBe('a' + '-'.repeat(100000) + 'b');
    expect(performance.now() - start).toBeLessThan(500);
  });
});
