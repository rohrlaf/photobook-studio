// Drop-candidate finder — lists photos that could be CUT to make a book
// tighter, each with a concrete reason, and renders a numbered HTML contact
// sheet (D1..Dn) so the user can answer "drop D3, D7, D12".
//
// Candidate categories (a photo can have several reasons):
//   WEAK-PAGE  sits on an audit-flagged page (WHITE/TINY/VOID) — dropping 1-2
//              lets the remaining frames grow
//   SERIES     scene series: >= 3 placed photos of the same location bin
//              within 5 minutes (filename timestamps); all but the first 2
//   TINY       placed in a frame < 4.5% of the page area
//   VETOED     previously vetoed from big stages (veto file) but still placed
//
// Usage (from anywhere inside the repo):
//   node scripts/drop-candidates.mjs <project-dir> <review-dir> [--mapping path] [--veto path]
//
// Outputs <review-dir>/drop-candidates.json + drop-candidates.html with the
// photos symlinked into <review-dir>/dropcandidates/photos/ (serve the review
// dir over http and open the html). No image libraries needed — the browser
// renders the thumbnails. Requires core built (pnpm build).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function loadCore() {
  let dir = path.dirname(new URL(import.meta.url).pathname);
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'packages', 'core', 'dist', 'index.js');
    if (fs.existsSync(candidate)) return import(pathToFileURL(candidate).href);
    dir = path.dirname(dir);
  }
  throw new Error('packages/core/dist not found — run `pnpm build` first (from the repo root)');
}

const args = process.argv.slice(2);
const [projectDir, reviewDir] = args;
if (!projectDir || !reviewDir) {
  console.error(
    'usage: node scripts/drop-candidates.mjs <project-dir> <review-dir> [--mapping path] [--veto path]',
  );
  process.exit(2);
}
const optVal = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

const core = await loadCore();
const { auditDocument, parseLocationMapping, effectivePrintDpi } = core;

const raw = JSON.parse(fs.readFileSync(path.join(projectDir, 'photobook.json'), 'utf-8'));
const doc = raw.document ?? raw;
const PW = doc.page.width;
const PH = doc.page.height;
const PAGE_AREA = PW * PH;

const photos = new Map();
for (const c of doc.collections) for (const p of c.photos) photos.set(p.id, p);

let locations;
const mappingPath = optVal('--mapping');
if (mappingPath)
  locations = parseLocationMapping(JSON.parse(fs.readFileSync(mappingPath, 'utf-8')));
const locOf = (ph) =>
  locations
    ? (locations[ph.filename] ?? locations[ph.filename.replace(/\.[^.]+$/, '')] ?? ph.collectionId)
    : ph.collectionId;

// veto file: { "demoted": [filenames] } — previously vetoed from big stages
let vetoed = new Set();
const vetoPath = optVal('--veto');
if (vetoPath && fs.existsSync(vetoPath)) {
  try {
    vetoed = new Set(JSON.parse(fs.readFileSync(vetoPath, 'utf-8')).demoted ?? []);
  } catch {}
}

// placements: photoId -> [{ page, frame }]; page -> [frames]
const placed = new Map();
const pageImgs = new Map();
for (const s of doc.spreads) {
  if (s.type === 'cover') continue;
  for (const p of s.pages) {
    for (const f of p.frames) {
      if (f.type !== 'image') continue;
      const pid = f.content?.photoId;
      if (!pid || !photos.has(pid)) continue;
      if (!placed.has(pid)) placed.set(pid, []);
      placed.get(pid).push({ page: p.number, frame: f });
      if (!pageImgs.has(p.number)) pageImgs.set(p.number, []);
      pageImgs.get(p.number).push(f);
    }
  }
}

// weak pages, re-derived with the same thresholds as the core audit
const auditViolations = auditDocument(doc, { locations });
const weakPages = new Map(); // page -> [reasons]
for (const v of auditViolations) {
  if (v.code === 'WHITE' || v.code === 'TINY' || v.code === 'VOID') {
    if (!weakPages.has(v.page)) weakPages.set(v.page, []);
    weakPages.get(v.page).push(`${v.code} ${v.message}`);
  }
}

const candidates = new Map(); // filename -> { photo, reasons: [], pages: Set }
function add(ph, reason, page = null) {
  if (!candidates.has(ph.filename))
    candidates.set(ph.filename, { photo: ph, reasons: [], pages: new Set() });
  const e = candidates.get(ph.filename);
  if (!e.reasons.includes(reason)) e.reasons.push(reason);
  if (page !== null) e.pages.add(page);
}

for (const [pid, pls] of placed) {
  const ph = photos.get(pid);
  for (const { page, frame } of pls) {
    if (weakPages.has(page))
      add(ph, `on weak page p${page} (${weakPages.get(page).join('; ')})`, page);
    if ((frame.width * frame.height) / PAGE_AREA < 0.045) {
      add(
        ph,
        `tiny frame on p${page} (${Math.round(frame.width)}x${Math.round(frame.height)} pt)`,
        page,
      );
    }
  }
  if (vetoed.has(ph.filename)) add(ph, 'previously vetoed from big stage');
}

// scene series: >= 3 placed photos of one bin within 5 min -> all but first 2
const SERIES_WINDOW_S = 300;
const tsOf = (fname) => {
  const m = fname.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
};
const byBin = new Map();
for (const pid of placed.keys()) {
  const ph = photos.get(pid);
  const t = tsOf(ph.filename);
  if (t === null) continue;
  const bin = locOf(ph);
  if (!byBin.has(bin)) byBin.set(bin, []);
  byBin.get(bin).push({ t, ph });
}
for (const [bin, lst] of byBin) {
  lst.sort((a, b) => a.t - b.t);
  let i = 0;
  while (i < lst.length) {
    let j = i;
    while (j < lst.length && (lst[j].t - lst[i].t) / 1000 <= SERIES_WINDOW_S) j++;
    const group = lst.slice(i, j);
    if (group.length >= 3) {
      for (const { ph } of group.slice(2)) {
        add(
          ph,
          `scene series: ${group.length} shots within ${SERIES_WINDOW_S / 60} min in ${bin} (first 2 kept)`,
        );
      }
    }
    i = j > i ? j : i + 1;
  }
}

// emit items sorted by first page, then filename
const items = [...candidates.entries()]
  .sort((a, b) => {
    const pa = a[1].pages.size ? Math.min(...a[1].pages) : 9999;
    const pb = b[1].pages.size ? Math.min(...b[1].pages) : 9999;
    return pa - pb || a[0].localeCompare(b[0]);
  })
  .map(([filename, e], idx) => {
    const pls = placed.get(e.photo.id) ?? [];
    const first = pls[0];
    const dpi = first ? effectivePrintDpi(first.frame, e.photo) : null;
    return {
      n: `D${idx + 1}`,
      filename,
      page: first ? first.page : null,
      bin: locOf(e.photo),
      reasons: e.reasons,
      w: first ? Math.round(first.frame.width) : null,
      h: first ? Math.round(first.frame.height) : null,
      dpi: dpi !== null ? Math.round(dpi) : null,
      path: e.photo.path,
    };
  });

fs.mkdirSync(reviewDir, { recursive: true });
fs.writeFileSync(path.join(reviewDir, 'drop-candidates.json'), JSON.stringify(items, null, 1));
console.log(`${items.length} drop candidates -> ${path.join(reviewDir, 'drop-candidates.json')}`);

// symlink photos into the review dir so an http server can serve them
const photosDir = path.join(reviewDir, 'dropcandidates', 'photos');
fs.mkdirSync(photosDir, { recursive: true });
for (const it of items) {
  const src = path.resolve(projectDir, it.path);
  const dst = path.join(photosDir, it.filename);
  if (!fs.existsSync(dst) && fs.existsSync(src)) {
    try {
      fs.symlinkSync(src, dst);
    } catch {
      fs.copyFileSync(src, dst); // windows / cross-device fallback
    }
  }
}

const lis = items
  .map(
    (it) =>
      `<li><b>${it.n}</b> — page ${it.page ?? '—'}, <code>${it.filename}</code><br>` +
      `<span style="color:#777">${it.reasons.join('; ')}` +
      (it.w ? ` · ${it.w}×${it.h} pt · ${it.dpi} dpi` : ' · not placed') +
      ` · ${it.bin}</span></li>`,
  )
  .join('\n');
const cards = items
  .map(
    (it) =>
      `<figure><img src="dropcandidates/photos/${encodeURIComponent(it.filename)}" alt="${it.filename}">` +
      `<figcaption><b>${it.n}</b> p${it.page ?? '—'}<br><span>${it.reasons[0]}</span></figcaption></figure>`,
  )
  .join('\n');
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Drop candidates</title>
<style>
 body { font-family: -apple-system, Helvetica, Arial, sans-serif; margin: 24px; background: #f5f5f4; color: #1a1a1a; }
 .note { background: #fff; border: 1px solid #e2e2df; border-radius: 8px; padding: 14px 16px; max-width: 900px; line-height: 1.5; font-size: 14px; }
 .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; max-width: 1600px; }
 figure { margin: 0; background: #fff; border: 1px solid #ddd; border-radius: 6px; overflow: hidden; }
 figure img { width: 100%; height: 220px; object-fit: contain; background: #eee; display: block; }
 figcaption { padding: 6px 8px; font-size: 12px; line-height: 1.35; }
 figcaption span { color: #785000; }
 li { margin: 6px 0; font-size: 14px; } code { background: #eee; padding: 1px 5px; border-radius: 4px; }
 .cols { column-count: 2; max-width: 1400px; }
</style></head><body>
<h1>Drop candidates (D1–D${items.length})</h1>
<p class="note">Photos that could be <b>cut</b> to make the book tighter — each with a concrete
reason: <b>weak page</b> (dropping 1–2 lets the remaining frames grow), <b>scene series</b>
(several shots of the same spot within 5 min), <b>tiny frame</b>, or <b>previously vetoed</b>.
Answer with the <b>D-numbers</b> to drop (e.g. "drop D3, D7, D12") — they go into a drop list
and stay dropped across regenerations. Keeping a candidate needs no action.</p>
<div class="grid">
${cards}
</div>
<h2>Numbered list</h2>
<ul class="cols">
${lis}
</ul>
</body></html>`;
fs.writeFileSync(path.join(reviewDir, 'drop-candidates.html'), html);
console.log(`wrote ${path.join(reviewDir, 'drop-candidates.html')} (${items.length} items)`);
