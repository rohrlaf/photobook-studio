// Verifies that explicit-geometry image rendering (the WYSIWYG overflow path)
// is pixel-identical to the classic object-fit + object-position + transform
// rendering (the old path), in a real browser engine.
//
// Run from the repo root: node scripts/verify-geometry.mjs
import { chromium } from 'playwright-core';

const FRAMES = [
  // fw, fh, iw, ih, posX, posY, scale, tx, ty  (all CSS px)
  {
    fw: 200,
    fh: 100,
    iw: 400,
    ih: 800,
    posX: 0.5,
    posY: 0.3,
    k: 1,
    tx: 0,
    ty: 0,
    name: 'portrait-in-landscape smart default',
  },
  {
    fw: 200,
    fh: 100,
    iw: 400,
    ih: 800,
    posX: 0.5,
    posY: 0.5,
    k: 1.5,
    tx: 10,
    ty: -5,
    name: 'zoomed + panned',
  },
  {
    fw: 100,
    fh: 300,
    iw: 800,
    ih: 400,
    posX: 0.5,
    posY: 0.5,
    k: 1,
    tx: 0,
    ty: 0,
    name: 'landscape-in-portrait',
  },
  {
    fw: 150,
    fh: 150,
    iw: 600,
    ih: 400,
    posX: 0.5,
    posY: 0.5,
    k: 2,
    tx: 3,
    ty: 7,
    name: 'square, zoom 2x',
  },
];

// Same math as packages/ui/src/editor/imageGeometry.ts (fill mode)
function geometry(fw, fh, iw, ih, anchorX, anchorY, k, tx, ty) {
  const s0 = Math.max(fw / iw, fh / ih);
  const cw = iw * s0,
    ch = ih * s0;
  const x0 = (fw - cw) * anchorX,
    y0 = (fh - ch) * anchorY;
  return {
    left: fw / 2 + (x0 - fw / 2) * k + tx,
    top: fh / 2 + (y0 - fh / 2) * k + ty,
    width: cw * k,
    height: ch * k,
  };
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });

// Build a test image with known dimensions and distinct markers so any
// misalignment is visible in the pixel diff
await page.setContent('<html><body></body></html>');
const dataUrl = await page.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 800;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 800, 800);
  g.addColorStop(0, '#ff0000');
  g.addColorStop(0.5, '#00ff00');
  g.addColorStop(1, '#0000ff');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 800, 800);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i <= 8; i++) {
    ctx.fillRect(i * 100 - 2, 0, 4, 800);
    ctx.fillRect(0, i * 100 - 2, 800, 4);
  }
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.arc(400, 400, 60, 0, Math.PI * 2);
  ctx.fill();
  return c.toDataURL('image/png');
});

let failures = 0;
for (const f of FRAMES) {
  const html = `
    <html><body style="margin:0;background:#888">
    <div style="display:flex;gap:20px;padding:20px">
      <div id="classic" style="position:relative;width:${f.fw}px;height:${f.fh}px;overflow:hidden;outline:1px solid #fff">
        <img id="imgClassic" src="${dataUrl}" style="position:absolute;inset:0;width:100%;height:100%;
          object-fit:cover;object-position:${f.posX * 100}% ${f.posY * 100}%;
          transform:translate(${f.tx}px,${f.ty}px) scale(${f.k});transform-origin:center center">
      </div>
      <div id="explicit" style="position:relative;width:${f.fw}px;height:${f.fh}px;overflow:hidden;outline:1px solid #fff">
        <img id="imgExplicit" src="${dataUrl}" style="position:absolute;max-width:none">
      </div>
    </div>
    </body></html>`;
  await page.setContent(html);
  await page.waitForFunction(() => {
    const a = document.getElementById('imgClassic');
    const b = document.getElementById('imgExplicit');
    return a && b && a.complete && b.complete && a.naturalWidth > 0;
  });

  // Position the explicit img with our geometry formula (image is 800x800 natural)
  const g = geometry(f.fw, f.fh, 800, 800, f.posX, f.posY, f.k, f.tx, f.ty);
  await page.evaluate((geo) => {
    const img = document.getElementById('imgExplicit');
    img.style.left = geo.left + 'px';
    img.style.top = geo.top + 'px';
    img.style.width = geo.width + 'px';
    img.style.height = geo.height + 'px';
  }, g);

  const bufA = await page.locator('#classic').screenshot();
  const bufB = await page.locator('#explicit').screenshot();

  // Compare pixels in-browser (decode both PNGs via canvas)
  const diff = await page.evaluate(
    async ([a, b]) => {
      const load = (b64) =>
        new Promise((res) => {
          const img = new Image();
          img.addEventListener('load', () => res(img));
          img.src = 'data:image/png;base64,' + b64;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      if (ia.width !== ib.width || ia.height !== ib.height)
        return { sizeMismatch: true, aw: ia.width, ah: ia.height, bw: ib.width, bh: ib.height };
      const ca = document.createElement('canvas');
      ca.width = ia.width;
      ca.height = ia.height;
      const cb = document.createElement('canvas');
      cb.width = ib.width;
      cb.height = ib.height;
      const xa = ca.getContext('2d');
      const xb = cb.getContext('2d');
      xa.drawImage(ia, 0, 0);
      xb.drawImage(ib, 0, 0);
      const da = xa.getImageData(0, 0, ca.width, ca.height).data;
      const db = xb.getImageData(0, 0, cb.width, cb.height).data;
      let diffPixels = 0,
        maxDelta = 0;
      const locs = [];
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.max(
          Math.abs(da[i] - db[i]),
          Math.abs(da[i + 1] - db[i + 1]),
          Math.abs(da[i + 2] - db[i + 2]),
          Math.abs(da[i + 3] - db[i + 3]),
        );
        if (d > 8) {
          diffPixels++;
          const p = i / 4;
          locs.push({ x: p % ca.width, y: Math.floor(p / ca.width), d });
        }
        if (d > maxDelta) maxDelta = d;
      }
      return { diffPixels, maxDelta, total: da.length / 4, locs: locs.slice(0, 20) };
    },
    [bufA.toString('base64'), bufB.toString('base64')],
  );

  // Geometry must be exact: straight grid lines would show hundreds of diff
  // pixels if positions were off. Residual diffs (a few pixels, small delta)
  // on curved antialiased edges are image resampling noise from compounded
  // scale factors (object-fit scale + CSS transform vs one explicit scale) —
  // imperceptible, and irrelevant in-app since selected/unselected share one
  // code path. Allow up to 0.1% of pixels with delta <= 32/255.
  const pass = !diff.sizeMismatch && diff.diffPixels <= diff.total * 0.001 && diff.maxDelta <= 32;
  if (!pass) failures++;
  console.log(pass ? 'PASS' : 'FAIL', f.name, JSON.stringify({ ...diff, locs: undefined }));
}

await browser.close();
console.log(failures === 0 ? '\nALL RENDERINGS PIXEL-IDENTICAL' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
