#!/usr/bin/env node
/**
 * Template geometry audit — checks every LAYOUT_TEMPLATES entry against the
 * photobook layout doctrine (found during the Japan 2025 book build):
 *
 *   1. TINY SLOTS   image slots under 4.5% of the page area
 *   2. THIN MARGINS any block edge closer than 20pt to the page edge
 *                  (unless the template is a deliberate full-page bleed)
 *   3. MASONRY       adjacent rows whose column edges miss each other by
 *      NEAR-MISSES   2–40pt (reads as accidental, not as intentional offset)
 *   4. GUTTER-FLUSH  spread slots flush to the gutter fold (the photo
 *      disappears into the fold while neighbors keep margins — found in the
 *      Japan 2025 book, proof pages 33-34); page-template slots flush to a
 *      side edge land on the gutter when the template is paired facing pages.
 *
 * Usage: node packages/core/scripts/audit-templates.mjs
 * Exit code 0 = clean, 1 = findings (prints a report either way).
 */
import { LAYOUT_TEMPLATES } from '../dist/layout/index.js';

const PW = 603.78;
const PH = 782.36;
const TINY_AREA = 0.045;
const THIN_MARGIN_PT = 20;
const NEAR_MISS_MIN = 2;
const NEAR_MISS_MAX = 40;

let findings = 0;
for (const t of LAYOUT_TEMPLATES) {
  const pages = t.pages || [t.frames];
  const issues = [];
  pages.forEach((frames, pi) => {
    const imgs = frames.filter((f) => f.type === 'image');
    if (!imgs.length) return;
    const fullPage = imgs.some((f) => f.width >= 0.999 && f.height >= 0.999);

    const tiny = imgs.filter((f) => f.width * f.height < TINY_AREA);
    if (tiny.length)
      issues.push(`page${pi}: ${tiny.length} tiny slot(s) < ${TINY_AREA * 100}% of page`);

    if (!fullPage) {
      const minX = Math.min(...imgs.map((f) => f.x * PW));
      const minY = Math.min(...imgs.map((f) => f.y * PH));
      const maxR = Math.max(...imgs.map((f) => (f.x + f.width) * PW));
      const maxB = Math.max(...imgs.map((f) => (f.y + f.height) * PH));
      if (
        minX < THIN_MARGIN_PT ||
        minY < THIN_MARGIN_PT ||
        PW - maxR < THIN_MARGIN_PT ||
        PH - maxB < THIN_MARGIN_PT
      ) {
        issues.push(
          `page${pi}: thin margin (L${minX.toFixed(0)} T${minY.toFixed(0)} R${(PW - maxR).toFixed(0)} B${(PH - maxB).toFixed(0)}pt)`,
        );
      }
    }

    // 4. gutter-flush slots. Full-width bands (w >= 0.999) are deliberate
    // edge-to-edge designs — exempt. Full-page frames are exempt (fullPage).
    for (const f of imgs) {
      if (f.width >= 0.999) continue; // deliberate full-width band
      if (t.pages) {
        const gutterFlush = pi === 0 ? f.x + f.width >= 0.999 : f.x <= 0.001;
        if (gutterFlush) {
          issues.push(
            `page${pi}: GUTTER-FLUSH slot (x${f.x.toFixed(3)} w${f.width.toFixed(3)}) — photo disappears into the fold`,
          );
        }
      } else if (f.x <= 0.001 || f.x + f.width >= 0.999) {
        issues.push(
          `edge-flush slot (x${f.x.toFixed(3)} w${f.width.toFixed(3)}) — lands on the gutter fold when paired as facing pages`,
        );
      }
    }

    // masonry near-misses: compare column edges of vertically adjacent slots
    const sorted = [...imgs].sort((a, b) => a.y - b.y);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        const verticalGap = b.y * PH - (a.y + a.height) * PH;
        if (verticalGap > 60 || verticalGap < -1) continue; // only near-adjacent rows
        // same-side edges only: left-to-left and right-to-right (column
        // boundaries should align across rows in a uniform grid; a small
        // miss reads as accidental masonry). Cross-side distances are
        // designed gaps, not near-misses.
        const pairs = [
          [a.x * PW, b.x * PW],
          [(a.x + a.width) * PW, (b.x + b.width) * PW],
        ];
        for (const [ea, eb] of pairs) {
          const d = Math.abs(ea - eb);
          if (d > NEAR_MISS_MIN && d < NEAR_MISS_MAX) {
            issues.push(`page${pi}: masonry near-miss ${d.toFixed(0)}pt between slots`);
          }
        }
      }
    }
  });
  if (issues.length) {
    findings += issues.length;
    console.log(`${t.id} (${t.category})`);
    [...new Set(issues)].forEach((i) => console.log(`  - ${i}`));
  }
}
console.log(findings === 0 ? '\nAUDIT CLEAN' : `\n${findings} finding(s)`);
process.exit(findings === 0 ? 0 : 1);
