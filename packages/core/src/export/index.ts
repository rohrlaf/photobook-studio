import * as fs from 'fs';
import * as path from 'path';
import type { PhotobookDocument, ExportOptions } from '@photobook/types';
import { writeIDML } from '../idml/index.js';
import { copyPhotosToLinks } from '../photos/index.js';
import { ensureCover } from '../document/cover.js';
import { exportPdf } from './pdf.js';
import { resolveTextStyle } from '../text/index.js';
export { exportPdf } from './pdf.js';
export type { PdfExportOptions, PdfExportResult } from './pdf.js';

// ============================================================================
// Project File Management
// ============================================================================

const PROJECT_FILE = 'photobook.json';

export interface ProjectData {
  document: PhotobookDocument;
  version: string;
}

export async function saveProject(projectPath: string, doc: PhotobookDocument): Promise<void> {
  const projectFile = path.join(projectPath, PROJECT_FILE);
  const data: ProjectData = { document: doc, version: '0.1.0' };
  doc.meta.modified = new Date().toISOString();
  await fs.promises.writeFile(projectFile, JSON.stringify(data, null, 2), 'utf-8');
}

export async function loadProject(projectPath: string): Promise<PhotobookDocument> {
  const projectFile = path.join(projectPath, PROJECT_FILE);
  const content = await fs.promises.readFile(projectFile, 'utf-8');
  const data: ProjectData = JSON.parse(content);
  const doc = (data.document ?? data) as PhotobookDocument;
  // The wrap-around cover is mandatory: migrate older documents that lack it
  // (in memory; persisted on the next save)
  ensureCover(doc);
  return doc;
}

export async function isProject(projectPath: string): Promise<boolean> {
  const projectFile = path.join(projectPath, PROJECT_FILE);
  try {
    await fs.promises.access(projectFile, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function initProject(projectPath: string, doc: PhotobookDocument): Promise<void> {
  await fs.promises.mkdir(projectPath, { recursive: true });
  await fs.promises.mkdir(path.join(projectPath, 'Links'), { recursive: true });
  await fs.promises.mkdir(path.join(projectPath, 'photos'), { recursive: true });
  await fs.promises.mkdir(path.join(projectPath, 'thumbnails'), { recursive: true });
  await fs.promises.mkdir(path.join(projectPath, 'exports'), { recursive: true });
  await saveProject(projectPath, doc);
  const gitignore = `node_modules/\nthumbnails/\nexports/*.pdf\n.DS_Store\n`;
  await fs.promises.writeFile(path.join(projectPath, '.gitignore'), gitignore, 'utf-8');
}

// ============================================================================
// Export Functions
// ============================================================================

export async function exportIDML(
  projectPath: string,
  doc: PhotobookDocument,
  outputPath?: string,
): Promise<string> {
  const output =
    outputPath ?? path.join(projectPath, 'exports', `${doc.meta.title.replace(/\s+/g, '-')}.idml`);
  await fs.promises.mkdir(path.dirname(output), { recursive: true });
  await copyPhotosToLinks(projectPath, doc.collections);
  const buffer = await writeIDML(doc);
  await fs.promises.writeFile(output, buffer);
  return output;
}

export async function exportHTML(
  projectPath: string,
  doc: PhotobookDocument,
  outputPath?: string,
): Promise<string> {
  const output = outputPath ?? path.join(projectPath, 'exports', 'preview.html');
  await fs.promises.mkdir(path.dirname(output), { recursive: true });
  const html = generatePrintHTML(doc, projectPath);
  await fs.promises.writeFile(output, html, 'utf-8');
  return output;
}

// ============================================================================
// Helpers
// ============================================================================

function findPhoto(doc: PhotobookDocument, photoId: string) {
  for (const collection of doc.collections) {
    const photo = collection.photos.find((p) => p.id === photoId);
    if (photo) return photo;
  }
  return null;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Extract a friendly capture date from a filename.
 * Supports datestamp-prefixed formats like:
 *   2025-02-18_14-40-15__my-phone__IMG_20250218_144015.jpeg
 *   2025-02-18_14-40-15__my-camera__DSC00082.jpg
 */
function extractCaptureDate(filename: string): string | null {
  // Match YYYY-MM-DD_HH-MM-SS or YYYY-MM-DD HH-MM-SS prefix
  const match = filename.match(/^(\d{4})-(\d{2})-(\d{2})[_ ](\d{2})[-_](\d{2})[-_](\d{2})/);
  if (match) {
    const [, y, mo, d, h, mi] = match;
    const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:00`);
    return date.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  // Match YYYY-MM-DD prefix only
  const dateOnly = filename.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly;
    const date = new Date(`${y}-${mo}-${d}T12:00:00`);
    return date.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  return null;
}

/**
 * Convert a decimal aspect ratio to a friendly name like "3:2", "4:3", "16:9".
 */
function friendlyAspectRatio(ratio: number): string {
  const presets: [number, string][] = [
    [1, '1:1'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [4 / 5, '4:5'],
    [5 / 4, '5:4'],
    [3 / 2, '3:2'],
    [2 / 1, '2:1'],
    [1 / 2, '1:2'],
    [7 / 5, '7:5'],
    [5 / 7, '5:7'],
    [1.618, 'γ (golden)'],
  ];
  let best = '';
  let bestDiff = Infinity;
  for (const [value, label] of presets) {
    const diff = Math.abs(ratio - value);
    if (diff < bestDiff && diff < 0.08) {
      bestDiff = diff;
      best = label;
    }
  }
  return best || ratio.toFixed(2) + ':1';
}

/**
 * Extract source device from filename (e.g. "my-phone", "my-camera").
 */
function extractSource(filename: string): string | null {
  const match = filename.match(/__([a-z]+-(?:phone|camera))__/i);
  return match ? match[1] : null;
}

// ============================================================================
// Interactive HTML Preview Generator
// ============================================================================

function generatePrintHTML(doc: PhotobookDocument, projectRoot: string): string {
  const { width, height, bleed } = doc.page;
  const widthMm = (width * 0.3528).toFixed(2);
  const heightMm = (height * 0.3528).toFixed(2);
  const facingPages = doc.page.facingPages;

  // Print tolerance values (in points)
  const bleedPt = bleed || 8.5; // 3mm standard bleed
  const safeMarginPt = 17; // ~6mm safe zone from trim edge
  const bleedPctX = (bleedPt / width) * 100;
  const bleedPctY = (bleedPt / height) * 100;
  const safePctX = (safeMarginPt / width) * 100;
  const safePctY = (safeMarginPt / height) * 100;

  // ── Build spread data (groups of 1-2 pages) ──
  interface FrameData {
    type: string;
    x: number;
    y: number;
    w: number;
    h: number;
    src?: string;
    fit?: string;
    filename?: string;
    photoWidth?: number;
    photoHeight?: number;
    collection?: string;
    captureDate?: string | null;
    source?: string | null;
    aspectRatio?: string;
    text?: string;
    fontSize?: number;
    fontFamily?: string;
    pageNumber: number;
    pageSide: 'left' | 'right' | 'single';
  }

  interface PageData {
    number: number;
    frames: FrameData[];
  }

  interface SpreadData {
    pages: PageData[];
  }

  const spreadsData: SpreadData[] = doc.spreads.map((spread) => ({
    pages: spread.pages.map((page, pageIdx) => {
      const side: 'left' | 'right' | 'single' =
        spread.pages.length === 1 ? 'single' : pageIdx === 0 ? 'left' : 'right';
      return {
        number: page.number,
        frames: page.frames
          .map((frame): FrameData | null => {
            const base = {
              type: frame.type,
              x: (frame.x / width) * 100,
              y: (frame.y / height) * 100,
              w: (frame.width / width) * 100,
              h: (frame.height / height) * 100,
              pageNumber: page.number,
              pageSide: side,
            };
            if (frame.content.type === 'image') {
              const imgContent = frame.content as { photoId: string; fit: string };
              const photo = findPhoto(doc, imgContent.photoId);
              if (!photo) return null;
              const imgPath = path.join(projectRoot, photo.path);
              const ratio = photo.width / photo.height;
              return {
                ...base,
                type: 'image',
                src: `file://${imgPath}`,
                fit: imgContent.fit === 'fill' ? 'cover' : 'contain',
                filename: photo.filename,
                photoWidth: photo.width,
                photoHeight: photo.height,
                collection: doc.collections.find((c) => c.id === photo.collectionId)?.name ?? '',
                captureDate: extractCaptureDate(photo.filename),
                source: extractSource(photo.filename),
                aspectRatio: friendlyAspectRatio(ratio),
              };
            }
            if (frame.content.type === 'text') {
              const resolved = resolveTextStyle(doc, frame.content);
              return {
                ...base,
                type: 'text',
                text: (frame.content as { text: string }).text,
                fontSize: resolved.fontSize ?? 12,
                fontFamily: resolved.fontFamily ?? 'Inter',
              };
            }
            return null;
          })
          .filter((f): f is FrameData => f !== null),
      };
    }),
  }));

  // ── Collections data ──
  const collectionsData = doc.collections.map((c) => ({
    name: c.name,
    total: c.photos.length,
    used: c.photos.filter((p) => p.placements.length > 0).length,
  }));

  // ── Static print HTML (all pages, for @media print) ──
  const printPagesHtml = doc.spreads
    .flatMap((spread) =>
      spread.pages.map((page) => {
        const framesHtml = page.frames
          .map((frame) => {
            const xPct = ((frame.x / width) * 100).toFixed(4);
            const yPct = ((frame.y / height) * 100).toFixed(4);
            const wPct = ((frame.width / width) * 100).toFixed(4);
            const hPct = ((frame.height / height) * 100).toFixed(4);
            const style = `left:${xPct}%;top:${yPct}%;width:${wPct}%;height:${hPct}%;`;
            if (frame.content.type === 'image') {
              const imgContent = frame.content as { photoId: string; fit: string };
              const photo = findPhoto(doc, imgContent.photoId);
              if (!photo) return '';
              const imgPath = path.join(projectRoot, photo.path);
              const fit = imgContent.fit === 'fill' ? 'cover' : 'contain';
              return `<div class="frame" style="${style}"><img src="file://${imgPath}" style="object-fit:${fit};width:100%;height:100%;" /></div>`;
            }
            if (frame.content.type === 'text') {
              const textContent = frame.content as { text: string };
              const r = resolveTextStyle(doc, frame.content);
              const fontSize = r.fontSize !== undefined ? (r.fontSize * 0.3528).toFixed(2) : '4.23';
              const fontFamily = r.fontFamily ?? 'Inter';
              const extra = [
                r.textTransform === 'uppercase' ? 'text-transform:uppercase;' : '',
                r.letterSpacing ? `letter-spacing:${r.letterSpacing}em;` : '',
              ].join('');
              return `<div class="frame" style="${style}display:flex;align-items:center;padding:2%;font-size:${fontSize}mm;font-family:'${fontFamily}',sans-serif;color:${r.color ?? '#1a1a1a'};line-height:${r.lineHeight ?? 1.4};text-align:${r.textAlign ?? 'left'};${extra}">${escapeHtml(textContent.text)}</div>`;
            }
            return '';
          })
          .join('\n');
        return `<div class="page">${framesHtml}</div>`;
      }),
    )
    .join('\n');

  const totalPhotos = doc.collections.reduce((n, c) => n + c.photos.length, 0);
  const usedPhotos = doc.collections.reduce(
    (n, c) => n + c.photos.filter((p) => p.placements.length > 0).length,
    0,
  );
  const totalPages = doc.spreads.reduce((n, s) => n + s.pages.length, 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(doc.meta.title)} — Photobook Preview</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }

    :root {
      --accent: #E63946;
      --bg: #151515;
      --panel: #252525;
      --border: #333;
      --text: #e0e0e0;
      --dim: #888;
    }

    html, body { height: 100%; overflow: hidden; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      flex-direction: column;
    }

    /* ── Header ── */
    .header {
      display: flex; align-items: center; gap: 16px;
      padding: 0 16px; height: 48px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      flex-shrink: 0; z-index: 100;
    }
    .header h1 { font-size: 15px; font-weight: 600; color: #fff; white-space: nowrap; }
    .header .stats { display: flex; gap: 12px; font-size: 12px; color: var(--dim); }
    .header .stats span { white-space: nowrap; }
    .header .spacer { flex: 1; }

    /* ── Main layout ── */
    .main { display: flex; flex: 1; overflow: hidden; }

    /* ── Thumbnail sidebar ── */
    .sidebar {
      width: 200px;
      background: #1e1e1e;
      border-right: 1px solid var(--border);
      display: flex; flex-direction: column;
      flex-shrink: 0; overflow: hidden;
    }
    .sidebar-header {
      padding: 10px 12px;
      font-size: 11px; font-weight: 600;
      text-transform: uppercase; letter-spacing: 0.5px;
      color: var(--dim);
      border-bottom: 1px solid var(--border);
      display: flex; justify-content: space-between;
    }
    .thumb-list { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
    .thumb {
      display: flex; align-items: center; gap: 8px;
      padding: 6px; border-radius: 6px; cursor: pointer;
      border: 2px solid transparent;
      transition: border-color 0.15s, background 0.15s;
    }
    .thumb:hover { background: #2a2a2a; }
    .thumb.active { border-color: var(--accent); background: #2a2a2a; }
    .thumb-num {
      font-size: 11px; font-weight: 600; color: var(--dim);
      width: 30px; text-align: center; flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }
    .thumb.active .thumb-num { color: var(--accent); }
    .thumb-preview {
      position: relative;
      flex-shrink: 0;
      background: #111; border-radius: 3px;
      overflow: hidden;
      display: flex;
    }
    .thumb-preview .tp-page {
      position: relative;
      background: #1a1a1a;
      overflow: hidden;
    }
    .thumb-preview .tp-page + .tp-page { border-left: 1px solid #333; }
    .thumb-preview .tf {
      position: absolute;
      background: #3a5a7a;
      border: 1px solid #4a6a8a;
      border-radius: 1px;
    }
    .thumb-preview .tf.text { background: #555; border-color: #666; }
    .thumb-empty {
      display: flex; align-items: center; justify-content: center;
      width: 100%; height: 100%; font-size: 9px; color: #555;
    }

    .sidebar-collections {
      border-top: 1px solid var(--border);
      padding: 8px 12px;
      font-size: 11px;
    }
    .collection-row {
      display: flex; align-items: center; gap: 6px;
      padding: 4px 0; color: var(--dim);
    }
    .collection-row .name {
      flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .collection-row .count { font-size: 10px; color: #666; flex-shrink: 0; }
    .mini-bar { width: 36px; height: 3px; background: #333; border-radius: 2px; overflow: hidden; flex-shrink: 0; }
    .mini-bar-fill { height: 100%; background: var(--accent); border-radius: 2px; }

    /* ── Canvas area ── */
    .canvas-area { flex: 1; display: flex; flex-direction: column; overflow: hidden; }

    /* ── Toolbar ── */
    .toolbar {
      display: flex; align-items: center; gap: 6px;
      padding: 8px 12px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      flex-shrink: 0; flex-wrap: wrap;
    }
    .tb-group { display: flex; align-items: center; gap: 4px; }
    .tb-divider { width: 1px; height: 22px; background: var(--border); margin: 0 6px; }
    .tb-spacer { flex: 1; }
    .tb-btn {
      background: #333; border: 1px solid #444; color: var(--text);
      padding: 5px 10px; border-radius: 5px; cursor: pointer;
      font-size: 12px; white-space: nowrap;
      transition: background 0.15s;
      display: inline-flex; align-items: center; gap: 4px;
    }
    .tb-btn:hover:not(:disabled) { background: #444; }
    .tb-btn:disabled { opacity: 0.4; cursor: default; }
    .tb-btn.accent { background: var(--accent); border-color: var(--accent); color: #fff; }
    .tb-btn.accent:hover { background: #d62839; }
    .page-indicator {
      font-size: 12px; color: #ccc; min-width: 80px; text-align: center;
      font-variant-numeric: tabular-nums;
    }
    .zoom-indicator {
      font-size: 11px; color: var(--dim); min-width: 44px; text-align: center;
      font-variant-numeric: tabular-nums;
    }

    /* ── Viewport ── */
    .viewport {
      flex: 1;
      overflow: hidden;
      position: relative;
      background: var(--bg);
      background-image: radial-gradient(circle, #222 1px, transparent 1px);
      background-size: 24px 24px;
      cursor: grab;
      touch-action: none;
    }
    .viewport.dragging { cursor: grabbing; }

    /* ── Spread (1 or 2 pages side by side) ── */
    .spread {
      position: absolute;
      top: 0; left: 0;
      transform-origin: 0 0;
      display: flex;
      flex-direction: column;
      will-change: transform;
    }
    .spread-pages {
      display: flex;
      box-shadow: 0 4px 32px rgba(0,0,0,0.6);
    }
    .spread-labels {
      display: flex;
      justify-content: space-around;
      padding-bottom: 6px;
    }
    .spread-labels.bottom {
      padding-bottom: 0;
      padding-top: 6px;
    }
    .page-label {
      font-size: 11px;
      color: var(--dim);
      text-align: center;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      user-select: none;
    }

    .spread .page {
      background: #fff;
      position: relative;
      overflow: hidden;
      flex-shrink: 0;
    }
    .spread .page:first-child { border-radius: 3px 0 0 3px; }
    .spread .page:last-child { border-radius: 0 3px 3px 0; }
    .spread .page:only-child { border-radius: 3px; }

    /* Gutter shadow between facing pages */
    .spread .page + .page::before {
      content: '';
      position: absolute;
      top: 0; left: 0; bottom: 0;
      width: 24px;
      background: linear-gradient(to right, rgba(0,0,0,0.08), transparent);
      pointer-events: none;
      z-index: 5;
    }

    /* ── Print tolerance overlay ── */
    .tolerance-overlay {
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
      pointer-events: none;
      z-index: 10;
      display: none;
    }
    .tolerance-overlay.visible { display: block; }

    .tol-bleed {
      position: absolute;
      border: 1px dashed rgba(255, 80, 80, 0.7);
      pointer-events: none;
    }
    .tol-safe {
      position: absolute;
      border: 1px dashed rgba(80, 180, 255, 0.7);
      pointer-events: none;
    }
    .tol-label {
      position: absolute;
      font-size: 8px;
      font-weight: 600;
      padding: 1px 4px;
      border-radius: 2px;
      white-space: nowrap;
      pointer-events: none;
    }
    .tol-label.bleed {
      color: #ff8080;
      background: rgba(60, 10, 10, 0.8);
      top: 2px; left: 50%;
      transform: translateX(-50%);
    }
    .tol-label.safe {
      color: #80c0ff;
      background: rgba(10, 30, 60, 0.8);
      bottom: 2px; left: 50%;
      transform: translateX(-50%);
    }

    .page .frame { position: absolute; overflow: hidden; }
    .page .frame img {
      width: 100%; height: 100%;
      display: block; pointer-events: none;
    }
    .page .frame.text-frame {
      display: flex; align-items: center;
      padding: 2%; line-height: 1.4;
      color: #1a1a1a; overflow: hidden;
    }
    .empty-page-msg {
      position: absolute; top: 50%; left: 50%;
      transform: translate(-50%, -50%);
      color: #ccc; font-size: 14px; text-align: center;
    }

    /* ── Photo tooltip ── */
    .photo-tooltip {
      position: fixed;
      background: #1e1e1e;
      border: 1px solid #444;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 12px;
      pointer-events: none;
      z-index: 200;
      display: none;
      max-width: 320px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5);
    }
    .photo-tooltip.visible { display: block; }
    .photo-tooltip .fn { font-weight: 600; color: #fff; margin-bottom: 6px; word-break: break-all; font-size: 11px; }
    .photo-tooltip .row { display: flex; gap: 6px; color: var(--dim); font-size: 11px; padding: 1px 0; }
    .photo-tooltip .row .label { color: #666; min-width: 52px; }
    .photo-tooltip .row .value { color: #ccc; }

    /* ── Status bar ── */
    .statusbar {
      display: flex; align-items: center; gap: 8px;
      padding: 5px 12px;
      background: var(--panel);
      border-top: 1px solid var(--border);
      font-size: 11px; color: var(--dim);
      flex-shrink: 0;
    }
    .statusbar .spacer { flex: 1; }
    .statusbar kbd {
      background: #333; border: 1px solid #444; border-radius: 3px;
      padding: 1px 5px; font-size: 10px; font-family: inherit;
    }

    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #444; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: #555; }

    /* ── Print ── */
    .print-area { display: none; }
    @media print {
      html, body { height: auto; overflow: visible; }
      body { background: #fff; display: block; }
      .header, .sidebar, .toolbar, .statusbar, .photo-tooltip, .main { display: none !important; }
      .print-area { display: block !important; }
      .print-area .page {
        box-shadow: none; page-break-after: always;
        width: ${widthMm}mm !important;
        height: ${heightMm}mm !important;
        margin: 0; position: relative; overflow: hidden; background: #fff;
      }
      .print-area .page:last-child { page-break-after: auto; }
      .print-area .frame { position: absolute; overflow: hidden; }
      .print-area .frame img { width: 100%; height: 100%; display: block; }
      @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>📖 ${escapeHtml(doc.meta.title)}</h1>
    <div class="stats">
      <span>🖼️ ${totalPhotos} photos</span>
      <span>✅ ${usedPhotos} placed</span>
      <span>📄 ${totalPages} pages · ${spreadsData.length} spreads</span>
      <span>📐 ${widthMm}×${heightMm}mm</span>
    </div>
    <div class="spacer"></div>
    <button class="tb-btn accent" onclick="window.print()" title="Print or save as PDF (Ctrl+P)">🖨️ Export PDF</button>
  </div>

  <div class="main">
    <div class="sidebar">
      <div class="sidebar-header">
        <span>Spreads</span>
        <span>${spreadsData.length}</span>
      </div>
      <div class="thumb-list" id="thumbList"></div>
      <div class="sidebar-collections" id="collectionsList"></div>
    </div>

    <div class="canvas-area">
      <div class="toolbar">
        <div class="tb-group">
          <button class="tb-btn" id="prevBtn" title="Previous spread (←)">◀</button>
          <span class="page-indicator" id="pageIndicator">— / ${spreadsData.length}</span>
          <button class="tb-btn" id="nextBtn" title="Next spread (→)">▶</button>
        </div>
        <div class="tb-divider"></div>
        <div class="tb-group">
          <button class="tb-btn" id="zoomOutBtn" title="Zoom out (-)">−</button>
          <span class="zoom-indicator" id="zoomIndicator">100%</span>
          <button class="tb-btn" id="zoomInBtn" title="Zoom in (+)">+</button>
          <button class="tb-btn" id="zoomFitBtn" title="Fit to viewport (F)">⤢ Fit</button>
          <button class="tb-btn" id="zoomResetBtn" title="Reset zoom (0)">1:1</button>
        </div>
        <div class="tb-divider"></div>
        <div class="tb-group">
          <button class="tb-btn" id="toleranceBtn" title="Toggle print tolerance guides (T)">📏 Guides</button>
        </div>
        <div class="tb-spacer"></div>
        <div class="tb-group">
          <span style="font-size:11px;color:var(--dim)" id="frameCount"></span>
        </div>
      </div>

      <div class="viewport" id="viewport">
        <div class="spread" id="spreadCanvas"></div>
      </div>

      <div class="statusbar">
        <span id="statusPage">Spread —</span>
        <span>·</span>
        <span id="statusFrames">0 frames</span>
        <span>·</span>
        <span id="statusZoom">Zoom 100%</span>
        <span class="spacer"></span>
        <span><kbd>←</kbd><kbd>→</kbd> spreads</span>
        <span><kbd>+</kbd><kbd>−</kbd> zoom</span>
        <span><kbd>F</kbd> fit</span>
        <span><kbd>T</kbd> guides</span>
        <span><kbd>0</kbd> reset</span>
        <span>scroll to zoom · drag to pan</span>
      </div>
    </div>
  </div>

  <div class="photo-tooltip" id="photoTooltip"></div>

  <div class="print-area">
    ${printPagesHtml}
  </div>

  <script>
  (function() {
    'use strict';

    // ── Data ──
    const SPREADS = ${JSON.stringify(spreadsData)};
    const COLLECTIONS = ${JSON.stringify(collectionsData)};
    const PAGE_W = ${width};   // points
    const PAGE_H = ${height};  // points
    const PT_TO_PX = 1.333;    // 1pt ≈ 1.333px at 96dpi
    const FACING = ${facingPages};
    const BLEED_PCT_X = ${bleedPctX.toFixed(4)};
    const BLEED_PCT_Y = ${bleedPctY.toFixed(4)};
    const SAFE_PCT_X = ${safePctX.toFixed(4)};
    const SAFE_PCT_Y = ${safePctY.toFixed(4)};
    const BLEED_MM = ${(bleedPt * 0.3528).toFixed(1)};

    // ── State ──
    let currentSpread = 0;
    let zoom = 1;       // user zoom multiplier (1 = fit)
    let fitScale = 1;   // scale to fit viewport
    let panX = 0;
    let panY = 0;
    let isDragging = false;
    let dragStartX = 0, dragStartY = 0;
    let dragStartPanX = 0, dragStartPanY = 0;
    let showTolerance = false;
    const LABEL_HEIGHT = 22; // px for top+bottom page labels

    // ── Elements ──
    const viewport = document.getElementById('viewport');
    const spreadCanvas = document.getElementById('spreadCanvas');
    const thumbList = document.getElementById('thumbList');
    const collectionsList = document.getElementById('collectionsList');
    const pageIndicator = document.getElementById('pageIndicator');
    const zoomIndicator = document.getElementById('zoomIndicator');
    const prevBtn = document.getElementById('prevBtn');
    const nextBtn = document.getElementById('nextBtn');
    const frameCount = document.getElementById('frameCount');
    const statusPage = document.getElementById('statusPage');
    const statusFrames = document.getElementById('statusFrames');
    const statusZoom = document.getElementById('statusZoom');
    const tooltip = document.getElementById('photoTooltip');

    // ── Helpers ──
    function escapeHtml(s) {
      return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function spreadPageCount(s) { return s.pages.length; }

    function spreadWidthPx(spread, scale) {
      return spread.pages.length * PAGE_W * PT_TO_PX * scale;
    }
    function spreadHeightPx(spread, scale) {
      return PAGE_H * PT_TO_PX * scale;
    }

    // ── Build thumbnails (one per spread) ──
    function buildThumbnails() {
      thumbList.innerHTML = '';
      SPREADS.forEach((spread, idx) => {
        const el = document.createElement('div');
        el.className = 'thumb' + (idx === currentSpread ? ' active' : '');
        const pageNums = spread.pages.map(p => p.number).join('–');
        el.title = 'Pages ' + pageNums;

        const num = document.createElement('div');
        num.className = 'thumb-num';
        num.textContent = pageNums;

        const preview = document.createElement('div');
        preview.className = 'thumb-preview';

        const thumbH = 52;
        const pageAspect = PAGE_W / PAGE_H;
        const singleW = Math.round(thumbH * pageAspect);

        spread.pages.forEach(page => {
          const tp = document.createElement('div');
          tp.className = 'tp-page';
          tp.style.width = singleW + 'px';
          tp.style.height = thumbH + 'px';
          if (page.frames.length === 0) {
            tp.innerHTML = '<div class="thumb-empty">·</div>';
          } else {
            page.frames.forEach(f => {
              const tf = document.createElement('div');
              tf.className = 'tf' + (f.type === 'text' ? ' text' : '');
              tf.style.left = f.x + '%';
              tf.style.top = f.y + '%';
              tf.style.width = f.w + '%';
              tf.style.height = f.h + '%';
              tp.appendChild(tf);
            });
          }
          preview.appendChild(tp);
        });

        el.appendChild(num);
        el.appendChild(preview);
        el.addEventListener('click', () => goToSpread(idx));
        thumbList.appendChild(el);
      });
    }

    // ── Build collections ──
    function buildCollections() {
      collectionsList.innerHTML = '';
      COLLECTIONS.forEach(c => {
        const pct = c.total > 0 ? (c.used / c.total) * 100 : 0;
        const row = document.createElement('div');
        row.className = 'collection-row';
        row.title = c.name + ': ' + c.used + '/' + c.total + ' used';
        row.innerHTML =
          '<span class="name">📁 ' + escapeHtml(c.name) + '</span>' +
          '<div class="mini-bar"><div class="mini-bar-fill" style="width:' + pct + '%"></div></div>' +
          '<span class="count">' + c.used + '/' + c.total + '</span>';
        collectionsList.appendChild(row);
      });
    }

    // ── Render current spread ──
    function renderSpread() {
      const spread = SPREADS[currentSpread];
      if (!spread) return;

      spreadCanvas.innerHTML = '';
      let totalFrames = 0;

      // Top labels
      const topLabels = document.createElement('div');
      topLabels.className = 'spread-labels';

      // Pages container
      const pagesEl = document.createElement('div');
      pagesEl.className = 'spread-pages';

      // Bottom labels
      const bottomLabels = document.createElement('div');
      bottomLabels.className = 'spread-labels bottom';

      spread.pages.forEach(page => {
        // Page label (top)
        const topLabel = document.createElement('div');
        topLabel.className = 'page-label';
        topLabel.textContent = 'Page ' + page.number;
        topLabel.style.width = 'var(--page-w, auto)';
        topLabels.appendChild(topLabel);

        // Page label (bottom)
        const botLabel = document.createElement('div');
        botLabel.className = 'page-label';
        botLabel.textContent = 'Page ' + page.number;
        bottomLabels.appendChild(botLabel);

        const pageEl = document.createElement('div');
        pageEl.className = 'page';

        page.frames.forEach(f => {
          totalFrames++;
          const frame = document.createElement('div');
          frame.className = 'frame' + (f.type === 'text' ? ' text-frame' : '');
          frame.style.left = f.x + '%';
          frame.style.top = f.y + '%';
          frame.style.width = f.w + '%';
          frame.style.height = f.h + '%';

          if (f.type === 'image') {
            const img = document.createElement('img');
            img.src = f.src;
            img.style.objectFit = f.fit || 'cover';
            img.draggable = false;
            frame.appendChild(img);
            frame.addEventListener('mouseenter', (e) => showTooltip(e, f));
            frame.addEventListener('mousemove', moveTooltip);
            frame.addEventListener('mouseleave', hideTooltip);
          } else if (f.type === 'text') {
            frame.textContent = f.text || '';
            frame.style.fontFamily = "'" + (f.fontFamily || 'Inter') + "', sans-serif";
            frame.dataset.fontSize = f.fontSize || 12;
          }
          pageEl.appendChild(frame);
        });

        if (page.frames.length === 0) {
          const msg = document.createElement('div');
          msg.className = 'empty-page-msg';
          msg.textContent = 'Empty page';
          pageEl.appendChild(msg);
        }

        // Print tolerance overlay
        const tolOverlay = document.createElement('div');
        tolOverlay.className = 'tolerance-overlay' + (showTolerance ? ' visible' : '');

        const bleedBox = document.createElement('div');
        bleedBox.className = 'tol-bleed';
        bleedBox.style.top = BLEED_PCT_Y + '%';
        bleedBox.style.left = BLEED_PCT_X + '%';
        bleedBox.style.right = BLEED_PCT_X + '%';
        bleedBox.style.bottom = BLEED_PCT_Y + '%';
        tolOverlay.appendChild(bleedBox);

        const bleedLabel = document.createElement('div');
        bleedLabel.className = 'tol-label bleed';
        bleedLabel.textContent = '⬚ bleed ' + BLEED_MM + 'mm';
        tolOverlay.appendChild(bleedLabel);

        const safeBox = document.createElement('div');
        safeBox.className = 'tol-safe';
        safeBox.style.top = SAFE_PCT_Y + '%';
        safeBox.style.left = SAFE_PCT_X + '%';
        safeBox.style.right = SAFE_PCT_X + '%';
        safeBox.style.bottom = SAFE_PCT_Y + '%';
        tolOverlay.appendChild(safeBox);

        const safeLabel = document.createElement('div');
        safeLabel.className = 'tol-label safe';
        safeLabel.textContent = '⬚ safe zone';
        tolOverlay.appendChild(safeLabel);

        pageEl.appendChild(tolOverlay);
        pagesEl.appendChild(pageEl);
      });

      spreadCanvas.appendChild(topLabels);
      spreadCanvas.appendChild(pagesEl);
      spreadCanvas.appendChild(bottomLabels);

      // Update UI
      const pageNums = spread.pages.map(p => p.number).join('–');
      pageIndicator.textContent = pageNums + ' / ' + SPREADS.length + ' spreads';
      frameCount.textContent = totalFrames + ' frames';
      statusPage.textContent = 'Pages ' + pageNums + ' · Spread ' + (currentSpread + 1) + ' of ' + SPREADS.length;
      statusFrames.textContent = totalFrames + ' frames';
      prevBtn.disabled = currentSpread === 0;
      nextBtn.disabled = currentSpread >= SPREADS.length - 1;

      thumbList.querySelectorAll('.thumb').forEach((el, idx) => {
        el.classList.toggle('active', idx === currentSpread);
      });

      updateTransform();
      updateTextSizes();
      updateLabelWidths();
    }

    // ── Update label widths to match page widths ──
    function updateLabelWidths() {
      const scale = currentScale();
      const pageW = PAGE_W * PT_TO_PX * scale;
      spreadCanvas.querySelectorAll('.page-label').forEach(el => {
        el.style.width = pageW + 'px';
      });
    }

    // ── Text sizing (scale with zoom) ──
    function updateTextSizes() {
      const scale = currentScale();
      spreadCanvas.querySelectorAll('.text-frame').forEach(el => {
        const pt = parseFloat(el.dataset.fontSize || '12');
        // fontSize in points → px at current scale
        el.style.fontSize = (pt * PT_TO_PX * scale) + 'px';
      });
    }

    // ── Zoom & pan ──
    function currentScale() {
      return fitScale * zoom;
    }

    function calculateFitScale() {
      const spread = SPREADS[currentSpread];
      if (!spread) return 1;
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      const padding = 80;
      const availW = vw - padding;
      const availH = vh - padding - LABEL_HEIGHT;

      const naturalW = spread.pages.length * PAGE_W * PT_TO_PX;
      const naturalH = PAGE_H * PT_TO_PX;

      const scaleX = availW / naturalW;
      const scaleY = availH / naturalH;
      return Math.min(scaleX, scaleY, 4);
    }

    function updateTransform() {
      const spread = SPREADS[currentSpread];
      if (!spread) return;

      const scale = currentScale();
      const sw = spreadWidthPx(spread, scale);
      const sh = spreadHeightPx(spread, scale);
      const totalH = sh + LABEL_HEIGHT; // pages + labels

      // Size each page
      const pageW = PAGE_W * PT_TO_PX * scale;
      const pageH = PAGE_H * PT_TO_PX * scale;
      spreadCanvas.querySelectorAll('.page').forEach(p => {
        p.style.width = pageW + 'px';
        p.style.height = pageH + 'px';
      });

      // Center in viewport + pan offset (accounting for label height)
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      const baseX = (vw - sw) / 2;
      const baseY = (vh - totalH) / 2;

      spreadCanvas.style.width = sw + 'px';
      spreadCanvas.style.transform =
        'translate(' + (baseX + panX) + 'px,' + (baseY + panY) + 'px)';

      const pct = Math.round(scale * 100);
      zoomIndicator.textContent = pct + '%';
      statusZoom.textContent = 'Zoom ' + pct + '%';

      updateLabelWidths();
    }

    /**
     * Set zoom, optionally keeping a screen point stable (cursor-centered zoom).
     * screenX/screenY are viewport-relative coordinates.
     */
    function setZoom(newZoom, screenX, screenY) {
      const oldScale = currentScale();
      zoom = Math.max(0.05, Math.min(20, newZoom));
      const newScale = currentScale();

      if (screenX !== undefined && screenY !== undefined) {
        const spread = SPREADS[currentSpread];
        const vw = viewport.clientWidth;
        const vh = viewport.clientHeight;

        // Old spread dimensions and position (including labels)
        const oldSw = spreadWidthPx(spread, oldScale);
        const oldSh = spreadHeightPx(spread, oldScale) + LABEL_HEIGHT;
        const oldBaseX = (vw - oldSw) / 2;
        const oldBaseY = (vh - oldSh) / 2;

        // New spread dimensions and position
        const newSw = spreadWidthPx(spread, newScale);
        const newSh = spreadHeightPx(spread, newScale) + LABEL_HEIGHT;
        const newBaseX = (vw - newSw) / 2;
        const newBaseY = (vh - newSh) / 2;

        // Content point under cursor (in unscaled spread coordinates)
        const contentX = (screenX - oldBaseX - panX) / oldScale;
        const contentY = (screenY - oldBaseY - panY) / oldScale;

        // New pan so the same content point stays under cursor
        panX = screenX - newBaseX - contentX * newScale;
        panY = screenY - newBaseY - contentY * newScale;
      }

      updateTransform();
      updateTextSizes();
    }

    function zoomIn() {
      // Zoom toward viewport center
      setZoom(zoom * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
    }
    function zoomOut() {
      setZoom(zoom / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
    }
    function zoomReset() {
      zoom = 1 / fitScale; // 1:1 means actual pixels
      panX = 0; panY = 0;
      updateTransform();
      updateTextSizes();
    }
    function zoomFit() {
      zoom = 1;
      panX = 0; panY = 0;
      fitScale = calculateFitScale();
      updateTransform();
      updateTextSizes();
    }

    function toggleTolerance() {
      showTolerance = !showTolerance;
      spreadCanvas.querySelectorAll('.tolerance-overlay').forEach(el => {
        el.classList.toggle('visible', showTolerance);
      });
      const btn = document.getElementById('toleranceBtn');
      btn.style.background = showTolerance ? 'var(--accent)' : '';
      btn.style.borderColor = showTolerance ? 'var(--accent)' : '';
    }

    // ── Navigation ──
    function goToSpread(idx) {
      currentSpread = Math.max(0, Math.min(SPREADS.length - 1, idx));
      panX = 0; panY = 0;
      fitScale = calculateFitScale();
      renderSpread();
    }
    function nextSpread() { goToSpread(currentSpread + 1); }
    function prevSpread() { goToSpread(currentSpread - 1); }

    // ── Tooltip ──
    function showTooltip(e, f) {
      let html = '<div class="fn">' + escapeHtml(f.filename || '') + '</div>';
      if (f.captureDate) {
        html += '<div class="row"><span class="label">📅</span><span class="value">' + escapeHtml(f.captureDate) + '</span></div>';
      }
      if (f.source) {
        html += '<div class="row"><span class="label">📷</span><span class="value">' + escapeHtml(f.source) + '</span></div>';
      }
      if (f.collection) {
        html += '<div class="row"><span class="label">📁</span><span class="value">' + escapeHtml(f.collection) + '</span></div>';
      }
      if (f.photoWidth && f.photoHeight) {
        html += '<div class="row"><span class="label">📐</span><span class="value">' + f.photoWidth + '×' + f.photoHeight + ' px · ' + escapeHtml(f.aspectRatio || '') + '</span></div>';
      }
      html += '<div class="row"><span class="label">📄</span><span class="value">Page ' + f.pageNumber + '</span></div>';
      tooltip.innerHTML = html;
      tooltip.classList.add('visible');
      moveTooltip(e);
    }
    function moveTooltip(e) {
      const pad = 16;
      let x = e.clientX + pad;
      let y = e.clientY + pad;
      const rect = tooltip.getBoundingClientRect();
      if (x + rect.width > window.innerWidth - 8) x = e.clientX - rect.width - pad;
      if (y + rect.height > window.innerHeight - 8) y = e.clientY - rect.height - pad;
      tooltip.style.left = x + 'px';
      tooltip.style.top = y + 'px';
    }
    function hideTooltip() {
      tooltip.classList.remove('visible');
    }

    // ── Events ──
    prevBtn.addEventListener('click', prevSpread);
    nextBtn.addEventListener('click', nextSpread);
    document.getElementById('zoomInBtn').addEventListener('click', zoomIn);
    document.getElementById('zoomOutBtn').addEventListener('click', zoomOut);
    document.getElementById('zoomFitBtn').addEventListener('click', zoomFit);
    document.getElementById('zoomResetBtn').addEventListener('click', zoomReset);
    document.getElementById('toleranceBtn').addEventListener('click', toggleTolerance);

    // Scroll to zoom (centered on cursor)
    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setZoom(zoom * factor, sx, sy);
    }, { passive: false });

    // Drag to pan
    viewport.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartPanX = panX;
      dragStartPanY = panY;
      viewport.classList.add('dragging');
      hideTooltip();
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      panX = dragStartPanX + (e.clientX - dragStartX);
      panY = dragStartPanY + (e.clientY - dragStartY);
      updateTransform();
    });

    window.addEventListener('mouseup', () => {
      isDragging = false;
      viewport.classList.remove('dragging');
    });

    // Double-click: toggle between fit and 2x zoom at cursor
    viewport.addEventListener('dblclick', (e) => {
      const rect = viewport.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (Math.abs(zoom - 1) < 0.01) {
        setZoom(2, sx, sy);
      } else {
        zoomFit();
      }
    });

    // Keyboard
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      switch (e.key) {
        case 'ArrowLeft': case 'PageUp':
          prevSpread(); e.preventDefault(); break;
        case 'ArrowRight': case 'PageDown': case ' ':
          nextSpread(); e.preventDefault(); break;
        case '+': case '=':
          zoomIn(); e.preventDefault(); break;
        case '-':
          zoomOut(); e.preventDefault(); break;
        case '0':
          zoomReset(); e.preventDefault(); break;
        case 'f': case 'F':
          zoomFit(); e.preventDefault(); break;
        case 't': case 'T':
          toggleTolerance(); e.preventDefault(); break;
        case 'Home':
          goToSpread(0); e.preventDefault(); break;
        case 'End':
          goToSpread(SPREADS.length - 1); e.preventDefault(); break;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
        e.preventDefault();
        window.print();
      }
    });

    // Resize
    let resizeTimeout;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        fitScale = calculateFitScale();
        updateTransform();
        updateTextSizes();
      }, 100);
    });

    // Touch: pinch zoom + pan
    let touchDist = 0, touchMidX = 0, touchMidY = 0;
    viewport.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        touchDist = Math.sqrt(dx*dx + dy*dy);
        const rect = viewport.getBoundingClientRect();
        touchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        touchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      } else if (e.touches.length === 1) {
        isDragging = true;
        dragStartX = e.touches[0].clientX;
        dragStartY = e.touches[0].clientY;
        dragStartPanX = panX;
        dragStartPanY = panY;
      }
    }, { passive: true });

    viewport.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (touchDist > 0) {
          const rect = viewport.getBoundingClientRect();
          const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
          const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
          setZoom(zoom * (dist / touchDist), midX, midY);
        }
        touchDist = dist;
      } else if (e.touches.length === 1 && isDragging) {
        panX = dragStartPanX + (e.touches[0].clientX - dragStartX);
        panY = dragStartPanY + (e.touches[0].clientY - dragStartY);
        updateTransform();
      }
    }, { passive: false });

    viewport.addEventListener('touchend', () => {
      isDragging = false;
      touchDist = 0;
    });

    // ── Init ──
    buildThumbnails();
    buildCollections();
    fitScale = calculateFitScale();
    renderSpread();

    window.addEventListener('load', () => {
      fitScale = calculateFitScale();
      updateTransform();
      updateTextSizes();
    });
  })();
  </script>
</body>
</html>`;
}

// ============================================================================
// Full Export
// ============================================================================

export async function exportProject(
  projectPath: string,
  doc: PhotobookDocument,
  options: ExportOptions,
): Promise<string> {
  switch (options.format) {
    case 'idml':
      return exportIDML(projectPath, doc, options.outputPath);
    case 'html':
      return exportHTML(projectPath, doc, options.outputPath);
    case 'pdf': {
      const result = await exportPdf(projectPath, doc, {
        outputDir: options.outputPath ? path.dirname(options.outputPath) : undefined,
        // Pass the CLI flags through — previously only outputDir was
        // forwarded, so --bleed was silently ignored (exportPdf defaults
        // includeBleed to true anyway) and there was no way to request
        // spread-mode export from the CLI at all.
        includeBleed: options.includeBleed,
        spreads: options.spreads,
      });
      console.log(`Inner pages PDF: ${result.innerPath} (${result.pages} pages)`);
      console.log(`Cover PDF: ${result.coverPath}`);
      if (result.warnings.length > 0) {
        console.log(`⚠️ ${result.warnings.length} warning(s):`);
        result.warnings.slice(0, 20).forEach((w) => console.log(`   ${w}`));
      }
      return result.innerPath;
    }
    default:
      throw new Error(`Unknown export format: ${options.format}`);
  }
}

export * from './spreadView.js';
