import { describe, it, expect } from 'vitest';
import { canonicalGeometryString, geometryHash, sha256Hex } from './index.js';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The PRE-spread-frames canonical entry format — pinned here so the compat
 *  test fails if the legacy serialization ever changes. */
function legacyEntry(f: any) {
  return [
    f.type,
    f.content?.photoId ?? f.content?.text ?? null,
    r2(f.x),
    r2(f.y),
    r2(f.width),
    r2(f.height),
    f.rotation ?? 0,
    f.zIndex ?? 0,
    f.content?.fit ?? null,
    f.content?.contentScale ?? null,
    f.content?.offsetX ?? null,
    f.content?.offsetY ?? null,
  ];
}

const pageFrame = {
  type: 'image',
  x: 77,
  y: 91,
  width: 450,
  height: 600,
  rotation: 0,
  zIndex: 0,
  content: { type: 'image', photoId: 'p1', fit: 'fill' },
};

const spreadFrame = {
  type: 'image',
  x: 0,
  y: 0,
  width: 1208,
  height: 782,
  rotation: 0,
  zIndex: 0,
  content: { type: 'image', photoId: 'p2', fit: 'fill' },
};

describe('canonicalGeometryString — spread-level frames', () => {
  it('is byte-identical to the legacy format for spreads without spread frames', () => {
    const spread = { pages: [{ frames: [pageFrame] }, { frames: [] }] };
    const expected = JSON.stringify(spread.pages.map((p) => p.frames.map(legacyEntry)));
    expect(canonicalGeometryString(spread)).toBe(expected);
  });

  it('appends spread frames under a spreadFrames key when present', () => {
    const spread = { pages: [{ frames: [pageFrame] }, { frames: [] }], frames: [spreadFrame] };
    const parsed = JSON.parse(canonicalGeometryString(spread));
    expect(parsed.pages).toEqual([[legacyEntry(pageFrame)], []]);
    expect(parsed.spreadFrames).toEqual([legacyEntry(spreadFrame)]);
  });

  it('keeps geometryHash stable for existing reviewed spreads (no false conflicts)', async () => {
    const spread = { pages: [{ frames: [pageFrame] }, { frames: [pageFrame] }] };
    const legacyString = JSON.stringify(spread.pages.map((p) => p.frames.map(legacyEntry)));
    expect(await geometryHash(spread)).toBe(await sha256Hex(legacyString));
  });

  it('changes the hash when a spread frame is added (geometry did change)', async () => {
    const without = { pages: [{ frames: [pageFrame] }, { frames: [] }] };
    const withSpread = { ...without, frames: [spreadFrame] };
    expect(await geometryHash(withSpread)).not.toBe(await geometryHash(without));
  });
});
