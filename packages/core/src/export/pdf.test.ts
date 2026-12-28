import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import {
  exportPdf,
  computeFrameExtension,
  sanitizeFilename,
  resolveBundledFont,
  hexToRgb,
} from './pdf.js';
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
      frame,
      TRIM_W,
      TRIM_H,
      { left: true, right: false, top: true, bottom: true },
      BLEED,
      OVERHANG,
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
      frame,
      TRIM_W,
      TRIM_H,
      { left: false, right: true, top: true, bottom: true },
      BLEED,
      OVERHANG,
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
      frame,
      spineW,
      TRIM_H,
      { left: false, right: false, top: true, bottom: true },
      BLEED,
      OVERHANG,
    );
    expect(ext.extL).toBe(0);
    expect(ext.extR).toBe(0);
    expect(ext.extT).toBe(BLEED + COVER_OVERHANG_PT);
    expect(ext.extB).toBe(BLEED + COVER_OVERHANG_PT);
  });

  it('leaves frames that touch no panel edge unchanged', () => {
    const frame = { x: 60, y: 240, width: 483, height: 78 };
    const ext = computeFrameExtension(
      frame,
      TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
      OVERHANG,
    );
    expect(ext).toEqual({ extL: 0, extR: 0, extT: 0, extB: 0 });
  });

  it('extends interior solo pages on all four cut edges by bleed only', () => {
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame,
      TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
    );
    expect(ext).toEqual({ extL: BLEED, extR: BLEED, extT: BLEED, extB: BLEED });
  });

  it('returns zeros when bleed is disabled and no overhang applies', () => {
    const frame = { x: 0, y: 0, width: TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame,
      TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      0,
    );
    expect(ext).toEqual({ extL: 0, extR: 0, extT: 0, extB: 0 });
  });

  it('tolerates 1pt of inset before deciding a frame touches an edge', () => {
    const frame = { x: 0.5, y: 0.5, width: TRIM_W - 1, height: TRIM_H - 1 };
    const ext = computeFrameExtension(
      frame,
      TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
      OVERHANG,
    );
    expect(ext.extT).toBe(BLEED + COVER_OVERHANG_PT);
    expect(ext.extB).toBe(BLEED + COVER_OVERHANG_PT);
  });
});

describe('exportPdf cover geometry', () => {
  it('produces a cover page that includes bleed and the board overhang', async () => {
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
        meta: {
          title: 'Test Book',
          created: new Date().toISOString(),
          modified: new Date().toISOString(),
        },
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
  }, 30000);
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

describe('resolveBundledFont', () => {
  it('maps the editor font stacks to bundled OFL files', () => {
    expect(resolveBundledFont('Lora, Georgia, serif', 'bold')).toEqual({
      file: 'Lora-Bold.ttf',
      family: 'Lora',
      weight: 700,
    });
    expect(resolveBundledFont('Lora, Georgia, serif', 'normal')?.file).toBe('Lora-Regular.ttf');
    // Lora ships no 300 weight — nearest available is 400
    expect(resolveBundledFont('Lora, Georgia, serif', '300')?.file).toBe('Lora-Regular.ttf');
    expect(resolveBundledFont('Inter, Helvetica Neue, sans-serif', '300')).toEqual({
      file: 'Inter-Light.ttf',
      family: 'Inter',
      weight: 300,
    });
    expect(resolveBundledFont('Inter, sans-serif', 'bold')?.file).toBe('Inter-Bold.ttf');
    expect(resolveBundledFont('Inter, sans-serif', 500)?.file).toBe('Inter-Regular.ttf');
  });

  it('returns null for unbundled families (caller falls back to raster)', () => {
    expect(resolveBundledFont('Comic Sans MS', 'bold')).toBeNull();
    expect(resolveBundledFont(undefined, 'bold')).toBeNull();
    expect(resolveBundledFont('', undefined)).toBeNull();
  });
});

describe('hexToRgb', () => {
  it('parses full and short hex, defaulting to the book ink color', () => {
    expect(hexToRgb('#1a1a1a')).toEqual({
      red: 26 / 255,
      green: 26 / 255,
      blue: 26 / 255,
      type: 'RGB',
    });
    expect(hexToRgb('#fff')).toEqual({ red: 1, green: 1, blue: 1, type: 'RGB' });
    expect(hexToRgb(undefined)).toEqual(hexToRgb('#1a1a1a'));
  });
});

describe('exportPdf vector text', () => {
  // Minimal doc: one content page with a Lora title, an Inter date line, a
  // rotated (270) spine-style text, and an unbundled-family frame that must
  // fall back to raster without failing the export.
  const makeDoc = () =>
    ({
      version: '1.0',
      meta: { title: 'Vector Text Test', created: '', modified: '' },
      page: { width: 300, height: 400, bleed: BLEED, facingPages: true },
      hasCover: true,
      spineWidth: 41,
      collections: [],
      spreads: [
        {
          id: 'spread-cover',
          type: 'cover',
          pages: [
            { id: 'page-back', number: 0, frames: [] },
            {
              id: 'page-spine',
              number: -1,
              frames: [
                {
                  id: 'f-spine',
                  type: 'text',
                  x: 10,
                  y: 300,
                  width: 90,
                  height: 26,
                  rotation: 270,
                  zIndex: 1,
                  content: {
                    type: 'text',
                    text: 'Japan',
                    fontSize: 16,
                    fontFamily: 'Lora, Georgia, serif',
                    fontWeight: 'bold',
                    color: '#1a1a1a',
                    textAlign: 'center',
                  },
                },
              ],
            },
            { id: 'page-front', number: -2, frames: [] },
          ],
        },
        {
          id: 'spread-1',
          type: 'content',
          pages: [
            {
              id: 'page-1',
              number: 1,
              frames: [
                {
                  id: 'f-title',
                  type: 'text',
                  x: 42,
                  y: 42,
                  width: 200,
                  height: 56,
                  rotation: 0,
                  zIndex: 1,
                  content: {
                    type: 'text',
                    text: 'Japan',
                    fontSize: 42,
                    fontFamily: 'Lora, Georgia, serif',
                    fontWeight: 'bold',
                    color: '#1a1a1a',
                    textAlign: 'left',
                  },
                },
                {
                  id: 'f-date',
                  type: 'text',
                  x: 42,
                  y: 106,
                  width: 200,
                  height: 26,
                  rotation: 0,
                  zIndex: 1,
                  content: {
                    type: 'text',
                    text: 'February – March 2025',
                    fontSize: 16,
                    fontFamily: 'Inter, Helvetica Neue, sans-serif',
                    fontWeight: '300',
                    color: '#1a1a1a',
                    textAlign: 'left',
                  },
                },
                {
                  id: 'f-unknown',
                  type: 'text',
                  x: 42,
                  y: 140,
                  width: 200,
                  height: 26,
                  rotation: 0,
                  zIndex: 1,
                  content: {
                    type: 'text',
                    text: 'Unknown family fallback',
                    fontSize: 12,
                    fontFamily: 'Comic Sans MS',
                    fontWeight: 'normal',
                    color: '#1a1a1a',
                    textAlign: 'left',
                  },
                },
              ],
            },
          ],
        },
      ],
      resources: { fonts: [], colors: [], paragraphStyles: [], characterStyles: [] },
      components: [],
    }) as unknown as PhotobookDocument;

  const countEmbeddedFonts = async (file: string): Promise<number> => {
    const pdf = await PDFDocument.load(fs.readFileSync(file));
    let n = 0;
    for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      if (obj.get(PDFName.of('Type')) !== PDFName.of('Font')) continue;
      const desc = pdf.context.lookup(obj.get(PDFName.of('FontDescriptor')));
      if (desc instanceof PDFDict && desc.get(PDFName.of('FontFile2'))) n++;
    }
    return n;
  };

  it('embeds font subsets for bundled families (vector text)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-vector-test-'));
    try {
      const result = await exportPdf(dir, makeDoc(), { outputDir: dir });
      expect(result.warnings.filter((w) => w.includes('failed to render'))).toEqual([]);
      // Lora-Bold (title + spine) and Inter-Light (date) embedded as subsets;
      // the Comic Sans frame fell back to raster without failing.
      expect(await countEmbeddedFonts(result.innerPath)).toBe(2);
      expect(await countEmbeddedFonts(result.coverPath)).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  it("textMode 'raster' embeds no fonts (legacy path still works)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-raster-test-'));
    try {
      const result = await exportPdf(dir, makeDoc(), { outputDir: dir, textMode: 'raster' });
      expect(result.warnings.filter((w) => w.includes('failed to render'))).toEqual([]);
      expect(await countEmbeddedFonts(result.innerPath)).toBe(0);
      expect(await countEmbeddedFonts(result.coverPath)).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});

describe('exportPdf transparent PNG flatten', () => {
  it('flattens alpha onto page white instead of black (JPEG has no alpha)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-alpha-test-'));
    try {
      // Transparent PNG: fully transparent except a beige center square
      const pngPath = path.join(dir, 'map.png');
      await sharp({
        create: {
          width: 200,
          height: 200,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .composite([
          {
            input: await sharp({
              create: {
                width: 100,
                height: 100,
                channels: 3,
                background: { r: 233, g: 228, b: 216 },
              },
            })
              .png()
              .toBuffer(),
            left: 50,
            top: 50,
          },
        ])
        .png()
        .toFile(pngPath);

      const doc = {
        version: '1.0',
        meta: { title: 'Alpha Test', created: '', modified: '' },
        page: { width: 300, height: 400, bleed: BLEED, facingPages: true },
        hasCover: true,
        spineWidth: 41,
        collections: [
          {
            id: 'c1',
            name: 'Test',
            path: '.',
            photos: [
              {
                id: 'p1',
                path: 'map.png',
                filename: 'map.png',
                width: 200,
                height: 200,
                aspectRatio: 1,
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
              { id: 'page-back', number: 0, frames: [] },
              { id: 'page-spine', number: -1, frames: [] },
              { id: 'page-front', number: -2, frames: [] },
            ],
          },
          {
            id: 'spread-1',
            type: 'content',
            pages: [
              {
                id: 'page-1',
                number: 1,
                frames: [
                  {
                    id: 'f1',
                    type: 'image',
                    x: 42,
                    y: 42,
                    width: 200,
                    height: 200,
                    rotation: 0,
                    zIndex: 1,
                    content: { type: 'image', photoId: 'p1', fit: 'fill' },
                  },
                ],
              },
            ],
          },
        ],
        resources: { fonts: [], colors: [], paragraphStyles: [], characterStyles: [] },
        components: [],
      } as unknown as PhotobookDocument;

      const result = await exportPdf(dir, doc, { outputDir: dir });
      expect(result.warnings.filter((w) => w.includes('failed'))).toEqual([]);

      // Find the embedded JPEG (DCTDecode image stream) and check that a
      // previously-transparent corner pixel decoded as WHITE, not black.
      const pdf = await PDFDocument.load(fs.readFileSync(result.innerPath));
      let jpg: Uint8Array | null = null;
      for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
        const dict = (obj as any).dict;
        if (dict instanceof PDFDict && dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
          jpg = (obj as any).getContents?.() ?? (obj as any).contents;
          break;
        }
      }
      expect(jpg).toBeTruthy();
      const meta = await sharp(Buffer.from(jpg!)).metadata();
      expect(meta.format).toBe('jpeg');
      const { data, info } = await sharp(Buffer.from(jpg!))
        .raw()
        .toBuffer({ resolveWithObject: true });
      // Corner pixel (previously fully transparent) must be near-white
      const corner = [data[0], data[1], data[2]];
      expect(corner[0]).toBeGreaterThan(240);
      expect(corner[1]).toBeGreaterThan(240);
      expect(corner[2]).toBeGreaterThan(240);
      // Center pixel (the beige square) must stay beige
      const cx = Math.floor(info.width / 2);
      const cy = Math.floor(info.height / 2);
      const idx = (cy * info.width + cx) * info.channels;
      expect(data[idx]).toBeGreaterThan(200); // beige ~233
      expect(data[idx + 2]).toBeLessThan(230); // blue channel lower than red
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});

describe('computeFrameExtension — spread coordinates', () => {
  it('extends a full-spread frame at the outer cut edges only', () => {
    const frame = { x: 0, y: 0, width: 2 * TRIM_W, height: TRIM_H };
    const ext = computeFrameExtension(
      frame,
      2 * TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
    );
    expect(ext).toEqual({ extL: BLEED, extR: BLEED, extT: BLEED, extB: BLEED });
  });

  it('never extends a frame crossing the gutter — the gutter is a fold, not a cut', () => {
    const frame = { x: TRIM_W - 100, y: 100, width: 200, height: 200 };
    const ext = computeFrameExtension(
      frame,
      2 * TRIM_W,
      TRIM_H,
      { left: true, right: true, top: true, bottom: true },
      BLEED,
    );
    expect(ext).toEqual({ extL: 0, extR: 0, extT: 0, extB: 0 });
  });
});

describe('exportPdf spread-level frames', () => {
  const TRIM_W2 = 300;
  const TRIM_H2 = 400;

  async function makeProjectDir(): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-spreadframe-test-'));
    const photosDir = path.join(dir, 'photos');
    fs.mkdirSync(photosDir, { recursive: true });
    // 3000x2000 (ar 1.5) — exact fit for a 600x400pt full-spread frame at 360 dpi
    await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: { r: 90, g: 120, b: 160 } },
    })
      .jpeg()
      .toFile(path.join(photosDir, 'pano.jpg'));
    return dir;
  }

  function makeDoc(): PhotobookDocument {
    return {
      version: '1.0',
      meta: {
        title: 'Spread Frame Test',
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
      },
      page: { width: TRIM_W2, height: TRIM_H2, bleed: BLEED, facingPages: true },
      hasCover: true,
      spineWidth: 41,
      collections: [
        {
          id: 'c1',
          name: 'Test',
          path: 'photos',
          photos: [
            {
              id: 'p1',
              path: 'photos/pano.jpg',
              filename: 'pano.jpg',
              width: 3000,
              height: 2000,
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
          pages: [{ id: 'page-back', number: 0, frames: [] }],
        },
        {
          id: 'spread-1',
          pages: [
            { id: 'page-1', number: 1, frames: [] },
            { id: 'page-2', number: 2, frames: [] },
          ],
          // ONE spread frame across the gutter — no page frames at all.
          frames: [
            {
              id: 'sf1',
              type: 'image',
              x: 0,
              y: 0,
              width: 2 * TRIM_W2,
              height: TRIM_H2,
              rotation: 0,
              zIndex: 0,
              content: { type: 'image', photoId: 'p1', fit: 'fill' },
            },
          ],
        },
      ],
    } as unknown as PhotobookDocument;
  }

  it('renders the spread frame as one continuous image in spreads mode', async () => {
    const dir = await makeProjectDir();
    try {
      const result = await exportPdf(dir, makeDoc(), { outputDir: dir, spreads: true });
      expect(result.warnings).toEqual([]);
      const pdf = await PDFDocument.load(fs.readFileSync(result.innerPath));
      expect(pdf.getPageCount()).toBe(1);
      const size = pdf.getPage(0).getSize();
      expect(size.width).toBeCloseTo(2 * TRIM_W2 + 2 * BLEED, 1);
      expect(size.height).toBeCloseTo(TRIM_H2 + 2 * BLEED, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders each page its own clipped portion in single-page mode', async () => {
    const dir = await makeProjectDir();
    try {
      const result = await exportPdf(dir, makeDoc(), { outputDir: dir });
      expect(result.warnings).toEqual([]);
      const pdf = await PDFDocument.load(fs.readFileSync(result.innerPath));
      expect(pdf.getPageCount()).toBe(2);
      for (let i = 0; i < 2; i++) {
        const size = pdf.getPage(i).getSize();
        expect(size.width).toBeCloseTo(TRIM_W2 + 2 * BLEED, 1);
        expect(size.height).toBeCloseTo(TRIM_H2 + 2 * BLEED, 1);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
