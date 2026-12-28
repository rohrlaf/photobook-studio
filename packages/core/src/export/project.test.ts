import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Frame } from '@photobook/types';
import { createDocument } from '../document/index.js';
import { insertSpread } from '../document/spreads.js';
import { saveProject, loadProject } from './index.js';

function makeSpreadFrame(id: string, photoId: string): Frame {
  return {
    id,
    type: 'image',
    x: 0,
    y: 0,
    width: 1207.56, // 2 * 603.78 — full spread width
    height: 782.36,
    rotation: 0,
    zIndex: 0,
    content: { type: 'image', photoId, fit: 'fill' },
  };
}

describe('project file round-trip — spread-level frames', () => {
  it('preserves Spread.frames through saveProject/loadProject', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-project-test-'));
    try {
      const doc = createDocument({ title: 'Round-trip' });
      doc.collections.push({
        id: 'c1',
        name: 'Test',
        path: 'photos',
        photos: [
          {
            id: 'p1',
            path: 'photos/p1.jpg',
            filename: 'p1.jpg',
            width: 4640,
            height: 3000,
            aspectRatio: 4640 / 3000,
            collectionId: 'c1',
            placements: [],
          },
        ],
      });
      insertSpread(doc, 1);
      const spread = doc.spreads[1];
      spread.frames = [makeSpreadFrame('sf1', 'p1')];

      await saveProject(dir, doc);
      const loaded = await loadProject(dir);

      const loadedSpread = loaded.spreads.find((s) => s.id === spread.id);
      expect(loadedSpread?.frames).toEqual(spread.frames);
      // Page frames untouched.
      expect(loadedSpread?.pages.map((p) => p.frames)).toEqual([[], []]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads old files unchanged (no spread frames -> undefined)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-project-test-'));
    try {
      const doc = createDocument({ title: 'Old file' });
      insertSpread(doc, 1);
      await saveProject(dir, doc);
      const loaded = await loadProject(dir);
      for (const s of loaded.spreads) {
        expect(s.frames).toBeUndefined();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
