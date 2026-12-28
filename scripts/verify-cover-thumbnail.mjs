// Verifies the SpreadCard cover-thumbnail layout (proportional panels via
// flexGrow + container aspectRatio) renders with correct proportions in a real
// browser, replicating the exact DOM/CSS the shared SpreadCard produces in
// panel (bare) mode for PagesPanel.tsx thumbnails.
//
// Run from the repo root: node scripts/verify-cover-thumbnail.mjs
import { chromium } from 'playwright-core';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 600 } });

// Representative A4 project numbers
const pageW = 595.28,
  pageH = 850.39,
  spineW = 39;
const panels = [
  { name: 'back', pw: pageW, frames: [{ x: 0, y: 0, w: pageW, h: pageH, photo: true }] },
  { name: 'spine', pw: spineW, frames: [] },
  { name: 'front', pw: pageW, frames: [{ x: 59.5, y: 255, w: 476, h: 85, photo: false }] },
];
const totalW = panels.reduce((n, p) => n + p.pw, 0);

const panelsHtml = panels
  .map(
    (p) => `
  <div class="panel" data-name="${p.name}" style="flex-grow:${p.pw};flex-basis:0;flex-shrink:1;background:white;border-radius:2px;overflow:hidden;position:relative">
    ${p.frames
      .map((f) =>
        f.photo
          ? `<div style="position:absolute;left:${(f.x / p.pw) * 100}%;top:${(f.y / pageH) * 100}%;width:${(f.w / p.pw) * 100}%;height:${(f.h / pageH) * 100}%;background:#4a7ebb"></div>`
          : `<div style="position:absolute;left:${(f.x / p.pw) * 100}%;top:${(f.y / pageH) * 100}%;width:${(f.w / p.pw) * 100}%;height:${(f.h / pageH) * 100}%;background:#d1d5db"></div>`,
      )
      .join('')}
    ${p.frames.length === 0 ? '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#d1d5db;font-size:10px">spine</div>' : ''}
  </div>`,
  )
  .join('');

await page.setContent(`
  <html><body style="margin:0;background:#1e1e1e;padding:16px">
    <div style="width:300px;background:#2a2a2a;border:1px solid #444;border-radius:8px;padding:6px">
      <div style="display:flex;gap:2px;width:100%;aspect-ratio:${totalW} / ${pageH}">
        ${panelsHtml}
      </div>
      <div style="color:#888;font-size:10px;padding:4px 2px">Cover · 4 frames</div>
    </div>
  </body></html>`);

const metrics = await page.evaluate(() => {
  const row = document.querySelector('div[style*="aspect-ratio"]');
  const rowRect = row.getBoundingClientRect();
  const domPanels = [...document.querySelectorAll('.panel')].map((p) => {
    const r = p.getBoundingClientRect();
    return {
      name: p.dataset.name,
      w: Math.round(r.width * 10) / 10,
      h: Math.round(r.height * 10) / 10,
      pct: Math.round((r.width / rowRect.width) * 1000) / 10,
    };
  });
  return { rowW: Math.round(rowRect.width), rowH: Math.round(rowRect.height), panels: domPanels };
});

console.log(JSON.stringify(metrics, null, 1));

// Expected: back/front ~48.4% each, spine ~3.2%; row ratio = totalW/pageH
const expected = {
  back: (595.28 / 1229.56) * 100,
  spine: (39 / 1229.56) * 100,
  front: (595.28 / 1229.56) * 100,
};
const ok =
  Math.abs(metrics.panels[0].pct - expected.back) < 1.5 &&
  Math.abs(metrics.panels[1].pct - expected.spine) < 1.5 &&
  Math.abs(metrics.panels[2].pct - expected.front) < 1.5 &&
  Math.abs(metrics.rowH / metrics.rowW - 850.39 / 1229.56) < 0.02;
console.log(
  ok ? 'PASS — proportions correct (spine narrow, back/front equal)' : 'FAIL — proportions off',
);
console.log('expected pct:', JSON.stringify(expected));

await page.screenshot({ path: 'test-results/cover-thumbnail-verify.png' });
await browser.close();
process.exit(ok ? 0 : 1);
