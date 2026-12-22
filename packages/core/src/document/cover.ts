import { v4 as uuid } from 'uuid';
import type { PhotobookDocument, Page, Spread, Frame } from '@photobook/types';

// ============================================================================
// Book Cover & Page Management
// ============================================================================
//
// Cover model (Western LTR reading direction, book lying flat open):
//   [ back cover | spine | front cover ]
// Cover panels are NOT counted toward the page count. Their page numbers:
//   0 = back cover (left), -1 = spine (middle), -2 = front cover (right)

export const BACK_COVER_PAGE = 0;
export const SPINE_PAGE = -1;
export const FRONT_COVER_PAGE = -2;

export type CoverPanel = 'back-cover' | 'spine' | 'front-cover';

const PANEL_NUMBERS: Record<CoverPanel, number> = {
  'back-cover': BACK_COVER_PAGE,
  spine: SPINE_PAGE,
  'front-cover': FRONT_COVER_PAGE,
};

export function isCoverSpread(spread: Spread): boolean {
  return spread.type === 'cover';
}

/** Cover panels and any non-positive page number are not content pages. */
export function isContentPage(page: Page): boolean {
  return page.number > 0;
}

export function findCoverSpread(doc: PhotobookDocument): Spread | undefined {
  return doc.spreads.find((s) => s.type === 'cover');
}

export function getCoverPanel(doc: PhotobookDocument, panel: CoverPanel): Page | undefined {
  return findCoverSpread(doc)?.pages.find((p) => p.number === PANEL_NUMBERS[panel]);
}

/** Number of content pages (cover panels excluded). */
export function countContentPages(doc: PhotobookDocument): number {
  return doc.spreads.reduce(
    (n, s) => n + (s.type === 'cover' ? 0 : s.pages.filter(isContentPage).length),
    0,
  );
}

/**
 * Human-readable label for a placement page number. Cover panels are named,
 * never numbered — "page 0" should not exist as a concept for users or agents.
 */
export function placementLabel(pageNumber: number): string {
  if (pageNumber > 0) return `page ${pageNumber}`;
  if (pageNumber === BACK_COVER_PAGE) return 'back cover';
  if (pageNumber === SPINE_PAGE) return 'spine';
  if (pageNumber === FRONT_COVER_PAGE) return 'front cover';
  return `cover panel (${pageNumber})`;
}

/** Format a photo's placements for display: "page 3, front cover". */
export function formatPlacements(placements: { pageNumber: number }[]): string {
  if (placements.length === 0) return 'unused';
  return placements.map((p) => placementLabel(p.pageNumber)).join(', ');
}

/**
 * Spine width for Saal Digital "Fotobuch 21 x 28" (standard 368 g/m² photo
 * paper), in points. Measured from Saal's configurator cover dimensions
 * (cover = back 21.3cm + spine + front 21.3cm + 2×3mm bleed):
 *
 *   26 pages → 45.85 × 28.8 cm    70 pages → 46.54 × 28.8 cm
 *   72 pages → 46.54 × 28.8 cm    82 pages → 46.74 × 28.8 cm
 *  160 pages → 48.28 × 28.8 cm
 *
 * Least-squares fit of the widths: coverW_cm = 45.28 + 0.0184 × pages,
 * which with 21.3cm panels and 3mm bleed gives spine_pt = 59 + 0.52 × pages.
 * The fit stays within ~1mm of every measured point. (Saal's configurator
 * shows identical widths for some adjacent page counts — 70/72 — so their
 * spine table appears to round in steps; a linear fit is the best simple
 * approximation. Thicker paper stocks, e.g. XT, need a larger per-page rate.)
 */
export function calculateSpineWidth(pageCount: number): number {
  return Math.round(59 + 0.52 * pageCount);
}

/**
 * Recalculate the spine width from the page count and keep spine-panel frames
 * center-anchored: frames placed on the spine shift by half the width delta,
 * so a frame centered on the old spine stays centered on the new one (and
 * off-center frames keep their relative offset). No shift when no previous
 * width existed (legacy documents) or the width is unchanged.
 */
export function recalculateSpineWidth(doc: PhotobookDocument): void {
  const oldW = doc.spineWidth ?? 0;
  const newW = calculateSpineWidth(countContentPages(doc));
  if (oldW > 0 && newW !== oldW) {
    const shift = (newW - oldW) / 2;
    const spine = findCoverSpread(doc)?.pages.find((p) => p.number === SPINE_PAGE);
    if (spine) {
      for (const frame of spine.frames) frame.x += shift;
    }
  }
  doc.spineWidth = newW;
}

/**
 * Cover panels extend this far above and below the interior pages (points).
 * Saal's cover is a constant 28.8cm tall while interior trim is 27.6cm +
 * 3mm bleed = 28.2cm — the extra 6mm is the cover board overhang
 * (3mm top + 3mm bottom), typical for case-bound books. Edge-touching
 * photos are extended through the overhang at export so no white slivers
 * print on the wrapped board edges.
 */
export const COVER_OVERHANG_PT = 8.5; // 3mm

/** Create a fresh, empty wrap-around cover spread (back/spine/front panels). */
export function createCoverSpread(): Spread {
  return {
    id: `spread-cover-${uuid()}`,
    type: 'cover',
    pages: [
      { id: `page-backcover-${uuid()}`, number: BACK_COVER_PAGE, frames: [] },
      { id: `page-spine-${uuid()}`, number: SPINE_PAGE, frames: [] },
      { id: `page-frontcover-${uuid()}`, number: FRONT_COVER_PAGE, frames: [] },
    ],
  };
}

/**
 * Default vertical spine text as a regular (rotated) text frame — behaves
 * like any text box: fixed to the book, scales with zoom, exports with the
 * document. Rotated 90° about its center so it reads along the spine.
 */
export function createSpineTextFrame(doc: PhotobookDocument): Frame {
  const spineW = doc.spineWidth ?? 20;
  const pageH = doc.page.height;
  const w = Math.min(pageH * 0.5, 260); // text length along the spine
  const h = 16;
  return {
    id: `frame-spinetext-${uuid()}`,
    type: 'text',
    x: (spineW - w) / 2, // centered on the spine panel (overflows, clipped)
    y: (pageH - h) / 2,
    width: w,
    height: h,
    rotation: 90,
    zIndex: 1,
    content: {
      type: 'text',
      text: `${doc.meta?.title ?? 'Photobook'} · ${new Date().getFullYear()}`,
      fontSize: 9,
      fontFamily: 'Helvetica, sans-serif',
      fontWeight: 'normal',
      fontStyle: 'normal',
      textAlign: 'center',
      color: '#888888',
    },
  } as Frame;
}

// ============================================================================
// Placement reindexing
// ============================================================================

/**
 * Rebuild every photo's placements from the actual image frames in the
 * document. Placements are keyed by frameId (stable across moves), so this
 * repairs pageNumber/pageId/spreadId after renumbering, page deletion, or
 * frames moving between pages — and drops placements whose frame no longer
 * exists or no longer contains that photo.
 */
export function reindexPlacements(doc: PhotobookDocument): void {
  const loc = new Map<
    string,
    { photoId: string; spreadId: string; pageId: string; pageNumber: number }
  >();
  for (const spread of doc.spreads) {
    for (const page of spread.pages) {
      for (const frame of page.frames) {
        if (frame.content.type === 'image') {
          const photoId = (frame.content as { photoId?: string }).photoId;
          if (photoId) {
            loc.set(frame.id, {
              photoId,
              spreadId: spread.id,
              pageId: page.id,
              pageNumber: page.number,
            });
          }
        }
      }
    }
  }
  for (const collection of doc.collections) {
    for (const photo of collection.photos) {
      if (!photo.placements || photo.placements.length === 0) continue;
      photo.placements = photo.placements
        .filter((pl) => loc.get(pl.frameId)?.photoId === photo.id)
        .map((pl) => ({ ...pl, ...loc.get(pl.frameId)! }));
    }
  }
}

// ============================================================================
// Cover
// ============================================================================

/**
 * Ensure the document has its mandatory wrap-around cover: a cover spread at
 * position 0, hasCover=true, and a spine width matching the content page
 * count. Existing cover panels (and their frames) are preserved — a misplaced
 * cover spread is moved to position 0, not recreated. Safe to call on every
 * load; makes the cover mandatory and self-healing.
 */
export function ensureCover(doc: PhotobookDocument): { migrated: boolean } {
  let migrated = false;
  const cover = findCoverSpread(doc);

  if (!cover) {
    doc.spreads.unshift(createCoverSpread());
    migrated = true;
  } else if (doc.spreads[0] !== cover) {
    doc.spreads = [cover, ...doc.spreads.filter((s) => s !== cover)];
    migrated = true;
  }
  if (!doc.hasCover) {
    doc.hasCover = true;
    migrated = true;
  }
  recalculateSpineWidth(doc);

  // Default vertical spine text as a real (rotated) text frame — added when
  // the spine panel is empty, so every base photobook has one.
  const coverSpread = cover ?? doc.spreads[0];
  const spine = coverSpread?.pages.find((p) => p.number === SPINE_PAGE);
  if (spine && spine.frames.length === 0) {
    spine.frames.push(createSpineTextFrame(doc));
    migrated = true;
  }
  return { migrated };
}

/**
 * Enable or disable the wrap-around book cover. Enabling delegates to
 * ensureCover (the cover is mandatory — existing panels are preserved).
 * Disabling removes the cover spread and renumbers content pages from 1.
 * Note: product boundaries (desktop app, MCP) no longer expose disabling;
 * loadProject re-ensures the cover on every load.
 */
export function setBookCover(doc: PhotobookDocument, enabled: boolean): { changed: boolean } {
  if (enabled) {
    return { changed: ensureCover(doc).migrated };
  }

  const had = !!doc.hasCover || !!findCoverSpread(doc);
  doc.spreads = doc.spreads.filter((s) => s.type !== 'cover');
  doc.hasCover = false;
  doc.spineWidth = 0;
  renumberContentPages(doc);
  reindexPlacements(doc);
  return { changed: had };
}

// ============================================================================
// Pages
// ============================================================================

/** Renumber content pages sequentially from 1 (cover panels untouched). */
export function renumberContentPages(doc: PhotobookDocument): void {
  let n = 1;
  for (const spread of doc.spreads) {
    if (spread.type === 'cover') continue;
    // Renumber ALL pages of content spreads — pages with number <= 0 in a
    // content spread are misnumbered content pages (e.g. freshly inserted),
    // not cover panels (those live in cover-type spreads, skipped above).
    for (const page of spread.pages) {
      page.number = n++;
    }
  }
}

/**
 * Delete content pages by page number. Spreads that become empty are removed,
 * remaining pages are renumbered from 1, photo placements are reindexed, and
 * the spine width is recalculated. Cover panels are never deleted.
 */
export function deletePages(
  doc: PhotobookDocument,
  pageNumbers: number[],
): { deleted: number[]; remaining: number } {
  const toDelete = new Set(pageNumbers);
  const deleted: number[] = [];

  for (const spread of doc.spreads) {
    if (spread.type === 'cover') continue;
    spread.pages = spread.pages.filter((p) => {
      if (isContentPage(p) && toDelete.has(p.number)) {
        deleted.push(p.number);
        return false;
      }
      return true;
    });
  }

  // Drop content spreads that became empty
  doc.spreads = doc.spreads.filter((s) => s.type === 'cover' || s.pages.length > 0);

  renumberContentPages(doc);
  reindexPlacements(doc);
  if (doc.hasCover) recalculateSpineWidth(doc);

  return { deleted: deleted.sort((a, b) => a - b), remaining: countContentPages(doc) };
}

/**
 * Move all frames from a content page to another content page (by number) or
 * to a cover panel ('front-cover' | 'back-cover' | 'spine'). Frame coordinates
 * are page-relative and transfer unchanged (cover panels are full page size,
 * except the spine). Photo placements are reindexed afterwards.
 */
export function movePageFrames(
  doc: PhotobookDocument,
  fromPageNumber: number,
  target: CoverPanel | number,
): { moved: number; fromPage: number; toPage: number } {
  // Source: content page by number
  let srcPage: Page | undefined;
  for (const spread of doc.spreads) {
    if (spread.type === 'cover') continue;
    srcPage = spread.pages.find((p) => p.number === fromPageNumber);
    if (srcPage) break;
  }
  if (!srcPage) throw new Error(`Content page ${fromPageNumber} not found`);

  // Target
  let dstPage: Page | undefined;
  if (typeof target === 'number') {
    for (const spread of doc.spreads) {
      if (spread.type === 'cover') continue;
      dstPage = spread.pages.find((p) => p.number === target);
      if (dstPage) break;
    }
    if (!dstPage) throw new Error(`Content page ${target} not found`);
  } else {
    dstPage = getCoverPanel(doc, target);
    if (!dstPage) {
      throw new Error(
        `Cover panel "${target}" not found — enable the book cover first (photobook_set_cover)`,
      );
    }
  }

  if (srcPage.id === dstPage.id) throw new Error('Source and target page are the same');

  const frames = srcPage.frames;
  srcPage.frames = [];
  dstPage.frames.push(...frames);
  reindexPlacements(doc);

  return { moved: frames.length, fromPage: fromPageNumber, toPage: dstPage.number };
}
