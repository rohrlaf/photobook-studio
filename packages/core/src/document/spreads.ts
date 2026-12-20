import { v4 as uuid } from 'uuid';
import type { PhotobookDocument, Page } from '@photobook/types';
import {
  renumberContentPages,
  reindexPlacements,
  countContentPages,
  calculateSpineWidth,
} from './cover.js';

// ============================================================================
// Spread Management (reorder / insert)
// ============================================================================
//
// Spread indices are absolute (as shown in the UI sidebar): the cover spread
// sits at index 0 when present. The cover is pinned — it can neither be moved
// nor moved above. All operations renumber content pages and reindex photo
// placements afterwards.

function minContentIndex(doc: PhotobookDocument): number {
  return doc.spreads[0]?.type === 'cover' ? 1 : 0;
}

function afterStructuralChange(doc: PhotobookDocument): void {
  renumberContentPages(doc);
  reindexPlacements(doc);
  if (doc.hasCover) doc.spineWidth = calculateSpineWidth(countContentPages(doc));
}

/**
 * Move a content spread to a new absolute index. The cover spread (index 0)
 * cannot be moved, and no content spread can be moved above it.
 */
export function moveSpread(
  doc: PhotobookDocument,
  fromIndex: number,
  toIndex: number,
): { moved: boolean; from: number; to: number } {
  const min = minContentIndex(doc);
  if (fromIndex < min || fromIndex >= doc.spreads.length) {
    throw new Error(
      fromIndex === 0 && min === 1
        ? 'The cover spread is pinned at position 0 and cannot be moved'
        : `Spread index ${fromIndex} out of range`,
    );
  }
  const to = Math.max(min, Math.min(doc.spreads.length - 1, toIndex));
  if (fromIndex === to) return { moved: false, from: fromIndex, to };

  const [spread] = doc.spreads.splice(fromIndex, 1);
  doc.spreads.splice(to, 0, spread);
  afterStructuralChange(doc);
  return { moved: true, from: fromIndex, to };
}

/**
 * Insert a new empty content spread at an absolute index (clamped below the
 * cover). Pages are created according to facingPages (2) unless overridden.
 */
export function insertSpread(
  doc: PhotobookDocument,
  atIndex: number,
  pageCount?: number,
): { index: number; pageNumbers: number[] } {
  const min = minContentIndex(doc);
  const at = Math.max(min, Math.min(doc.spreads.length, atIndex));
  const count = pageCount ?? (doc.page.facingPages ? 2 : 1);
  const pages: Page[] = Array.from({ length: count }, () => ({
    id: `page-${uuid()}`,
    number: 0, // assigned by renumberContentPages
    frames: [],
  }));
  doc.spreads.splice(at, 0, { id: `spread-${uuid()}`, pages });
  afterStructuralChange(doc);
  return { index: at, pageNumbers: pages.map((p) => p.number) };
}
