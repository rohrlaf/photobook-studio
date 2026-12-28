import type { PhotobookDocument, Frame, Photo } from '@photobook/types';
import { effectivePrintDpi } from '../layout/printDpi.js';

/**
 * Deterministic photobook quality audit — the mechanical half of the review
 * guard. Encodes the universal quality bar: violations here are NOT taste,
 * they are generic print-photobook defects that must be
 * fixed before a book is shown for review.
 *
 * Runs on ANY document (generated or hand-edited in the app). The CLI wrapper
 * is scripts/audit-book.mjs; the MCP tool is photobook_audit; both call this
 * module so script, MCP and tests can never drift apart.
 *
 * Checks:
 *   DPI      effective print dpi below target (300; panoramas 240)
 *   CROP     fill-crop above the cap (default 8% of a photo dimension)
 *   ORIENT   orientation mismatch (portrait photo in a landscape frame or vice
 *            versa) beyond a small tolerance
 *   MARGINS  unequal left/right block margins on a page (> 1.5 pt)
 *   GAPS     inter-frame gaps deviating from the book's modal gap (> 1.5 pt).
 *            Deliberate large gaps are accepted when they are an integer
 *            multiple of the modal gap (e.g. 2x for sparse two-frame columns
 *            that should "breathe"); anything else reads as a mistake
 *   VOID     one-sided vertical void (|top - bottom| > 45% of page height)
 *   WHITE    page ink < 35% while the largest frame < 25% of the page
 *            ("small pictures + lots of white")
 *   TINY     any frame < 4.5% of the page area
 *   BLANK    content page (number > 1) with no frames at all — mid-book blank
 *            pages read as mistakes (page 1 may be intentionally blank)
 *   AXIS     facing pages share no horizontal axis (top/bottom/center) within
 *            1 pt — spreads are the design unit, not single pages
 *   PURITY   a page mixes photos from different location bins (only when a
 *            location mapping is provided)
 *   REPEAT   consecutive spreads with identical layout geometry
 *   COLS     near-miss column geometry within a page: two side-by-side column
 *            groups whose widths differ but not clearly (< 25% relative), or
 *            whose tops/bottoms differ by more than the tolerance but less
 *            than 40 pt — near-misses read as mistakes, not as design.
 *            Repeated justified rows (same y positions across groups) are
 *            row layouts, not columns, and are exempt from the width check
 *   TITLE_SIDE (opt-in via requireTitleLeft) a chapter-title-like text frame
 *            (fontSize >= 20) sits on the right page while the left page
 *            carries images of the SAME section — reading order expects the
 *            title on the page where the section starts. With a location
 *            mapping, a left page from a different bin (mid-spread section
 *            start) is accepted
 *   MISSING  placed photo whose file does not resolve (CLI wrapper only —
 *            needs filesystem access; catches blank-rendering books)
 *
 * Spread-level frames (Spread.frames — one frame spanning both pages across
 * the gutter) are audited as SINGLE frames in spread coordinates: DPI /
 * CROP / ORIENT / TINY flag on the spread's first page, and their overlap
 * with each page counts toward BLANK / WHITE / AXIS / PURITY. Per-page
 * checks (MARGINS / GAPS / VOID / COLS) look at page frames only.
 */

export interface AuditOptions {
  /** Minimum effective print dpi for regular frames (default 300) */
  dpiMin?: number;
  /** Minimum effective print dpi for panoramas (default 240) */
  dpiPano?: number;
  /** Maximum fill-crop as a fraction of a photo dimension (default 0.08) */
  cropCap?: number;
  /** Point tolerance for margins/gaps/axes (default 1.5) */
  tolerance?: number;
  /**
   * Optional location mapping: filename (or filename without extension) ->
   * location bin label. Enables the PURITY check.
   */
  locations?: Record<string, string>;
  /**
   * Opt-in reading-order check (TITLE_SIDE): chapter-title-like text frames
   * (fontSize >= 20) must sit on the LEFT page of a spread. Default false —
   * this is a house style, not a universal print defect.
   */
  requireTitleLeft?: boolean;
}

export interface AuditViolation {
  /** Page number the violation was found on (first page of the spread for AXIS/REPEAT) */
  page: number;
  code:
    | 'DPI'
    | 'CROP'
    | 'ORIENT'
    | 'MARGINS'
    | 'GAPS'
    | 'VOID'
    | 'WHITE'
    | 'TINY'
    | 'BLANK'
    | 'AXIS'
    | 'PURITY'
    | 'REPEAT'
    | 'COLS'
    | 'TITLE_SIDE'
    | 'MISSING';
  message: string;
}

/** Frame shape as actually stored in documents: image content may carry
 *  contentScale/offset/anchor fields beyond the declared ImageContent type
 *  (generated documents use them for panos and fine positioning). Same
 *  workaround as printDpi.ts. */
interface FrameLike {
  width: number;
  height: number;
  content: {
    type: string;
    fit?: string;
    contentScale?: number;
    offsetX?: number;
    offsetY?: number;
    anchorX?: number;
    anchorY?: number;
  };
}

function isPano(frame: Frame, pageWidth: number): boolean {
  // Geometric: spans well beyond one page. Marker: generated documents mark
  // spread-panoramas with contentScale on half-frames.
  const c = frame.content as FrameLike['content'];
  return frame.width > 1.5 * pageWidth || (c.type === 'image' && c.contentScale !== undefined);
}

/** Fill-crop as a fraction of a photo dimension (0 for fit frames). */
function cropPct(photo: Photo, frameW: number, frameH: number, fit?: string): number {
  if (fit === 'fit' || fit === 'center') return 0;
  const fa = frameW / frameH;
  const ar = photo.aspectRatio;
  const r = fa / ar;
  return r >= 1 ? 1 - 1 / r : 1 - r;
}

export function auditDocument(
  doc: PhotobookDocument,
  options: AuditOptions = {},
): AuditViolation[] {
  const dpiMin = options.dpiMin ?? 300;
  const dpiPano = options.dpiPano ?? 240;
  const cropCap = options.cropCap ?? 0.08;
  const TOL = options.tolerance ?? 1.5;
  const locations = options.locations;
  const requireTitleLeft = options.requireTitleLeft ?? false;

  const PW = doc.page.width;
  const PH = doc.page.height;
  const PAGE_AREA = PW * PH;

  const photos = new Map<string, Photo>();
  for (const c of doc.collections) for (const p of c.photos) photos.set(p.id, p);

  const locOf = (ph: Photo): string => {
    if (!locations) return ph.collectionId;
    const base = ph.filename.replace(/\.[^.]+$/, '');
    return locations[ph.filename] ?? locations[base] ?? ph.collectionId;
  };

  const violations: AuditViolation[] = [];
  const flag = (page: number, code: AuditViolation['code'], message: string) =>
    violations.push({ page, code, message });

  // Modal gap across the book (inter-frame gaps between overlapping neighbors)
  const gaps: number[] = [];
  for (const s of doc.spreads) {
    if (s.type === 'cover') continue;
    for (const p of s.pages) {
      const fs = p.frames.filter((f) => f.type === 'image' && !(f.width === PW && f.height === PH));
      for (let i = 0; i < fs.length; i++) {
        for (let j = i + 1; j < fs.length; j++) {
          const a = fs[i];
          const b = fs[j];
          const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          if (oy > 0.5 * Math.min(a.height, b.height)) {
            const g = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
            if (g > 0 && g < 120) gaps.push(g);
          }
          const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          if (ox > 0.5 * Math.min(a.width, b.width)) {
            const g = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
            if (g > 0 && g < 120) gaps.push(g);
          }
        }
      }
    }
  }
  const freq = new Map<number, number>();
  for (const g of gaps) {
    const r = Math.round(g);
    freq.set(r, (freq.get(r) ?? 0) + 1);
  }
  let G = 17;
  let bestCount = 0;
  for (const [g, count] of freq) {
    if (count > bestCount) {
      bestCount = count;
      G = g;
    }
  }

  let prevSig: string | null = null;

  for (const s of doc.spreads) {
    if (s.type === 'cover') continue;
    const pages = s.pages;
    const pnums = pages.map((p) => p.number);
    const hasText = pages.some((p) => p.frames.some((f) => f.type === 'text'));
    const hasFull = pages.some((p) =>
      p.frames.some((f) => f.type === 'image' && f.width === PW && f.height === PH),
    );

    // ── Spread-level frames (Spread.frames) ──
    // ONE frame in spread coordinates spanning both pages across the gutter.
    // Audited as a single frame — this is what makes a cross-gutter panorama
    // auditor-clean, where the old two-matched-page-frames workaround caused
    // false per-page CROP/ORIENT/MARGINS flags. Cover spreads are skipped
    // entirely above, so cover spread frames are not audited (same as cover
    // pages today).
    const spreadImgs = (s.frames ?? []).filter((f) => f.type === 'image');
    // Page x-offsets in spread coordinates (content spreads have uniform
    // page-width panels; the vertical axis is shared with page frames).
    const pageOffsets: number[] = [];
    let acc = 0;
    for (const _p of pages) {
      pageOffsets.push(acc);
      acc += PW;
    }
    const spreadW = acc;

    // DPI / CROP / ORIENT / TINY for spread frames, flagged on the spread's
    // first page. CROP and ORIENT are evaluated honestly against the REAL
    // frame (no pano exemption — unlike the old contentScale-marked halves,
    // a spread frame's geometry is the truth).
    for (const f of spreadImgs) {
      const c = f.content as FrameLike['content'];
      if (c.type !== 'image') continue;
      const ph = photos.get((c as { photoId?: string }).photoId ?? '');
      if (!ph) continue;
      const pano = f.width > 1.5 * PW; // geometric pano check, spread coords
      const dpi = effectivePrintDpi(f as unknown as FrameLike, ph);
      if (dpi !== null && dpi < (pano ? dpiPano : dpiMin)) {
        flag(
          pnums[0],
          'DPI',
          `${ph.filename} prints at ~${Math.round(dpi)} dpi (target ${pano ? dpiPano : dpiMin})`,
        );
      }
      const fa = f.width / f.height;
      const cp = cropPct(ph, f.width, f.height, c.fit);
      if (cp > cropCap + 0.005) {
        flag(
          pnums[0],
          'CROP',
          `${ph.filename} crop ${(cp * 100).toFixed(1)}% (cap ${cropCap * 100}%)`,
        );
      }
      const ar = ph.aspectRatio;
      if ((ar - 1) * (fa - 1) < 0 && Math.abs(ar - fa) > 0.15) {
        flag(
          pnums[0],
          'ORIENT',
          `${ph.filename} photo ar ${ar.toFixed(2)} in frame ar ${fa.toFixed(2)}`,
        );
      }
      if ((f.width * f.height) / (spreadW * PH) < 0.045) {
        flag(
          pnums[0],
          'TINY',
          `spread frame ${f.width.toFixed(0)}x${f.height.toFixed(0)} < 4.5% of spread`,
        );
      }
    }

    const pageBlocks: ({ y0: number; y1: number } | null)[] = [];

    for (const [pi, p] of pages.entries()) {
      const pn = p.number;
      const imgs = p.frames.filter((f) => f.type === 'image');

      // Overlap of spread-level frames with this page (area in pt²) — counts
      // as page content for BLANK/WHITE/AXIS/PURITY.
      const px0 = pageOffsets[pi];
      const px1 = px0 + PW;
      const overlaps = spreadImgs
        .map((f) => {
          const ox = Math.min(f.x + f.width, px1) - Math.max(f.x, px0);
          const oy = Math.min(f.y + f.height, PH) - Math.max(f.y, 0);
          return { f, area: Math.max(0, ox) * Math.max(0, oy) };
        })
        .filter((o) => o.area > 0);

      // BLANK: mid-book page with no frames at all (page 1 may be intentional);
      // a spread-level frame covering the page counts as content.
      if (p.frames.length === 0 && overlaps.length === 0 && pn > 1) {
        flag(pn, 'BLANK', 'empty content page mid-book');
      }
      if (imgs.length === 0) {
        if (overlaps.length > 0) {
          // No page frames, but spread-level coverage: the covered vertical
          // extent is the page block (AXIS) and the covered area the ink
          // (WHITE). Per-page frame checks (MARGINS/GAPS/COLS/VOID) don't
          // apply — there are no page frames to check.
          const covY0 = Math.min(...overlaps.map((o) => o.f.y));
          const covY1 = Math.max(...overlaps.map((o) => o.f.y + o.f.height));
          const covInk = overlaps.reduce((sum, o) => sum + o.area, 0) / PAGE_AREA;
          const covMaxf = Math.max(...overlaps.map((o) => o.area / PAGE_AREA));
          if (covInk < 0.35 && covMaxf < 0.25) {
            flag(
              pn,
              'WHITE',
              `ink ${(covInk * 100).toFixed(0)}%, largest frame ${(covMaxf * 100).toFixed(0)}%`,
            );
          }
          pageBlocks.push({ y0: covY0, y1: covY1 });
        } else {
          pageBlocks.push(null);
        }
        continue;
      }

      // DPI / CROP / ORIENT
      for (const f of imgs) {
        const c = f.content as FrameLike['content'];
        if (c.type !== 'image') continue;
        const ph = photos.get((c as { photoId?: string }).photoId ?? '');
        if (!ph) continue;
        const pano = isPano(f, PW);
        const dpi = effectivePrintDpi(f as unknown as FrameLike, ph);
        if (dpi !== null && dpi < (pano ? dpiPano : dpiMin)) {
          flag(
            pn,
            'DPI',
            `${ph.filename} prints at ~${Math.round(dpi)} dpi (target ${pano ? dpiPano : dpiMin})`,
          );
        }
        // Panoramas span both pages: measure crop/orientation against the spread
        const fa = pano ? (2 * PW) / PH : f.width / f.height;
        const cp = pano ? cropPct(ph, fa * PH, PH, c.fit) : cropPct(ph, f.width, f.height, c.fit);
        if (cp > cropCap + 0.005 && !pano) {
          flag(pn, 'CROP', `${ph.filename} crop ${(cp * 100).toFixed(1)}% (cap ${cropCap * 100}%)`);
        }
        const ar = ph.aspectRatio;
        if (!pano && (ar - 1) * (fa - 1) < 0 && Math.abs(ar - fa) > 0.15) {
          flag(
            pn,
            'ORIENT',
            `${ph.filename} photo ar ${ar.toFixed(2)} in frame ar ${fa.toFixed(2)}`,
          );
        }
      }

      // MARGINS: left/right block margins must be equal (skip full-bleed pages)
      const fullBleedPage = imgs.some((f) => f.width === PW && f.height === PH);
      if (!fullBleedPage) {
        const x0 = Math.min(...imgs.map((f) => f.x));
        const x1 = Math.max(...imgs.map((f) => f.x + f.width));
        if (Math.abs(x0 - (PW - x1)) > TOL) {
          flag(pn, 'MARGINS', `left ${x0.toFixed(1)} vs right ${(PW - x1).toFixed(1)}`);
        }
      }

      // GAPS vs modal
      const fs = imgs.filter((f) => !(f.width === PW && f.height === PH));
      for (let i = 0; i < fs.length; i++) {
        for (let j = i + 1; j < fs.length; j++) {
          const a = fs[i];
          const b = fs[j];
          const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          let g: number | null = null;
          if (oy > 0.5 * Math.min(a.height, b.height)) {
            g = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
          } else if (ox > 0.5 * Math.min(a.width, b.width)) {
            g = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
          }
          if (g !== null && g > 0 && g < 120) {
            // accept integer multiples of the modal gap (deliberate large gaps)
            const k = Math.max(1, Math.round(g / G));
            if (Math.abs(g - k * G) > TOL) {
              flag(pn, 'GAPS', `gap ${g.toFixed(1)} vs modal ${G} (or a multiple of it)`);
            }
          }
        }
      }

      // VOID / WHITE / TINY
      const y0 = Math.min(...imgs.map((f) => f.y));
      const y1 = Math.max(...imgs.map((f) => f.y + f.height));
      if (!fullBleedPage && Math.abs(y0 - (PH - y1)) > 0.45 * PH) {
        flag(pn, 'VOID', `top ${y0.toFixed(0)} vs bottom ${(PH - y1).toFixed(0)} (one-sided)`);
      }
      // Ink includes spread-level frame coverage overlapping this page.
      const ink =
        (imgs.reduce((sum, f) => sum + f.width * f.height, 0) +
          overlaps.reduce((sum, o) => sum + o.area, 0)) /
        PAGE_AREA;
      const maxf = Math.max(
        0,
        ...imgs.map((f) => (f.width * f.height) / PAGE_AREA),
        ...overlaps.map((o) => o.area / PAGE_AREA),
      );
      if (ink < 0.35 && maxf < 0.25) {
        flag(
          pn,
          'WHITE',
          `ink ${(ink * 100).toFixed(0)}%, largest frame ${(maxf * 100).toFixed(0)}%`,
        );
      }
      for (const f of imgs) {
        if ((f.width * f.height) / PAGE_AREA < 0.045) {
          flag(pn, 'TINY', `frame ${f.width.toFixed(0)}x${f.height.toFixed(0)} < 4.5% of page`);
        }
      }

      // COLS: near-miss column geometry within the page. Cluster frames into
      // columns (same x and width within 2 pt); with exactly two side-by-side
      // column groups, widths must be equal or clearly asymmetric (>= 25%
      // relative difference), and tops/bottoms must align within the tolerance
      // or differ deliberately (>= 40 pt). Near-misses read as mistakes.
      if (!fullBleedPage && imgs.length >= 4) {
        const cols: { x: number; w: number; top: number; bottom: number; n: number }[] = [];
        const colFrames = new Map<(typeof cols)[number], { y: number; h: number }[]>();
        for (const f of imgs) {
          const col = cols.find((c) => Math.abs(c.x - f.x) <= 2 && Math.abs(c.w - f.width) <= 2);
          if (col) {
            col.top = Math.min(col.top, f.y);
            col.bottom = Math.max(col.bottom, f.y + f.height);
            col.n++;
            colFrames.get(col)!.push({ y: f.y, h: f.height });
          } else {
            const c = { x: f.x, w: f.width, top: f.y, bottom: f.y + f.height, n: 1 };
            cols.push(c);
            colFrames.set(c, [{ y: f.y, h: f.height }]);
          }
        }
        const stacked = cols.filter((c) => c.n >= 2).sort((a, b) => a.x - b.x);
        if (stacked.length === 2) {
          const [c1, c2] = stacked;
          // Row-layout artifact: when every frame in one cluster has a
          // counterpart in the other cluster at the same y AND height, the
          // "columns" are actually repeated justified rows (whose left/right
          // frames legitimately have different widths) — not a column layout.
          const f1 = colFrames.get(c1) ?? [];
          const f2 = colFrames.get(c2) ?? [];
          const matches = (a: { y: number; h: number }, b: { y: number; h: number }) =>
            Math.abs(a.y - b.y) <= 2 && Math.abs(a.h - b.h) <= 2;
          const rowArtifact =
            f1.length > 0 &&
            f1.every((a) => f2.some((b) => matches(a, b))) &&
            f2.every((b) => f1.some((a) => matches(a, b)));
          if (!rowArtifact) {
            const dw = Math.abs(c1.w - c2.w);
            if (dw > 2 && dw / Math.max(c1.w, c2.w) < 0.25) {
              flag(
                pn,
                'COLS',
                `near-miss column widths ${c1.w.toFixed(0)} vs ${c2.w.toFixed(0)} pt`,
              );
            }
            const dt = Math.abs(c1.top - c2.top);
            if (dt > TOL && dt < 40) {
              flag(
                pn,
                'COLS',
                `near-miss column tops ${c1.top.toFixed(0)} vs ${c2.top.toFixed(0)} pt`,
              );
            }
            const db = Math.abs(c1.bottom - c2.bottom);
            if (db > TOL && db < 40) {
              flag(
                pn,
                'COLS',
                `near-miss column bottoms ${c1.bottom.toFixed(0)} vs ${c2.bottom.toFixed(0)} pt`,
              );
            }
          }
        }
      }

      // PURITY (only with a location mapping)
      if (locations) {
        const locs = new Set<string>();
        for (const f of imgs) {
          const c = f.content as FrameLike['content'];
          const ph = photos.get((c as { photoId?: string }).photoId ?? '');
          if (ph) locs.add(locOf(ph));
        }
        // Spread-level frames overlapping this page count too.
        for (const o of overlaps) {
          const c = o.f.content as FrameLike['content'];
          const ph = photos.get((c as { photoId?: string }).photoId ?? '');
          if (ph) locs.add(locOf(ph));
        }
        if (locs.size > 1) {
          flag(pn, 'PURITY', `mixes ${[...locs].sort().join(' + ')}`);
        }
      }

      pageBlocks.push({ y0, y1 });
    }

    // TITLE_SIDE (opt-in): a chapter-title-like text frame on the right page
    // while the left page carries images of the SAME section breaks reading
    // order (the section started left, so the title must not sit right).
    // With a location mapping, a left page from a DIFFERENT bin is a
    // legitimate mid-spread section start (previous section's tail) and is
    // not flagged. Without a mapping the check stays conservative (flags).
    if (requireTitleLeft && pages.length === 2) {
      const titleOnRight = pages[1].frames.some(
        (f) => f.type === 'text' && (f.content as { fontSize?: number }).fontSize! >= 20,
      );
      const leftImgs = pages[0].frames.filter((f) => f.type === 'image');
      if (titleOnRight && leftImgs.length > 0) {
        let sameSection = true;
        if (locations) {
          const binsOf = (frames: Frame[]) =>
            new Set(
              frames
                .map((f) => {
                  const c = f.content as FrameLike['content'];
                  const ph = photos.get((c as { photoId?: string }).photoId ?? '');
                  return ph ? locOf(ph) : null;
                })
                .filter((b): b is string => b !== null),
            );
          const leftBins = binsOf(leftImgs);
          const rightBins = binsOf(pages[1].frames.filter((f) => f.type === 'image'));
          sameSection = rightBins.size === 0 || [...leftBins].some((b) => rightBins.has(b));
        }
        if (sameSection) {
          flag(
            pnums[1],
            'TITLE_SIDE',
            `title-like text on right page ${pnums[1]} while left page ${pnums[0]} carries images of the same section`,
          );
        }
      }
    }

    // AXIS: facing pages must share >= 1 horizontal axis (skip text/full-bleed)
    if (!hasText && !hasFull && pageBlocks.length === 2 && pageBlocks[0] && pageBlocks[1]) {
      const [b0, b1] = pageBlocks as [{ y0: number; y1: number }, { y0: number; y1: number }];
      const c0 = (b0.y0 + b0.y1) / 2;
      const c1 = (b1.y0 + b1.y1) / 2;
      if (!(Math.abs(b0.y0 - b1.y0) < 1 || Math.abs(b0.y1 - b1.y1) < 1 || Math.abs(c0 - c1) < 1)) {
        flag(
          pnums[0],
          'AXIS',
          `pages ${pnums.join('/')} share no axis (tops ${b0.y0.toFixed(0)}/${b1.y0.toFixed(0)}, centers ${c0.toFixed(0)}/${c1.toFixed(0)})`,
        );
      }
    }

    // REPEAT: identical geometry on consecutive spreads (40 pt rounding).
    // Spread-level frames are part of the signature (spread coordinates).
    const geo4 = (f: Frame) => [
      Math.round(f.x / 40),
      Math.round(f.y / 40),
      Math.round(f.width / 40),
      Math.round(f.height / 40),
    ];
    const sig = JSON.stringify({
      pages: pages.map((p) =>
        p.frames
          .filter((f) => f.type === 'image')
          .map(geo4)
          .sort(),
      ),
      spread: spreadImgs.map(geo4).sort(),
    });
    if (prevSig !== null && sig === prevSig && !hasText) {
      flag(
        pnums[0],
        'REPEAT',
        `same layout geometry as previous spread (pages ${pnums.join('/')})`,
      );
    }
    prevSig = sig;
  }

  return violations;
}

/**
 * Parse a location-mapping JSON into a flat filename -> bin record.
 * Accepts two formats:
 *   - nested: { "bin/sequence": "filename.jpg" }  (key dirname = bin)
 *   - flat:   { "filename.jpg": "bin" }
 * Basename-without-extension keys are added as fallback so converted
 * files (.HEIC -> .jpg) still resolve.
 */
export function parseLocationMapping(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const isFilename = (s: string) => /\.(jpe?g|png|heic|tiff?|webp)$/i.test(s);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    let filename: string;
    let bin: string;
    if (isFilename(v)) {
      // nested format: value is the filename, key holds the bin path
      filename = v;
      bin = k.includes('/') ? k.split('/').slice(0, -1).join('/') : k;
    } else {
      // flat format: key is the filename, value is the bin
      filename = k;
      bin = v;
    }
    out[filename] = bin;
    out[filename.replace(/\.[^.]+$/, '')] = bin;
  }
  return out;
}

/** Group violations by code for compact reporting (CLI + MCP share this). */
export function summarizeViolations(violations: AuditViolation[]): Record<string, number> {
  const byCode: Record<string, number> = {};
  for (const v of violations) byCode[v.code] = (byCode[v.code] ?? 0) + 1;
  return byCode;
}

/** Format a human-readable report (CLI + MCP share this). */
export function formatAuditReport(
  doc: PhotobookDocument,
  violations: AuditViolation[],
  opts: { title?: string; maxLines?: number } = {},
): string {
  const maxLines = opts.maxLines ?? 60;
  const title = opts.title ?? doc.meta?.title ?? 'document';
  if (violations.length === 0) {
    return `AUDIT CLEAN: ${title} (${doc.spreads.length} spreads checked)`;
  }
  const lines = [
    `AUDIT: ${violations.length} violation(s) in ${title}`,
    `by type: ${JSON.stringify(summarizeViolations(violations))}`,
  ];
  for (const v of violations.slice(0, maxLines)) {
    lines.push(`  p${v.page}: [${v.code}] ${v.message}`);
  }
  if (violations.length > maxLines) {
    lines.push(`  ... ${violations.length - maxLines} more`);
  }
  return lines.join('\n');
}
