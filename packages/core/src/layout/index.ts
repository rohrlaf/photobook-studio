import type {
  PhotobookDocument,
  Frame,
  LayoutTemplate,
  TemplateFrame,
  Photo,
  FrameConstraints,
} from '@photobook/types';
import { effectivePrintDpi } from './printDpi.js';
import {
  createPage,
  createSpread,
  addFrameToPage,
  addFrameToSpread,
  trackPlacement,
} from '../document/index.js';

// ============================================================================
// Gap size presets — scale the white space between frames and page edges.
// 'small' tightens gaps, 'large' gives photos more breathing room.
// Implemented as a uniform inset/outset of each slot; slots touching a page
// edge (full-bleed) are not adjusted on that edge.
// ============================================================================

export type GapSize = 'small' | 'medium' | 'large';

// Deltas are in normalized (0-1) coordinates. X and Y deltas differ because
// the page is not square (~604×782pt, ratio ~0.772) — using the same normalized
// delta for both axes would produce uneven absolute gaps. Y delta is scaled by
// the page aspect ratio so absolute gaps are visually even.
const PAGE_ASPECT = 604 / 782; // ≈ 0.772

const GAP_DELTA_X: Record<GapSize, number> = {
  small: -0.006, // subtle tightening — conservative to avoid slot overlap
  medium: 0,
  large: 0.02, // noticeable breathing room
};

const GAP_DELTA_Y: Record<GapSize, number> = {
  small: -0.006 * PAGE_ASPECT, // ≈ -0.0046
  medium: 0,
  large: 0.02 * PAGE_ASPECT, // ≈ 0.0154
};

/** Maps a continuous gap scale to X/Y deltas. gapScale 1.0 = template default,
 *  <1.0 = tighter gaps, >1.0 = larger gaps. Used by the UI slider for
 *  fine-grained control beyond the S/M/L presets. */
function deltasForScale(gapScale: number): { dx: number; dy: number } {
  const dx = (gapScale - 1.0) * 0.02;
  return { dx, dy: dx * PAGE_ASPECT };
}

/** Adjust slot geometry for a gap size preset or continuous scale. Slots
 *  touching a page edge keep that edge fixed (full-bleed frames stay
 *  full-bleed). Uses separate X/Y deltas scaled by page aspect ratio so
 *  absolute gaps stay even. After adjustment, any slots that would overlap
 *  are reverted to their original geometry — better to keep the default gap
 *  than produce a broken layout.
 *
 *  @param gapSize - Preset: 'small' | 'medium' | 'large'
 *  @param gapScale - Optional continuous override (1.0 = default). When
 *    provided, takes precedence over gapSize. */
export function adjustGapSlots<T extends SlotLike>(
  slots: T[],
  gapSize: GapSize,
  gapScale?: number,
): T[] {
  const { dx, dy } =
    gapScale !== undefined
      ? deltasForScale(gapScale)
      : { dx: GAP_DELTA_X[gapSize], dy: GAP_DELTA_Y[gapSize] };
  if (dx === 0 && dy === 0) return slots;

  const adjusted = slots.map((s) => {
    const touchL = s.x < 0.01;
    const touchT = s.y < 0.01;
    const touchR = s.x + s.width > 0.99;
    const touchB = s.y + s.height > 0.99;
    const dL = touchL ? 0 : dx;
    const dT = touchT ? 0 : dy;
    const dR = touchR ? 0 : dx;
    const dB = touchB ? 0 : dy;
    return {
      ...s,
      x: Math.max(0, s.x + dL),
      y: Math.max(0, s.y + dT),
      width: Math.max(0.05, Math.min(1, s.width - dL - dR)),
      height: Math.max(0.05, Math.min(1, s.height - dT - dB)),
    };
  });

  // Overlap guard: if any two adjusted slots overlap (negative gap), revert
  // both to their original geometry. Catches templates with unusually tight
  // built-in gaps where even the conservative 'small' delta is too much.
  for (let i = 0; i < adjusted.length; i++) {
    for (let j = i + 1; j < adjusted.length; j++) {
      const a = adjusted[i];
      const b = adjusted[j];
      const overlapX = a.x < b.x + b.width && b.x < a.x + a.width;
      const overlapY = a.y < b.y + b.height && b.y < a.y + a.height;
      if (overlapX && overlapY) {
        adjusted[i] = { ...slots[i] };
        adjusted[j] = { ...slots[j] };
      }
    }
  }

  return adjusted;
}

// ============================================================================
// Layout Templates
// ============================================================================

export const LAYOUT_TEMPLATES: LayoutTemplate[] = [
  // Grid layouts
  {
    id: 'grid-1',
    name: 'Full Page',
    description: 'Single photo filling the entire page',
    category: 'grid',
    photoCount: 1,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-2-horizontal',
    name: 'Two Horizontal',
    description: 'Two photos side by side',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0, y: 0, width: 0.5, height: 1 },
      { type: 'image', x: 0.5, y: 0, width: 0.5, height: 1 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-2-vertical',
    name: 'Two Vertical',
    description: 'Two photos stacked vertically',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0, y: 0, width: 1, height: 0.5 },
      { type: 'image', x: 0, y: 0.5, width: 1, height: 0.5 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-2x2',
    name: '2×2 Grid',
    description: 'Four photos in a 2×2 grid',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0, y: 0, width: 0.5, height: 0.5 },
      { type: 'image', x: 0.5, y: 0, width: 0.5, height: 0.5 },
      { type: 'image', x: 0, y: 0.5, width: 0.5, height: 0.5 },
      { type: 'image', x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-3x3',
    name: '3×3 Grid',
    description: 'Nine photos in a 3×3 grid',
    category: 'grid',
    photoCount: 9,
    frames: Array.from({ length: 9 }, (_, i) => ({
      type: 'image' as const,
      x: (i % 3) / 3,
      y: Math.floor(i / 3) / 3,
      width: 1 / 3,
      height: 1 / 3,
    })),
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-3x3-spaced',
    name: '3×3 Grid (Spaced)',
    description: 'Nine photos in a 3×3 grid with margins and gutters',
    category: 'grid',
    photoCount: 9,
    frames: Array.from({ length: 9 }, (_, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      // 5% margin on each side, ~3.33% gutter between cells
      const margin = 0.05;
      const gutter = 0.033;
      const cellW = (1 - 2 * margin - 2 * gutter) / 3;
      const cellH = (1 - 2 * margin - 2 * gutter) / 3;
      return {
        type: 'image' as const,
        x: margin + col * (cellW + gutter),
        y: margin + row * (cellH + gutter),
        width: cellW,
        height: cellH,
      };
    }),
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-2-horizontal-spaced',
    name: 'Two Horizontal (Spaced)',
    description: 'Two photos side by side with margin and gutter',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0.05, y: 0.05, width: 0.44, height: 0.9 },
      { type: 'image', x: 0.51, y: 0.05, width: 0.44, height: 0.9 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-2-vertical-spaced',
    name: 'Two Vertical (Spaced)',
    description: 'Two photos stacked with margin and gutter',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0.05, y: 0.05, width: 0.9, height: 0.44 },
      { type: 'image', x: 0.05, y: 0.51, width: 0.9, height: 0.44 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'grid-masonry-2',
    name: 'Masonry 2-Column',
    description: 'Pinterest-style masonry with 2 columns',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0, y: 0, width: 0.5, height: 0.6 },
      { type: 'image', x: 0.5, y: 0, width: 0.5, height: 0.4 },
      { type: 'image', x: 0, y: 0.6, width: 0.5, height: 0.4 },
      { type: 'image', x: 0.5, y: 0.4, width: 0.5, height: 0.6 },
    ],
    margin: 0,
    spacing: 8,
  },

  // Editorial layouts
  {
    id: 'full-bleed',
    name: 'Full Bleed',
    description: 'Edge-to-edge photo with no margins',
    category: 'editorial',
    photoCount: 1,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'hero-left',
    name: 'Hero Left',
    description: 'Large photo on left, text on right',
    category: 'editorial',
    photoCount: 1,
    frames: [
      { type: 'image', x: 0.05, y: 0.1, width: 0.55, height: 0.8 },
      { type: 'text', x: 0.65, y: 0.1, width: 0.3, height: 0.8, defaultText: 'Your text here' },
    ],
    margin: 0,
    spacing: 16,
  },
  {
    id: 'hero-right',
    name: 'Hero Right',
    description: 'Large photo on right, text on left',
    category: 'editorial',
    photoCount: 1,
    frames: [
      { type: 'text', x: 0.05, y: 0.1, width: 0.3, height: 0.8, defaultText: 'Your text here' },
      { type: 'image', x: 0.4, y: 0.1, width: 0.55, height: 0.8 },
    ],
    margin: 0,
    spacing: 16,
  },
  {
    id: 'title-intro',
    name: 'Title Introduction',
    description: 'Title, subtitle, and single image — perfect for chapter openers',
    category: 'editorial',
    photoCount: 1,
    frames: [
      {
        type: 'text',
        x: 0.1,
        y: 0.1,
        width: 0.8,
        height: 0.1,
        defaultText: 'Chapter Title',
        paragraphStyleId: 'style-title',
      },
      {
        type: 'text',
        x: 0.1,
        y: 0.22,
        width: 0.8,
        height: 0.08,
        defaultText: 'Subtitle or description',
        paragraphStyleId: 'style-body',
      },
      { type: 'image', x: 0.1, y: 0.35, width: 0.8, height: 0.55 },
    ],
    margin: 0,
    spacing: 12,
  },
  {
    id: 'quote-break',
    name: 'Quote Break',
    description: 'Full-page quote with small accent image',
    category: 'editorial',
    photoCount: 1,
    frames: [
      {
        type: 'text',
        x: 0.15,
        y: 0.3,
        width: 0.7,
        height: 0.3,
        defaultText: '"Your inspiring quote here"',
        paragraphStyleId: 'style-title',
      },
      { type: 'image', x: 0.4, y: 0.7, width: 0.2, height: 0.15 },
    ],
    margin: 0,
    spacing: 16,
  },

  // Spaced grids (with margins)
  {
    id: 'grid-2x2-spaced',
    name: '2×2 Grid (Spaced)',
    description: 'Four photos with consistent spacing and margins',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.05, y: 0.05, width: 0.43, height: 0.43 },
      { type: 'image', x: 0.52, y: 0.05, width: 0.43, height: 0.43 },
      { type: 'image', x: 0.05, y: 0.52, width: 0.43, height: 0.43 },
      { type: 'image', x: 0.52, y: 0.52, width: 0.43, height: 0.43 },
    ],
    margin: 28.35, // 1cm
    spacing: 14.17, // 0.5cm
  },
  {
    id: 'grid-3x2-spaced',
    name: '3×2 Grid (Spaced)',
    description: 'Six photos in 3 columns × 2 rows with spacing',
    category: 'grid',
    photoCount: 6,
    frames: Array.from({ length: 6 }, (_, i) => ({
      type: 'image' as const,
      x: 0.04 + (i % 3) * 0.32,
      y: 0.05 + Math.floor(i / 3) * 0.47,
      width: 0.28,
      height: 0.43,
    })),
    margin: 24.15,
    spacing: 14.17,
  },
  {
    id: 'grid-3-stacked-spaced',
    name: '3 Stacked (Spaced)',
    description: 'Three photos in horizontal bands with margins and gutters',
    category: 'grid',
    photoCount: 3,
    frames: Array.from({ length: 3 }, (_, i) => ({
      type: 'image' as const,
      x: 0.05,
      y: 0.05 + i * (0.273333 + 0.04),
      width: 0.9,
      height: 0.273333,
    })),
    margin: 28.35,
    spacing: 14.17,
  },

  // Spread-level templates — both facing pages designed as one unit.
  // fillSpread uses `pages` (per-page geometry); per-page tools fall back to
  // `frames` (the first page). All are mirrorable via the mirror option.
  //
  // Alignment invariant: on non-full-bleed spreads, both pages' image blocks
  // must span the SAME y-range (or share an exact center). Flip/mirror/gap
  // transforms then preserve cross-gutter alignment — a block that is a few
  // points off the facing page's edge reads as accidental (near-miss), and
  // per-page flipping moves the mismatch from one edge to the other.
  // spread-hero-stack: stack frames are h=0.415 at y=0.07/0.515 so the stack
  // block spans exactly [0.07, 0.93], identical to the hero frame.
  // Full-spread templates (Spread.frames model, #70): ONE frame belonging to
  // the spread, continuous across the gutter — not two matched page frames.
  // spreadFrames geometry is normalized to the FULL spread width (x/w) and
  // the page height (y/h); fillSpread lands them in spread.frames. `frames`
  // stays empty: per-page tools cannot express a cross-gutter frame. Both
  // are symmetric, so mirror/flip have no visible effect.
  //
  // Geometry derived for the 603.78×782.36pt page with content margin
  // M = 42.5pt (the reference book format): matted frame ar ≈ 1.61, bleed
  // frame ar ≈ 1.54.
  {
    id: 'spread-full-matted',
    name: 'Full Spread (Matted)',
    description:
      'One photo spanning both pages across the gutter, inset by the content margin on all four sides — equal whitespace like a matted panorama. Best for wide photos (aspect ~1.4–1.7)',
    category: 'spread',
    photoCount: 1,
    orientation: 'landscape',
    frames: [],
    spreadFrames: [{ type: 'image', x: 0.035195, y: 0.054323, width: 0.92961, height: 0.891354 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-full-bleed',
    name: 'Full Spread (Bleed)',
    description:
      'One photo covering the entire spread — bleeds off all four outer edges and continues across the fold. Suits any aspect ratio that covers the frame (ar ≈ 1.54)',
    category: 'spread',
    photoCount: 1,
    orientation: 'landscape',
    frames: [],
    spreadFrames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-hero-stack',
    name: 'Hero + Stack (Spread)',
    description: 'One large photo on one page, two stacked on the facing page',
    category: 'spread',
    photoCount: 3,
    frames: [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.86 }],
    pages: [
      [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.86 }],
      [
        { type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.415 },
        { type: 'image', x: 0.07, y: 0.515, width: 0.86, height: 0.415 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-duo-duo',
    name: 'Two + Two (Spread)',
    description: 'Two stacked photos on each facing page',
    category: 'spread',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.425 },
      { type: 'image', x: 0.07, y: 0.525, width: 0.86, height: 0.425 },
    ],
    pages: [
      [
        { type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.425 },
        { type: 'image', x: 0.07, y: 0.525, width: 0.86, height: 0.425 },
      ],
      [
        { type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.425 },
        { type: 'image', x: 0.07, y: 0.525, width: 0.86, height: 0.425 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-full-single',
    name: 'Full Bleed + Single (Spread)',
    description: 'Edge-to-edge photo on one page, single matted photo on the facing page',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
      [{ type: 'image', x: 0.15, y: 0.15, width: 0.7, height: 0.7 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // ── Extended vocabulary ──────────────────────────────────────────────
  // Page-level templates. All mirrorable along both axes (mirror + mirrorY).
  {
    id: 'single-landscape-top',
    name: 'Landscape Top',
    description:
      'One full-width landscape at the top, white space below (mirrorY flips it to the bottom)',
    category: 'editorial',
    photoCount: 1,
    frames: [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.5 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'trio-hero-stack',
    name: 'Hero + Two Stacked',
    description: 'One large photo beside two stacked smaller ones',
    category: 'editorial',
    photoCount: 3,
    frames: [
      { type: 'image', x: 0.07, y: 0.07, width: 0.55, height: 0.86 },
      { type: 'image', x: 0.65, y: 0.07, width: 0.28, height: 0.41 },
      { type: 'image', x: 0.65, y: 0.52, width: 0.28, height: 0.41 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'cloud-4',
    name: 'Cloud (4)',
    description: 'Asymmetric four-photo cloud — mirrorable along both axes',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.07, y: 0.07, width: 0.55, height: 0.55 },
      { type: 'image', x: 0.65, y: 0.07, width: 0.28, height: 0.26 },
      { type: 'image', x: 0.65, y: 0.36, width: 0.28, height: 0.26 },
      { type: 'image', x: 0.07, y: 0.65, width: 0.86, height: 0.28 },
    ],
    margin: 0,
    spacing: 0,
  },
  // Spread-level templates. mirror SWAPS the page sides.
  {
    id: 'spread-fullpage-pair',
    name: 'Two Full Pages (Spread)',
    description: 'One edge-to-edge photo on each facing page',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-single-hero',
    name: 'Single Hero + Breathing Page (Spread)',
    description:
      'One edge-to-edge photo, facing page left empty — mirror swaps which side the hero sits on',
    category: 'spread',
    photoCount: 1,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [[{ type: 'image', x: 0, y: 0, width: 1, height: 1 }], []],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-landscape-pair',
    name: 'Two Landscapes Top-Aligned (Spread)',
    description:
      'One full-width landscape per page, top-aligned, white below — mirrorY flips to bottom-aligned',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.5 }],
    pages: [
      [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.5 }],
      [{ type: 'image', x: 0.07, y: 0.07, width: 0.86, height: 0.5 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // ── Japan 2025 spread designs ─────────────────────────────────────────
  // Geometries extracted from the Japan 2025 variant book (604×782pt pages,
  // ~42pt margin, ~17pt gaps). All mirrorable (mirror swaps page sides).

  // p5-6: full-bleed left + asymmetric 4-grid right (large-small / small-large)
  {
    id: 'spread-fullbleed-mosaic4',
    name: 'Full Bleed + Mosaic 4 (Spread)',
    description:
      'Edge-to-edge photo on one page, asymmetric 4-photo mosaic on the facing page — mirror swaps sides',
    category: 'spread',
    photoCount: 5,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
      [
        { type: 'image', x: 0.07, y: 0.193, width: 0.575, height: 0.296 },
        { type: 'image', x: 0.674, y: 0.193, width: 0.256, height: 0.296 },
        { type: 'image', x: 0.07, y: 0.511, width: 0.256, height: 0.296 },
        { type: 'image', x: 0.354, y: 0.511, width: 0.575, height: 0.296 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },

  // p13-14: two verticals side-by-side left + single large hero right
  {
    id: 'spread-duo-hero',
    name: 'Duo + Hero (Spread)',
    description:
      'Two portrait photos side by side on one page, one large hero on the facing page — mirror swaps sides',
    category: 'spread',
    photoCount: 3,
    frames: [
      { type: 'image', x: 0.07, y: 0.215, width: 0.416, height: 0.57 },
      { type: 'image', x: 0.514, y: 0.215, width: 0.416, height: 0.57 },
    ],
    pages: [
      [
        { type: 'image', x: 0.07, y: 0.215, width: 0.416, height: 0.57 },
        { type: 'image', x: 0.514, y: 0.215, width: 0.416, height: 0.57 },
      ],
      [{ type: 'image', x: 0.224, y: 0.121, width: 0.552, height: 0.758 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // p27-28: two matted full-page portraits (same geometry both pages)
  {
    id: 'spread-matted-pair',
    name: 'Matted Pair (Spread)',
    description:
      'One matted portrait photo per page, identical geometry — mirror has no visible effect (symmetric)',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0.146, y: 0.09, width: 0.708, height: 0.82 }],
    pages: [
      [{ type: 'image', x: 0.146, y: 0.09, width: 0.708, height: 0.82 }],
      [{ type: 'image', x: 0.146, y: 0.09, width: 0.708, height: 0.82 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // p51-52: two centered squares (same geometry both pages)
  {
    id: 'spread-centered-pair',
    name: 'Centered Pair (Spread)',
    description:
      'One centered photo per page with generous white space — ideal for square or detail shots',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0.242, y: 0.235, width: 0.516, height: 0.53 }],
    pages: [
      [{ type: 'image', x: 0.242, y: 0.235, width: 0.516, height: 0.53 }],
      [{ type: 'image', x: 0.242, y: 0.235, width: 0.516, height: 0.53 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // p61-62: two stacked full-width landscapes per page (4 photos total)
  {
    id: 'spread-dual-stack',
    name: 'Dual Stack (Spread)',
    description:
      'Two full-width stacked landscapes on each facing page — 4 photos total, mirror swaps sides',
    category: 'spread',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.07, y: 0.116, width: 0.859, height: 0.373 },
      { type: 'image', x: 0.07, y: 0.511, width: 0.859, height: 0.373 },
    ],
    pages: [
      [
        { type: 'image', x: 0.07, y: 0.116, width: 0.859, height: 0.373 },
        { type: 'image', x: 0.07, y: 0.511, width: 0.859, height: 0.373 },
      ],
      [
        { type: 'image', x: 0.07, y: 0.116, width: 0.859, height: 0.373 },
        { type: 'image', x: 0.07, y: 0.511, width: 0.859, height: 0.373 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },

  // p85-86: hero + 2 below left, duo side-by-side right (5 photos total)
  {
    id: 'spread-hero-trio-duo',
    name: 'Hero Trio + Duo (Spread)',
    description:
      'Large landscape + two below on one page, two side-by-side on the facing page — mirror swaps sides',
    category: 'spread',
    photoCount: 5,
    frames: [
      { type: 'image', x: 0.07, y: 0.155, width: 0.859, height: 0.373 },
      { type: 'image', x: 0.07, y: 0.549, width: 0.256, height: 0.296 },
      { type: 'image', x: 0.354, y: 0.549, width: 0.575, height: 0.296 },
    ],
    pages: [
      [
        { type: 'image', x: 0.07, y: 0.155, width: 0.859, height: 0.373 },
        { type: 'image', x: 0.07, y: 0.549, width: 0.256, height: 0.296 },
        { type: 'image', x: 0.354, y: 0.549, width: 0.575, height: 0.296 },
      ],
      [
        { type: 'image', x: 0.07, y: 0.352, width: 0.256, height: 0.296 },
        { type: 'image', x: 0.354, y: 0.352, width: 0.575, height: 0.296 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },

  // p95-96: filmstrip — single aligned row, even spacing, same height across spread
  {
    id: 'spread-filmstrip',
    name: 'Filmstrip Row (Spread)',
    description:
      'Photos in a single horizontal row at the same height across both pages, even gaps — mirror swaps sides',
    category: 'spread',
    photoCount: 3,
    frames: [
      { type: 'image', x: 0.056, y: 0.322, width: 0.319, height: 0.356 },
      { type: 'image', x: 0.432, y: 0.322, width: 0.568, height: 0.356 },
    ],
    pages: [
      [
        { type: 'image', x: 0.056, y: 0.322, width: 0.319, height: 0.356 },
        { type: 'image', x: 0.432, y: 0.322, width: 0.568, height: 0.356 },
      ],
      [{ type: 'image', x: 0.056, y: 0.322, width: 0.887, height: 0.356 }],
    ],
    margin: 0,
    spacing: 0,
  },

  // p101-102: duo verticals left + asymmetric 4-grid right (6 photos total)
  {
    id: 'spread-duo-mosaic4',
    name: 'Duo + Mosaic 4 (Spread)',
    description:
      'Two verticals side by side on one page, asymmetric 4-photo mosaic on the facing page — mirror swaps sides',
    category: 'spread',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.07, y: 0.215, width: 0.416, height: 0.57 },
      { type: 'image', x: 0.514, y: 0.215, width: 0.416, height: 0.57 },
    ],
    pages: [
      [
        { type: 'image', x: 0.07, y: 0.215, width: 0.416, height: 0.57 },
        { type: 'image', x: 0.514, y: 0.215, width: 0.416, height: 0.57 },
      ],
      [
        { type: 'image', x: 0.07, y: 0.142, width: 0.475, height: 0.489 },
        { type: 'image', x: 0.573, y: 0.142, width: 0.356, height: 0.489 },
        { type: 'image', x: 0.07, y: 0.652, width: 0.356, height: 0.206 },
        { type: 'image', x: 0.455, y: 0.652, width: 0.475, height: 0.206 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },

  // ── Japan 2025 page-level adaptive grids ──────────────────────────────
  // Rows alternate wide/narrow frame widths. Mirror (mirrorX) flips the
  // alternation pattern left-right; mirrorY flips top-bottom.

  // p24/p37: 4 photos, 2 rows — row 1 narrow+wide, row 2 medium+medium
  {
    id: 'grid-4-adaptive',
    name: 'Adaptive Grid 4',
    description:
      'Four photos in 2 rows with alternating widths — mirror flips the pattern left-right',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.07, y: 0.211, width: 0.247, height: 0.338 },
      { type: 'image', x: 0.345, y: 0.211, width: 0.584, height: 0.338 },
      { type: 'image', x: 0.07, y: 0.571, width: 0.391, height: 0.226 },
      { type: 'image', x: 0.49, y: 0.571, width: 0.44, height: 0.226 },
    ],
    margin: 0,
    spacing: 0,
  },

  // p7: 6 photos, 3 rows — narrow+wide / wide+narrow / medium+medium
  {
    id: 'grid-6-adaptive-a',
    name: 'Adaptive Grid 6 (A)',
    description:
      'Six photos in 3 rows with alternating widths — mirror flips the pattern left-right',
    category: 'grid',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.07, y: 0.245, width: 0.256, height: 0.296 },
      { type: 'image', x: 0.355, y: 0.245, width: 0.575, height: 0.296 },
      { type: 'image', x: 0.07, y: 0.563, width: 0.509, height: 0.166 },
      { type: 'image', x: 0.608, y: 0.563, width: 0.322, height: 0.166 },
      { type: 'image', x: 0.07, y: 0.75, width: 0.38, height: 0.196 },
      { type: 'image', x: 0.479, y: 0.75, width: 0.451, height: 0.196 },
    ],
    margin: 0,
    spacing: 0,
  },

  // p39: 6 photos, 3 rows — medium+medium / wide+narrow / medium+medium
  {
    id: 'grid-6-adaptive-b',
    name: 'Adaptive Grid 6 (B)',
    description:
      'Six photos in 3 rows, varied widths per row — mirror flips the pattern left-right',
    category: 'grid',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.07, y: 0.119, width: 0.38, height: 0.196 },
      { type: 'image', x: 0.478, y: 0.119, width: 0.451, height: 0.196 },
      { type: 'image', x: 0.07, y: 0.337, width: 0.575, height: 0.296 },
      { type: 'image', x: 0.674, y: 0.337, width: 0.256, height: 0.296 },
      { type: 'image', x: 0.07, y: 0.655, width: 0.391, height: 0.226 },
      { type: 'image', x: 0.49, y: 0.655, width: 0.44, height: 0.226 },
    ],
    margin: 0,
    spacing: 0,
  },

  // p65: 6 photos, 3 rows — equal+equal / narrow+wide / wide+narrow
  {
    id: 'grid-6-adaptive-c',
    name: 'Adaptive Grid 6 (C)',
    description:
      'Six photos in 3 rows, equal pair then alternating widths — mirror flips the pattern',
    category: 'grid',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.07, y: 0.096, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.514, y: 0.096, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.07, y: 0.332, width: 0.256, height: 0.296 },
      { type: 'image', x: 0.354, y: 0.332, width: 0.575, height: 0.296 },
      { type: 'image', x: 0.07, y: 0.65, width: 0.575, height: 0.296 },
      { type: 'image', x: 0.674, y: 0.65, width: 0.256, height: 0.296 },
    ],
    margin: 0,
    spacing: 0,
  },

  // p77: 6 photos, 3 rows — narrow+wide / wide+narrow / equal+equal
  {
    id: 'grid-6-rows',
    name: 'Grid 6 Rows',
    description:
      'Six photos in 3 rows with varied width ratios — mirror flips the pattern left-right',
    category: 'grid',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.07, y: 0.115, width: 0.3, height: 0.307 },
      { type: 'image', x: 0.399, y: 0.115, width: 0.531, height: 0.307 },
      { type: 'image', x: 0.07, y: 0.444, width: 0.475, height: 0.206 },
      { type: 'image', x: 0.573, y: 0.444, width: 0.356, height: 0.206 },
      { type: 'image', x: 0.07, y: 0.672, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.514, y: 0.672, width: 0.416, height: 0.214 },
    ],
    margin: 0,
    spacing: 0,
  },

  // p78: 5 photos — 2+2+1 rows (two equal pairs, then one wide)
  {
    id: 'grid-5-rows',
    name: 'Grid 5 Rows',
    description: 'Five photos: two equal pairs stacked, then one full-width photo below',
    category: 'grid',
    photoCount: 5,
    frames: [
      { type: 'image', x: 0.07, y: 0.054, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.514, y: 0.054, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.07, y: 0.29, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.514, y: 0.29, width: 0.416, height: 0.214 },
      { type: 'image', x: 0.07, y: 0.525, width: 0.859, height: 0.42 },
    ],
    margin: 0,
    spacing: 0,
  },
  // ── Hand-crafted reference book designs ───────────────────────────────
  // Geometry extracted from a hand-crafted source project (spread
  // coordinate space, normalized to page-local 0-1) and regularized:
  // symmetric margins, even gaps, exact shared axes across the gutter.
  // The staggered grid keeps its signature right-column offset (a
  // deliberate design, consistent across all source instances).
  // Canonical metrics: margin 0.075 x / 0.06 y, grid4 block y [0.06, 0.94]
  // (vertically centered), stack block centered at y 0.5.

  // Staggered 4-grid page — the most-used hand-crafted design. Right
  // column offset down by 0.1; both columns use even 0.04 gaps; the page
  // block spans exactly [0.06, 0.94] so it aligns with hero pages.
  {
    id: 'grid-4-staggered',
    name: 'Staggered Grid 4',
    description:
      'Four photos in a 2×2 grid with the right column offset down — mirror flips the stagger',
    category: 'grid',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'duo-top',
    name: 'Duo Top',
    description: 'Two portraits side by side, top-aligned with even margins and gap',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0.075, y: 0.06, width: 0.41, height: 0.467 },
      { type: 'image', x: 0.515, y: 0.06, width: 0.41, height: 0.467 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'stack-duo',
    name: 'Stacked Duo',
    description: 'Two stacked landscapes, centered horizontally and vertically',
    category: 'grid',
    photoCount: 2,
    frames: [
      { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
      { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'single-large',
    name: 'Large Single',
    description: 'One large photo with even margins on all sides',
    category: 'editorial',
    photoCount: 1,
    frames: [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'columns-asymmetric',
    name: 'Columns Asymmetric',
    description:
      'Small photo stack beside one large photo, both spanning the same centered band — mirror swaps the columns',
    category: 'editorial',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.15, y: 0.24, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.15, y: 0.425, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.15, y: 0.61, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.45, y: 0.24, width: 0.4, height: 0.52 },
    ],
    margin: 0,
    spacing: 0,
  },

  // Spread designs from the same hand-crafted source. Mirror swaps the
  // page sides; flip moves top-aligned elements to the bottom.
  {
    id: 'spread-duo-top-hero',
    name: 'Duo Top + Hero (Spread)',
    description:
      'Two top-aligned portraits on one page, one large photo on the facing page — shared top edge',
    category: 'spread',
    photoCount: 3,
    frames: [
      { type: 'image', x: 0.075, y: 0.06, width: 0.41, height: 0.467 },
      { type: 'image', x: 0.515, y: 0.06, width: 0.41, height: 0.467 },
    ],
    pages: [
      [
        { type: 'image', x: 0.075, y: 0.06, width: 0.41, height: 0.467 },
        { type: 'image', x: 0.515, y: 0.06, width: 0.41, height: 0.467 },
      ],
      [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-large-half',
    name: 'Large + Half (Spread)',
    description:
      'One large photo on one page, a half-height band on the facing page — shared top edge; flip moves the band to the bottom',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
    pages: [
      [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
      [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.43 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-fullbleed-centered',
    name: 'Full Bleed + Centered (Spread)',
    description:
      'Edge-to-edge photo on one page, one centered photo with white space on the facing page',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
      [{ type: 'image', x: 0.255, y: 0.222, width: 0.49, height: 0.556 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-fullbleed-large',
    name: 'Full Bleed + Large (Spread)',
    description:
      'Edge-to-edge photo on one page, one large top-aligned photo on the facing page — shared top edge',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
      [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.64 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-stack-fullbleed',
    name: 'Stack + Full Bleed (Spread)',
    description:
      'Two stacked landscapes on one page, edge-to-edge photo on the facing page — mirror swaps sides',
    category: 'spread',
    photoCount: 3,
    frames: [
      { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
      { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
    ],
    pages: [
      [
        { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
        { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
      ],
      [{ type: 'image', x: 0, y: 0, width: 1, height: 1 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-stack-pair',
    name: 'Stack Pair (Spread)',
    description: 'Two stacked landscapes on each facing page, both vertically centered',
    category: 'spread',
    photoCount: 4,
    frames: [
      { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
      { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
    ],
    pages: [
      [
        { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
        { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
      ],
      [
        { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
        { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-hero-grid4',
    name: 'Hero + Staggered Grid (Spread)',
    description:
      'One large photo on one page, staggered 4-grid on the facing page — blocks share top and bottom edges',
    category: 'spread',
    photoCount: 5,
    frames: [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
    pages: [
      [{ type: 'image', x: 0.075, y: 0.06, width: 0.85, height: 0.88 }],
      [
        { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-grid4-pair',
    name: 'Staggered Grid Pair (Spread)',
    description: 'Staggered 4-grid on each facing page — 8 photos, identical geometry',
    category: 'spread',
    photoCount: 8,
    frames: [
      { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
    ],
    pages: [
      [
        { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
      ],
      [
        { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-grid4-stack',
    name: 'Staggered Grid + Stack (Spread)',
    description:
      'Staggered 4-grid on one page, two stacked landscapes on the facing page — both vertically centered',
    category: 'spread',
    photoCount: 6,
    frames: [
      { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
      { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
    ],
    pages: [
      [
        { type: 'image', x: 0.065, y: 0.06, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.16, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.065, y: 0.47, width: 0.405, height: 0.37 },
        { type: 'image', x: 0.53, y: 0.57, width: 0.405, height: 0.37 },
      ],
      [
        { type: 'image', x: 0.205, y: 0.17, width: 0.59, height: 0.3 },
        { type: 'image', x: 0.205, y: 0.53, width: 0.59, height: 0.3 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-top-band',
    name: 'Top Band Pair (Spread)',
    description:
      'One full-width landscape band at the top of each page, white below — flip moves the bands to the bottom',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0.06, width: 1, height: 0.51 }],
    pages: [
      [{ type: 'image', x: 0, y: 0.06, width: 1, height: 0.51 }],
      [{ type: 'image', x: 0, y: 0.06, width: 1, height: 0.51 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-top-band-bleed',
    name: 'Top Band Bleed (Spread)',
    description:
      'One full-bleed landscape band at the top of each page (bleeds off the top edge), white below',
    category: 'spread',
    photoCount: 2,
    frames: [{ type: 'image', x: 0, y: 0, width: 1, height: 0.63 }],
    pages: [
      [{ type: 'image', x: 0, y: 0, width: 1, height: 0.63 }],
      [{ type: 'image', x: 0, y: 0, width: 1, height: 0.63 }],
    ],
    margin: 0,
    spacing: 0,
  },
  {
    id: 'spread-columns-mirrored',
    name: 'Mirrored Columns (Spread)',
    description:
      'Small photo stack beside one large photo on each page, mirrored across the gutter — both span the same centered band',
    category: 'spread',
    photoCount: 8,
    frames: [
      { type: 'image', x: 0.15, y: 0.24, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.15, y: 0.425, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.15, y: 0.61, width: 0.25, height: 0.15 },
      { type: 'image', x: 0.45, y: 0.24, width: 0.4, height: 0.52 },
    ],
    pages: [
      [
        { type: 'image', x: 0.15, y: 0.24, width: 0.25, height: 0.15 },
        { type: 'image', x: 0.15, y: 0.425, width: 0.25, height: 0.15 },
        { type: 'image', x: 0.15, y: 0.61, width: 0.25, height: 0.15 },
        { type: 'image', x: 0.45, y: 0.24, width: 0.4, height: 0.52 },
      ],
      [
        { type: 'image', x: 0.15, y: 0.24, width: 0.4, height: 0.52 },
        { type: 'image', x: 0.6, y: 0.24, width: 0.25, height: 0.15 },
        { type: 'image', x: 0.6, y: 0.425, width: 0.25, height: 0.15 },
        { type: 'image', x: 0.6, y: 0.61, width: 0.25, height: 0.15 },
      ],
    ],
    margin: 0,
    spacing: 0,
  },
];

export function getTemplate(id: string): LayoutTemplate | undefined {
  return LAYOUT_TEMPLATES.find((t) => t.id === id);
}

export function listTemplates(category?: string): LayoutTemplate[] {
  if (category) {
    return LAYOUT_TEMPLATES.filter((t) => t.category === category);
  }
  return LAYOUT_TEMPLATES;
}

// ============================================================================
// Shared placement helpers — single source of truth for MCP tools AND the
// editor UI (packages/ui imports these), so app layouts and MCP layouts can
// never drift apart.
// ============================================================================

/** Minimal slot shape: normalized 0-1 geometry. TemplateFrame and the UI's
 *  LayoutSlot both satisfy this. */
export interface SlotLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Mirror slots horizontally within the page: x' = 1 - x - width. Combined
 *  with margin scaling in createFrameFromTemplate this equals a true
 *  absolute mirror (verified: margin + (1-x-w)*effW == pageW - absX - absW). */
export function mirrorSlots<T extends SlotLike>(slots: T[]): T[] {
  return slots.map((s) => ({ ...s, x: 1 - s.x - s.width }));
}

/** Flip slots vertically within the page: y' = 1 - y - height. Grids and
 *  clouds with 4+ photos can be mirrored along BOTH axes — mirrorSlots +
 *  flipSlotsY compose to a 180° rotation. */
export function flipSlotsY<T extends SlotLike>(slots: T[]): T[] {
  return slots.map((s) => ({ ...s, y: 1 - s.y - s.height }));
}

/** Crop of a photo fill-placed into a normalized slot, as a fraction of a
 *  photo dimension (0 = native aspect match). */
export function cropForSlot<P extends { aspectRatio: number }>(
  photo: P,
  slot: SlotLike,
  pageWidth: number,
  pageHeight: number,
): number {
  const fa = (slot.width * pageWidth) / (slot.height * pageHeight);
  const r = fa / photo.aspectRatio;
  return r >= 1 ? 1 - 1 / r : 1 - r;
}

/**
 * Orientation-aware photo→slot assignment: portrait photos get portrait
 * slots, landscape photos get landscape slots (a landscape photo crammed
 * into a portrait frame looks broken in print). Square photos fill whatever
 * remains; leftovers get the most square-ish remaining slots first. Returns
 * assignments in slot order for stable z-order. Photos beyond the slot count
 * are left unassigned (caller counts them as skipped).
 */
export function assignPhotosToSlots<T extends SlotLike, P extends { aspectRatio: number }>(
  photos: P[],
  slots: T[],
  pageWidth: number,
  pageHeight: number,
): { photo: P; slot: T }[] {
  const orientOf = (ar: number): 'portrait' | 'landscape' | 'square' =>
    ar > 1.15 ? 'landscape' : ar < 0.87 ? 'portrait' : 'square';
  const slotOrient = (s: SlotLike) => orientOf((s.width * pageWidth) / (s.height * pageHeight));
  const assignment: { photo: P; slot: T }[] = [];
  const used = new Set<T>();
  for (const o of ['portrait', 'landscape', 'square'] as const) {
    const photosOfO = photos.filter((p) => orientOf(p.aspectRatio) === o);
    const slotsOfO = slots.filter((s) => !used.has(s) && slotOrient(s) === o);
    // Within an orientation class, match each photo to the slot whose aspect
    // is CLOSEST to the photo's (minimizes crop) — layouts bring their own
    // frame aspects, so pick the fitting slot for each photo.
    // Greedy best-match: most-constrained photo (fewest close slots) first.
    const remaining = [...photosOfO];
    const free = [...slotsOfO];
    while (remaining.length > 0 && free.length > 0) {
      let bestPi = 0;
      let bestSi = 0;
      let bestDiff = Infinity;
      for (let pi = 0; pi < remaining.length; pi++) {
        for (let si = 0; si < free.length; si++) {
          const slotAr = (free[si].width * pageWidth) / (free[si].height * pageHeight);
          const diff = Math.abs(Math.log(slotAr / remaining[pi].aspectRatio));
          if (diff < bestDiff) {
            bestDiff = diff;
            bestPi = pi;
            bestSi = si;
          }
        }
      }
      assignment.push({ photo: remaining[bestPi], slot: free[bestSi] });
      used.add(free[bestSi]);
      remaining.splice(bestPi, 1);
      free.splice(bestSi, 1);
    }
  }
  const assignedPhotos = new Set(assignment.map((a) => a.photo));
  const leftoverPhotos = photos.filter((p) => !assignedPhotos.has(p));
  const leftoverSlots = slots
    .filter((s) => !used.has(s))
    .sort(
      (a, b) =>
        Math.abs((a.width * pageWidth) / (a.height * pageHeight) - 1) -
        Math.abs((b.width * pageWidth) / (b.height * pageHeight) - 1),
    );
  leftoverPhotos.forEach((p, i) => {
    const s = leftoverSlots[i];
    if (s) assignment.push({ photo: p, slot: s });
  });
  assignment.sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot));
  return assignment;
}

/** Effective print dpi of a photo fill-placed into a normalized slot. */
export function dpiForSlot<P extends { width: number; height: number }>(
  photo: P,
  slot: SlotLike,
  pageWidth: number,
  pageHeight: number,
): number | null {
  return effectivePrintDpi(
    {
      width: slot.width * pageWidth,
      height: slot.height * pageHeight,
      content: { type: 'image', fit: 'fill' },
    },
    photo,
  );
}

// ============================================================================
// Layout Engine
// ============================================================================

export interface LayoutOptions {
  templateId: string;
  collectionId?: string;
  startPage?: number;
  /** Maximum photos to place (default: all available) */
  maxPhotos?: number;
  /** Whether to skip photos already placed */
  skipUsed?: boolean;
  /** Mirror the template horizontally within the page (default: false) */
  mirror?: boolean;
  /** Flip the template vertically within the page (default: false). Composes
   *  with mirror for a 180° rotation — grids/clouds with 4+ photos can be
   *  mirrored along both axes. */
  mirrorY?: boolean;
  /** Gap size preset: 'small' tightens gaps, 'large' adds breathing room.
   *  Default: 'medium' (template's built-in spacing). */
  gapSize?: GapSize;
  /** Continuous gap scale override (1.0 = default, <1.0 = tighter, >1.0 = larger).
   *  Takes precedence over gapSize when provided. Used by the UI slider. */
  gapScale?: number;
  /**
   * Minimum effective print dpi per placement (default: 300, the Saal Digital
   * target). Photos that would print below this are SKIPPED (not placed) and
   * reported in warnings — never placed large and blurry. Set 0 to disable.
   */
  minDpi?: number;
  /**
   * Maximum fill-crop per placement as a fraction of a photo dimension
   * (default: 0 = disabled). Orientation-aware assignment already avoids
   * opposite-type frames and minimizes crop; set e.g. 0.08 for strict
   * no-crop flows. Layouts with their own frame aspects tolerate moderate
   * crop — raise it deliberately, not by accident.
   */
  maxCrop?: number;
}

export interface LayoutResult {
  pagesCreated: number;
  photosPlaced: number;
  photosSkipped: number;
  errors: string[];
  /** Low print-resolution warnings (effective dpi below target) */
  warnings?: string[];
}

/**
 * Apply a layout template to place photos into pages.
 */
export function applyLayout(
  doc: PhotobookDocument,
  photos: Photo[],
  options: LayoutOptions,
): LayoutResult {
  const template = getTemplate(options.templateId);
  if (!template) {
    return {
      pagesCreated: 0,
      photosPlaced: 0,
      photosSkipped: 0,
      errors: [`Template not found: ${options.templateId}`],
    };
  }
  // Spread-frame templates place ONE frame across the gutter via fillSpread;
  // applyLayout is per-page and cannot express them — refuse instead of
  // creating blank pages from the empty per-page fallback.
  if (template.spreadFrames) {
    return {
      pagesCreated: 0,
      photosPlaced: 0,
      photosSkipped: 0,
      errors: [
        `Template '${options.templateId}' is spread-level (spreadFrames) — apply it with fillSpread on an existing spread`,
      ],
    };
  }

  const result: LayoutResult = {
    pagesCreated: 0,
    photosPlaced: 0,
    photosSkipped: 0,
    errors: [],
  };

  // Filter photos
  let availablePhotos = photos;
  if (options.skipUsed !== false) {
    availablePhotos = photos.filter((p) => p.placements.length === 0 && !p.hidden);
  }
  if (options.maxPhotos) {
    availablePhotos = availablePhotos.slice(0, options.maxPhotos);
  }

  const photosPerPage = template.photoCount;
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const margin = template.margin ?? 0;

  // Calculate effective area (excluding margins)
  const effectiveWidth = pageWidth - 2 * margin;
  const effectiveHeight = pageHeight - 2 * margin;

  // Group photos into pages
  for (let pageStart = 0; pageStart < availablePhotos.length; pageStart += photosPerPage) {
    const pagePhotos = availablePhotos.slice(pageStart, pageStart + photosPerPage);
    if (pagePhotos.length === 0) break;

    // Calculate page number based on existing pages
    const existingPageCount = doc.spreads.reduce((n, s) => n + s.pages.length, 0);
    const pageNumber = existingPageCount + 1;
    const page = createPage(pageNumber);

    // Determine which spread this page belongs to
    let spreadId: string;
    if (doc.page.facingPages && doc.spreads.length > 0) {
      const lastSpread = doc.spreads[doc.spreads.length - 1];
      if (lastSpread.pages.length === 1) {
        // Add to existing spread
        lastSpread.pages.push(page);
        spreadId = lastSpread.id;
      } else {
        // Create new spread
        const newSpread = createSpread([page]);
        doc.spreads.push(newSpread);
        spreadId = newSpread.id;
      }
    } else {
      // Single page per spread
      const newSpread = createSpread([page]);
      doc.spreads.push(newSpread);
      spreadId = newSpread.id;
    }

    // Apply template frames and track placements. Slot assignment is
    // orientation-aware (shared helper — same logic the editor UI uses) and
    // DPI-guarded: photos that would print below minDpi are skipped, never
    // placed large and blurry.
    let slots = options.mirror ? mirrorSlots(template.frames) : template.frames;
    if (options.mirrorY) slots = flipSlotsY(slots);
    if (options.gapSize || options.gapScale !== undefined)
      slots = adjustGapSlots(slots, options.gapSize ?? 'medium', options.gapScale);
    const assignment = assignPhotosToSlots(pagePhotos, slots, pageWidth, pageHeight);
    const minDpi = options.minDpi ?? 300;
    const maxCrop = options.maxCrop ?? 0;

    for (const { photo, slot: templateFrame } of assignment) {
      if (minDpi > 0) {
        const dpi = dpiForSlot(photo, templateFrame, pageWidth, pageHeight);
        if (dpi !== null && dpi < minDpi) {
          result.warnings = result.warnings ?? [];
          result.warnings.push(
            `Low resolution: "${photo.filename}" would print at ~${Math.round(dpi)} dpi in this slot (target ${minDpi}) — skipped`,
          );
          continue;
        }
      }
      if (maxCrop > 0) {
        const crop = cropForSlot(photo, templateFrame, pageWidth, pageHeight);
        if (crop > maxCrop) {
          result.warnings = result.warnings ?? [];
          result.warnings.push(
            `Crop: "${photo.filename}" would be cropped ${(crop * 100).toFixed(0)}% in this slot (cap ${maxCrop * 100}%) — skipped`,
          );
          continue;
        }
      }
      const frame = createFrameFromTemplate(
        templateFrame,
        pageWidth,
        pageHeight,
        margin,
        effectiveWidth,
        effectiveHeight,
        photo,
      );

      const addedFrame = addFrameToPage(page, frame);

      // Track placement (now the page is in a spread, so we can find the page number)
      trackPlacement(doc, photo.id, spreadId, page.id, addedFrame.id);

      result.photosPlaced++;
    }

    result.pagesCreated++;
  }

  result.photosSkipped = photos.length - availablePhotos.length - result.photosPlaced;

  return result;
}

function createFrameFromTemplate(
  templateFrame: TemplateFrame,
  _pageWidth: number,
  _pageHeight: number,
  margin: number,
  effectiveWidth: number,
  effectiveHeight: number,
  photo?: Photo,
): Omit<Frame, 'id'> {
  // Calculate absolute position and size
  const x = margin + templateFrame.x * effectiveWidth;
  const y = margin + templateFrame.y * effectiveHeight;
  const width = templateFrame.width * effectiveWidth;
  const height = templateFrame.height * effectiveHeight;

  // Build constraints
  const constraints: FrameConstraints = { ...templateFrame.constraints };
  if (photo && templateFrame.type === 'image') {
    // Auto-detect native aspect ratio if not specified
    if (!constraints.aspectRatio && !constraints.aspectRatioPreset) {
      constraints.aspectRatioPreset = 'native';
      constraints.aspectRatio = photo.aspectRatio;
    }
  }

  // Build content based on frame type
  let content: Frame['content'];
  if (templateFrame.type === 'image' && photo) {
    content = {
      type: 'image',
      photoId: photo.id,
      fit: 'fill',
    };
  } else if (templateFrame.type === 'text') {
    content = {
      type: 'text',
      text: templateFrame.defaultText ?? '',
      paragraphStyleId: templateFrame.paragraphStyleId,
    };
  } else {
    content = {
      type: 'shape',
      shape: 'rectangle',
    };
  }

  return {
    type: templateFrame.type,
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: 0,
    content,
    constraints,
    style: templateFrame.style,
  };
}

// ============================================================================
// Auto-Layout (Smart)
// ============================================================================

export interface AutoLayoutOptions {
  /** Prefer orientation matching (portrait photos on portrait slots, etc.) — default true */
  matchOrientation?: boolean;
  /** Minimum photos per page */
  minPerPage?: number;
  /** Maximum photos per page */
  maxPerPage?: number;
  /** Collection to layout (default: all) */
  collectionId?: string;
  /** Mirror every applied template horizontally (default: false) */
  mirror?: boolean;
  /** Flip every applied template vertically (default: false) */
  mirrorY?: boolean;
  /** Gap size preset for all applied templates (default: 'medium') */
  gapSize?: GapSize;
  /** Continuous gap scale override (1.0 = default). Takes precedence over gapSize. */
  gapScale?: number;
  /** Minimum effective print dpi per placement (default: 300; 0 disables) */
  minDpi?: number;
  /** Maximum fill-crop per placement (default: 0 = disabled) */
  maxCrop?: number;
}

/**
 * Automatically select and apply the best layout template
 * based on photo count, orientation, and aspect ratios.
 */
export function autoLayout(doc: PhotobookDocument, options: AutoLayoutOptions = {}): LayoutResult {
  // Collect available photos
  let photos: Photo[] = [];
  for (const collection of doc.collections) {
    if (options.collectionId && collection.id !== options.collectionId) continue;
    photos.push(...collection.photos.filter((p) => p.placements.length === 0 && !p.hidden));
  }

  if (photos.length === 0) {
    return {
      pagesCreated: 0,
      photosPlaced: 0,
      photosSkipped: 0,
      errors: ['No unused photos available'],
    };
  }

  const totalResult: LayoutResult = {
    pagesCreated: 0,
    photosPlaced: 0,
    photosSkipped: 0,
    errors: [],
  };

  // Strategy: use appropriate grid based on count and orientation
  let remaining = [...photos];

  // Orientation-aware batching (default on): group photos by orientation so
  // each page's batch is orientation-homogeneous and slots can match.
  if (options.matchOrientation !== false) {
    const rank = (p: Photo) => (p.aspectRatio < 0.87 ? 0 : p.aspectRatio > 1.15 ? 1 : 2);
    remaining.sort((a, b) => rank(a) - rank(b));
  }

  while (remaining.length > 0) {
    let templateId: string;
    let batchSize: number;

    if (remaining.length === 1) {
      templateId = 'full-bleed';
      batchSize = 1;
    } else if (remaining.length === 2) {
      const avgRatio = (remaining[0].aspectRatio + remaining[1].aspectRatio) / 2;
      templateId = avgRatio >= 1 ? 'grid-2-horizontal-spaced' : 'grid-2-vertical-spaced';
      batchSize = 2;
    } else if (remaining.length <= 4) {
      templateId = 'grid-2x2-spaced';
      batchSize = Math.min(4, remaining.length);
    } else if (remaining.length <= 6) {
      templateId = 'grid-3x2-spaced';
      batchSize = Math.min(6, remaining.length);
    } else {
      templateId = 'grid-3x3-spaced';
      batchSize = Math.min(9, remaining.length);
    }

    const batch = remaining.slice(0, batchSize);
    const result = applyLayout(doc, batch, {
      templateId,
      skipUsed: false,
      mirror: options.mirror,
      mirrorY: options.mirrorY,
      gapSize: options.gapSize,
      gapScale: options.gapScale,
      minDpi: options.minDpi,
      maxCrop: options.maxCrop,
    });

    totalResult.pagesCreated += result.pagesCreated;
    totalResult.photosPlaced += result.photosPlaced;
    totalResult.errors.push(...result.errors);
    if (result.warnings?.length) {
      totalResult.warnings = totalResult.warnings ?? [];
      totalResult.warnings.push(...result.warnings);
    }

    remaining = remaining.slice(batchSize);
  }

  return totalResult;
}

// ============================================================================
// Aspect Ratio Helpers
// ============================================================================

export const ASPECT_RATIO_PRESETS: Record<string, number> = {
  '1:1': 1,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '4:5': 4 / 5,
  '5:4': 5 / 4,
  golden: 1.618,
};

export function getAspectRatio(preset: string): number | undefined {
  return ASPECT_RATIO_PRESETS[preset];
}

export function closestAspectRatioPreset(ratio: number): string {
  let closest = '1:1';
  let minDiff = Infinity;
  for (const [preset, value] of Object.entries(ASPECT_RATIO_PRESETS)) {
    const diff = Math.abs(ratio - value);
    if (diff < minDiff) {
      minDiff = diff;
      closest = preset;
    }
  }
  return closest;
}

/**
 * Calculate frame dimensions that match a target aspect ratio
 * while fitting within maximum bounds.
 */
export function fitToAspectRatio(
  maxWidth: number,
  maxHeight: number,
  targetRatio: number,
): { width: number; height: number } {
  const maxRatio = maxWidth / maxHeight;

  if (targetRatio > maxRatio) {
    // Width-constrained
    return { width: maxWidth, height: maxWidth / targetRatio };
  } else {
    // Height-constrained
    return { width: maxHeight * targetRatio, height: maxHeight };
  }
}

// ============================================================================
// Fill an existing spread with photos
// ============================================================================

export interface FillSpreadOptions {
  templateId: string;
  /** Maximum photos to place (default: all available) */
  maxPhotos?: number;
  /**
   * Mirror the template horizontally (default: false). For spread-level
   * templates (template.pages) this SWAPS the page sides — a hero that was
   * on the left moves to the right — and mirrors geometry within each page.
   * For per-page templates it mirrors within each page.
   */
  mirror?: boolean;
  /** Flip the template vertically within each page (default: false) */
  mirrorY?: boolean;
  /** Gap size preset: 'small' tightens gaps, 'large' adds breathing room.
   *  Default: 'medium' (template's built-in spacing). */
  gapSize?: GapSize;
  /** Continuous gap scale override (1.0 = default). Takes precedence over gapSize. */
  gapScale?: number;
  /**
   * Minimum effective print dpi per placement (default: 300, the Saal Digital
   * target). Photos that would print below this are SKIPPED (not placed) and
   * reported in warnings. Set 0 to disable.
   */
  minDpi?: number;
  /** Maximum fill-crop per placement (default: 0 = disabled) */
  maxCrop?: number;
}

/**
 * Fill the pages of an existing content spread with photos using a layout
 * template. Each page receives up to `template.photoCount` photos (page 0
 * gets the first batch, page 1 the next, ...). Only unused photos are placed;
 * placements are tracked. The cover spread cannot be filled this way.
 */
export function fillSpread(
  doc: PhotobookDocument,
  spreadIndex: number,
  photos: Photo[],
  options: FillSpreadOptions,
): LayoutResult {
  const spread = doc.spreads[spreadIndex];
  if (!spread) throw new Error(`Spread index ${spreadIndex} out of range`);
  if (spread.type === 'cover') {
    throw new Error(
      'Cannot fill the cover spread — use photobook_move_page_frames to add content to cover panels',
    );
  }

  const template = getTemplate(options.templateId);
  if (!template) throw new Error(`Template not found: ${options.templateId}`);

  let available = photos.filter((p) => p.placements.length === 0 && !p.hidden);
  if (options.maxPhotos !== undefined) {
    available = available.slice(0, options.maxPhotos);
  }

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const margin = template.margin ?? 0;
  const effectiveWidth = pageWidth - 2 * margin;
  const effectiveHeight = pageHeight - 2 * margin;
  const minDpi = options.minDpi ?? 300;

  const result: LayoutResult = {
    pagesCreated: 0,
    photosPlaced: 0,
    photosSkipped: 0,
    errors: [],
    warnings: [],
  };

  // Spread-level templates define per-page geometry (`pages`); per-page
  // templates fall back to `frames` with photoCount photos per page.
  // Mirroring a spread template SWAPS the page sides: a full-page design
  // can sit left OR right, chosen per photos and pace.
  const pageCount = spread.pages.length;
  const framesForPage = (pageIndex: number): TemplateFrame[] => {
    if (template.pages) {
      const srcIndex = options.mirror ? pageCount - 1 - pageIndex : pageIndex;
      return template.pages[srcIndex] ?? template.pages[pageIndex] ?? template.frames;
    }
    return template.frames;
  };

  // Spread-frame templates (template.spreadFrames): ONE continuous frame
  // across the gutter, landing in spread.frames (spread coordinates, #70) —
  // not on either page. Geometry is normalized to the full spread width, so
  // the shared helpers take spreadWidth where they would take pageWidth.
  if (template.spreadFrames) {
    const spreadWidth = pageWidth * pageCount;
    let slots = options.mirror ? mirrorSlots(template.spreadFrames) : template.spreadFrames;
    if (options.mirrorY) slots = flipSlotsY(slots);
    // Gap presets scale their deltas by the PAGE aspect — meaningless
    // against spread-width normalization — so gapSize/gapScale are ignored
    // here; spread-frame templates carry their own margins.
    const imageSlots = slots.filter((f) => f.type === 'image');
    const batch = available.slice(0, imageSlots.length);
    const assignment = assignPhotosToSlots(batch, imageSlots, spreadWidth, pageHeight);
    const maxCrop = options.maxCrop ?? 0;
    for (const { photo, slot } of assignment) {
      if (minDpi > 0) {
        const dpi = dpiForSlot(photo, slot, spreadWidth, pageHeight);
        if (dpi !== null && dpi < minDpi) {
          result.warnings!.push(
            `Low resolution: "${photo.filename}" would print at ~${Math.round(dpi)} dpi in the spread frame (target ${minDpi}) — skipped`,
          );
          continue;
        }
      }
      if (maxCrop > 0) {
        const crop = cropForSlot(photo, slot, spreadWidth, pageHeight);
        if (crop > maxCrop) {
          result.warnings!.push(
            `Crop: "${photo.filename}" would be cropped ${(crop * 100).toFixed(0)}% in the spread frame (cap ${maxCrop * 100}%) — skipped`,
          );
          continue;
        }
      }
      // margin 0 + effective = full spread: normalized slot → spread points.
      const frame = createFrameFromTemplate(
        slot,
        spreadWidth,
        pageHeight,
        0,
        spreadWidth,
        pageHeight,
        photo,
      );
      const addedFrame = addFrameToSpread(spread, frame);
      // Placements are page-keyed; a spread frame belongs to the spread, so
      // it is recorded against the spread's first page (the page the auditor
      // flags spread-frame issues on).
      trackPlacement(doc, photo.id, spread.id, spread.pages[0].id, addedFrame.id);
      result.photosPlaced++;
    }
    if (batch.length > 0) result.pagesCreated++;
    result.photosSkipped = available.length - result.photosPlaced;
    return result;
  }

  let offset = 0;
  spread.pages.forEach((page, pageIndex) => {
    const pageFrames = framesForPage(pageIndex);
    let slots = options.mirror ? mirrorSlots(pageFrames) : pageFrames;
    if (options.mirrorY) slots = flipSlotsY(slots);
    if (options.gapSize || options.gapScale !== undefined)
      slots = adjustGapSlots(slots, options.gapSize ?? 'medium', options.gapScale);
    // Only image slots receive photos (the old positional loop could land a
    // photo on a text-frame slot of editorial templates).
    const imageSlots = slots.filter((f) => f.type === 'image');
    const count = template.pages ? imageSlots.length : template.photoCount;
    const batch = available.slice(offset, offset + count);
    offset += count;

    // Orientation-aware assignment (shared with applyLayout and the editor
    // UI) + DPI guard: low-res photos are skipped, not placed.
    const assignment = assignPhotosToSlots(batch, imageSlots, pageWidth, pageHeight);
    const maxCrop = options.maxCrop ?? 0;
    for (const { photo, slot } of assignment) {
      if (minDpi > 0) {
        const dpi = dpiForSlot(photo, slot, pageWidth, pageHeight);
        if (dpi !== null && dpi < minDpi) {
          result.warnings!.push(
            `Low resolution: "${photo.filename}" on page ${page.number} would print at ~${Math.round(dpi)} dpi (target ${minDpi}) — skipped`,
          );
          continue;
        }
      }
      if (maxCrop > 0) {
        const crop = cropForSlot(photo, slot, pageWidth, pageHeight);
        if (crop > maxCrop) {
          result.warnings!.push(
            `Crop: "${photo.filename}" on page ${page.number} would be cropped ${(crop * 100).toFixed(0)}% (cap ${maxCrop * 100}%) — skipped`,
          );
          continue;
        }
      }
      const frame = createFrameFromTemplate(
        slot,
        pageWidth,
        pageHeight,
        margin,
        effectiveWidth,
        effectiveHeight,
        photo,
      );
      const addedFrame = addFrameToPage(page, frame);
      trackPlacement(doc, photo.id, spread.id, page.id, addedFrame.id);
      result.photosPlaced++;
    }
    if (batch.length > 0) result.pagesCreated++;
  });

  result.photosSkipped = available.length - result.photosPlaced;
  return result;
}

export * from './imageGeometry.js';
