/**
 * Print-ready PDF export (Saal Digital style).
 *
 * Produces TWO files, as required by Saal Digital's PDF upload:
 *   - <title>-inner.pdf — single content pages in reading order (not spreads)
 *   - <title>-cover.pdf — one wrap-around page: back | spine | front (LTR)
 *
 * Page media = trim size + bleed on all sides (default 3mm from the document).
 * Image frames that touch an outer cut edge are extended INTO the bleed
 * (re-cropped to cover) so trimming never leaves a white sliver; gutter and
 * spine edges are folds and never extend.
 * Images are cropped with sharp using the exact same geometry math as the
 * editor (imageGeometry.ts), auto-oriented like browsers do, and embedded as
 * JPEG (DCT passthrough — no recompression beyond the crop/resize).
 * Text frames are drawn as TRUE VECTOR TEXT with embedded font subsets
 * (Lora / Inter, both OFL — bundled in assets/fonts): resolution-independent
 * at print, and searchable/selectable in the PDF for archiving. Any other
 * font family falls back to the legacy SVG→PNG raster path so WYSIWYG is
 * preserved for arbitrary user fonts (see drawTextFrameVector).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { PDFDocument, rgb, degrees } from 'pdf-lib';
import * as fontkitNs from '@pdf-lib/fontkit';
import type { PhotobookDocument } from '@photobook/types';
import { COVER_OVERHANG_PT } from '../document/cover.js';

// Dual-package hazard: @pdf-lib/fontkit ships both UMD (main) and ES
// (module) builds with different export shapes — under plain node ESM the
// namespace import exposes the API under .default, while vitest/bundlers
// expose it at the top level. Pick whichever object actually has create()
// so registerFontkit works in every runtime (a namespace-only import
// passed vitest but broke the CLI with "fontkit.create is not a function").
const fontkit: any =
  typeof (fontkitNs as any).create === 'function' ? fontkitNs : (fontkitNs as any).default;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Bundled OFL fonts for vector text. __dirname is dist/export/ after build
// (or src/export/ under vitest) — both two levels below the package root.
const FONTS_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');

export interface PdfExportOptions {
  includeBleed?: boolean; // default true
  cropMarks?: boolean; // default false (Saal templates are page-exact)
  dpi?: number; // default 300
  quality?: number; // JPEG quality 1-100, default 90
  outputDir?: string; // default <project>/exports
  /** Export inner pages as double-page spreads instead of single pages */
  spreads?: boolean; // default false
  /**
   * Text rendering mode. 'vector' (default) draws real vector text with
   * embedded Lora/Inter subsets (unknown families still fall back to raster
   * per frame); 'raster' forces the legacy SVG→PNG path for all text.
   */
  textMode?: 'vector' | 'raster';
}

export interface PdfExportResult {
  innerPath: string;
  coverPath: string;
  pages: number;
  warnings: string[];
}

const PT_PER_INCH = 72;

// ── Geometry (mirrors packages/ui/src/editor/imageGeometry.ts exactly) ──

interface Geo {
  left: number;
  top: number;
  width: number;
  height: number;
}

function effectiveAnchor(c: any, photo: { width: number; height: number }, fw: number, fh: number) {
  let x = c.anchorX ?? 0.5;
  let y = c.anchorY ?? 0.5;
  if (c.anchorX === undefined && c.anchorY === undefined) {
    const tx = c.offsetX ?? 0;
    const ty = c.offsetY ?? 0;
    const k = c.contentScale ?? 1;
    if (!tx && !ty && k === 1) {
      const photoPortrait = photo.height > photo.width;
      const framePortrait = fh > fw;
      if (photoPortrait && !framePortrait) y = 0.3;
    }
  }
  return { x, y };
}

function imageGeometry(frame: any, photo: { width: number; height: number }): Geo | null {
  const c = frame.content;
  const fw = frame.width,
    fh = frame.height;
  // Content rotation (photo rotates inside the frame): 90/270 swap the
  // effective photo dimensions for the fill/crop math.
  const rot = ((((c.rotation as number | undefined) ?? 0) % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const iw = swap ? photo.height : photo.width;
  const ih = swap ? photo.width : photo.height;
  if (!iw || !ih || fw <= 0 || fh <= 0) return null;
  const fit = c.fit ?? 'fill';
  if (fit === 'stretch') return null;
  const s0 = fit === 'fill' ? Math.max(fw / iw, fh / ih) : Math.min(fw / iw, fh / ih);
  const cw = iw * s0,
    ch = ih * s0;
  const k = c.contentScale ?? 1;
  const tx = c.offsetX ?? 0,
    ty = c.offsetY ?? 0;
  const anchor = effectiveAnchor(c, photo, fw, fh);
  const x0 = (fw - cw) * anchor.x;
  const y0 = (fh - ch) * anchor.y;
  return {
    left: fw / 2 + (x0 - fw / 2) * k + tx,
    top: fh / 2 + (y0 - fh / 2) * k + ty,
    width: cw * k,
    height: ch * k,
  };
}

// ── Helpers ──

function resolvePhotoPath(projectPath: string, photoPath: string): string {
  return path.isAbsolute(photoPath) ? photoPath : path.resolve(projectPath, photoPath);
}

/**
 * sharp cannot decode HEIC/HEIF (no libheif plugin for newer compressions),
 * while browsers/Safari can — so the app renders them fine. On macOS, fall
 * back to sips (ImageIO) to convert to a temporary JPEG first.
 */
async function ensureDecodable(absPath: string): Promise<string> {
  if (!/\.(heic|heif)$/i.test(absPath)) return absPath;
  if (process.platform !== 'darwin') return absPath;
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const run = promisify(execFile);
  const tmp = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'photobook-pdf-')),
    path.basename(absPath).replace(/\.(heic|heif)$/i, '.jpg'),
  );
  await run('sips', ['-s', 'format', 'jpeg', absPath, '--out', tmp]);
  return tmp;
}

/**
 * sharp's bundled librsvg resolves SVG text through fontconfig, which on
 * macOS sees NONE of the system fonts (/System/Library/Fonts) — text would
 * rasterize in a last-resort fallback instead of Georgia/Helvetica, breaking
 * WYSIWYG with the editor. Point fontconfig at the macOS font directories
 * before the first text render. fontconfig initializes lazily on first use,
 * so this must run before any sharp SVG rasterization in the process.
 */
function ensureMacOSFonts(): void {
  if (process.platform !== 'darwin') return;
  if (process.env.PHOTOBOOK_FONTCONFIG_READY) return;
  try {
    const dir = path.join(os.tmpdir(), 'photobook-fc');
    const cacheDir = path.join(dir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const confPath = path.join(dir, 'fonts.conf');
    fs.writeFileSync(
      confPath,
      `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>/System/Library/Fonts</dir>
  <dir>/System/Library/Fonts/Supplemental</dir>
  <dir>/Library/Fonts</dir>
  <dir>${os.homedir()}/Library/Fonts</dir>
  <cachedir>${cacheDir}</cachedir>
</fontconfig>`,
    );
    process.env.FONTCONFIG_FILE = confPath;
    process.env.PHOTOBOOK_FONTCONFIG_READY = '1';
  } catch {
    // Non-fatal: text falls back to whatever fontconfig can see
  }
}

function collectPhotos(doc: PhotobookDocument): Map<string, any> {
  const map = new Map<string, any>();
  for (const c of (doc as any).collections ?? []) {
    for (const p of c.photos ?? []) map.set(p.id, p);
  }
  return map;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Rasterize a text frame to a PNG buffer at the target dpi (via SVG).
 *  Supports 0/90/180/270 degree rotation about the frame center. */
async function renderTextFrame(frame: any, dpi: number, rotation = 0): Promise<Buffer> {
  const c = frame.content;
  const scale = dpi / PT_PER_INCH;
  const wPx = Math.max(1, frame.width * scale);
  const hPx = Math.max(1, frame.height * scale);
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const W = swap ? hPx : wPx;
  const H = swap ? wPx : hPx;
  const fontSize = (c.fontSize ?? 14) * scale;
  const pad = 3 * scale;
  // Pass the editor's font stack through so the PDF matches the screen.
  // fontconfig resolves macOS system fonts (see ensureMacOSFonts); strip
  // characters that could break the SVG attribute.
  const family =
    String(c.fontFamily ?? '')
      .replace(/["'<>&]/g, '')
      .trim() || 'Helvetica, Arial, sans-serif';
  const weight = c.fontWeight === 'bold' ? 'bold' : 'normal';
  const style = c.fontStyle === 'italic' ? 'italic' : 'normal';
  const color = c.color ?? '#1a1a1a';
  const align = c.textAlign ?? 'left';
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const x = align === 'center' ? wPx / 2 : align === 'right' ? wPx - pad : pad;
  const lines = String(c.text ?? '').split('\n');
  const lineHeight = fontSize * 1.3;
  const textEls = lines
    .map(
      (line, i) =>
        `<text x="${x}" y="${pad + fontSize * 0.9 + i * lineHeight}" font-family="${family}" font-size="${fontSize}" font-weight="${weight}" font-style="${style}" fill="${color}" text-anchor="${anchor}">${escapeXml(line)}</text>`,
    )
    .join('');
  // Rotate the w×h text layout about the canvas center into the W×H canvas
  const content =
    rot === 0
      ? textEls
      : `<g transform="translate(${W / 2} ${H / 2}) rotate(${rot}) translate(${-wPx / 2} ${-hPx / 2})">${textEls}</g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${content}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// ── Vector text (embedded font subsets) ──

export interface ResolvedFont {
  file: string; // file name inside assets/fonts
  family: 'Lora' | 'Inter';
  weight: number; // nearest available weight (Lora: 400/700, Inter: 300/400/700)
}

/**
 * Map an editor font stack + weight to a bundled OFL font file.
 * Returns null when the family is not bundled — the caller then falls back
 * to the raster path so arbitrary user fonts still render WYSIWYG.
 * Exported for testing.
 */
export function resolveBundledFont(
  fontFamily: string | undefined,
  fontWeight: string | number | undefined,
): ResolvedFont | null {
  const family = String(fontFamily ?? '').toLowerCase();
  const isLora = family.includes('lora');
  const isInter = family.includes('inter');
  if (!isLora && !isInter) return null;
  const parsed =
    typeof fontWeight === 'number' ? fontWeight : parseInt(String(fontWeight ?? ''), 10);
  const weight = Number.isFinite(parsed)
    ? parsed
    : String(fontWeight ?? '').toLowerCase() === 'bold'
      ? 700
      : 400;
  const available = isLora ? [400, 700] : [300, 400, 700];
  const nearest = available.reduce((a, b) => (Math.abs(b - weight) < Math.abs(a - weight) ? b : a));
  const name = isLora ? 'Lora' : 'Inter';
  const suffix = nearest === 300 ? 'Light' : nearest === 700 ? 'Bold' : 'Regular';
  return { file: `${name}-${suffix}.ttf`, family: name, weight: nearest };
}

/** Parse '#rgb' / '#rrggbb' to a pdf-lib color. Exported for testing. */
export function hexToRgb(hex: string | undefined) {
  const h = String(hex ?? '#1a1a1a').replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const n = parseInt(full.slice(0, 6), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// Embedded-font cache per PDFDocument (inner and cover are separate docs)
const embeddedFontCache = new WeakMap<object, Map<string, any>>();

async function getEmbeddedFont(pdf: any, spec: ResolvedFont) {
  let cache = embeddedFontCache.get(pdf);
  if (!cache) {
    cache = new Map();
    embeddedFontCache.set(pdf, cache);
  }
  let font = cache.get(spec.file);
  if (!font) {
    const bytes = fs.readFileSync(path.join(FONTS_DIR, spec.file));
    font = await pdf.embedFont(bytes, { subset: true });
    cache.set(spec.file, font);
  }
  return font;
}

/**
 * Draw a text frame as real vector text with an embedded font subset.
 * Layout mirrors renderTextFrame (the raster path) exactly: 3pt padding,
 * first baseline at 0.9×fontSize from the frame top, line height 1.3×fontSize,
 * same left/center/right anchors, rotation about the frame center.
 *
 * Returns false when the family is not bundled or textMode is 'raster'
 * (caller then uses the raster path). All fallible work — font load/embed
 * and width measurement — happens BEFORE the first draw call, so a failure
 * can still fall back to raster without double-drawing.
 */
async function drawTextFrameVector(
  ctx: RenderCtx,
  page: any,
  frame: any,
  fx: number,
  fyTop: number,
  fw: number,
  fh: number,
  mediaH: number,
  rot: number,
): Promise<boolean> {
  if (ctx.textMode === 'raster') return false;
  const c = frame.content;
  const spec = resolveBundledFont(c.fontFamily, c.fontWeight);
  if (!spec) return false;

  const font = await getEmbeddedFont(ctx.pdf, spec);
  const fontSize = c.fontSize ?? 14;
  const pad = 3;
  const lineHeight = fontSize * 1.3;
  const lines = String(c.text ?? '').split('\n');
  const align = c.textAlign ?? 'left';
  const color = hexToRgb(c.color);

  // Preflight: measure every line before drawing anything
  const widths = lines.map((l) => font.widthOfTextAtSize(l, fontSize));

  // Rotation pivot = frame center in PDF coords (matches the raster path,
  // which rotates the layout about the canvas center). SVG rotate() is
  // clockwise-positive on screen; PDF rotate is counterclockwise-positive
  // (y-up), hence the mirrored angle.
  const cx = fx + fw / 2;
  const cy = mediaH - (fyTop + fh / 2);
  const angleDeg = (360 - rot) % 360;
  const theta = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    // Baseline start in unrotated frame space (PDF coords, y-up)
    let x = fx + pad;
    if (align === 'center') x = fx + fw / 2 - widths[i] / 2;
    else if (align === 'right') x = fx + fw - pad - widths[i];
    const y = mediaH - (fyTop + pad + fontSize * 0.9 + i * lineHeight);
    // Rotate the baseline start about the frame center; pdf-lib rotates the
    // glyphs about the draw origin, so this reproduces center-pivot rotation.
    const dx = x - cx;
    const dy = y - cy;
    page.drawText(lines[i], {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
      size: fontSize,
      font,
      color,
      rotate: degrees(angleDeg),
    });
  }
  return true;
}

// ── Page rendering ──

interface RenderCtx {
  pdf: PDFDocument;
  doc: PhotobookDocument;
  photos: Map<string, any>;
  projectPath: string;
  bleed: number;
  dpi: number;
  quality: number;
  textMode: 'vector' | 'raster';
  warnings: string[];
}

interface BleedSides {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}

export interface FrameExtension {
  extL: number;
  extR: number;
  extT: number;
  extB: number;
}

/**
 * Bleed/overhang extension for an image frame: a frame that touches an OUTER
 * cut edge is extended into the bleed area (and, on cover panels, through the
 * board overhang via extraEdgeExtension) so trimming never leaves a white
 * sliver. Gutter and spine edges never extend — those are folds, not cuts.
 * Pure function, exported for testing.
 */
export function computeFrameExtension(
  frame: { x: number; y: number; width: number; height: number },
  panelW: number,
  panelH: number,
  sides: BleedSides,
  bleed: number,
  extraEdgeExtension?: { top?: number; bottom?: number },
): FrameExtension {
  const eps = 1; // pt tolerance for "touching" the panel edge
  const touchT = frame.y <= eps;
  const touchB = frame.y + frame.height >= panelH - eps;
  const extL = sides.left && frame.x <= eps ? bleed : 0;
  const extR = sides.right && frame.x + frame.width >= panelW - eps ? bleed : 0;
  const extT = sides.top && touchT ? bleed + (extraEdgeExtension?.top ?? 0) : 0;
  const extB = sides.bottom && touchB ? bleed + (extraEdgeExtension?.bottom ?? 0) : 0;
  return { extL, extR, extT, extB };
}

async function renderFrame(
  ctx: RenderCtx,
  page: any,
  frame: any,
  offsetX: number,
  offsetY: number,
  mediaH: number,
  pageLabel: string,
  panelW: number,
  panelH: number,
  sides: BleedSides,
  extraEdgeExtension?: { top?: number; bottom?: number },
) {
  const { pdf, photos, projectPath, bleed, dpi, quality, warnings } = ctx;
  let fx = bleed + offsetX + frame.x;
  let fyTop = bleed + offsetY + frame.y; // from top
  let fw = frame.width,
    fh = frame.height;

  if (frame.content?.type === 'text') {
    try {
      const rot = (((frame.rotation ?? 0) % 360) + 360) % 360;
      // Vector text with embedded font subsets (default). Falls back to the
      // legacy raster path for unbundled font families or textMode 'raster'.
      const vector = await drawTextFrameVector(ctx, page, frame, fx, fyTop, fw, fh, mediaH, rot);
      if (!vector) {
        const png = await renderTextFrame(frame, dpi, rot);
        const img = await pdf.embedPng(png);
        // Rotation is about the frame center; 90/270 swap the visual dims
        const swap = rot === 90 || rot === 270;
        const visW = swap ? fh : fw;
        const visH = swap ? fw : fh;
        const cx = fx + fw / 2;
        const cyTop = fyTop + fh / 2;
        page.drawImage(img, {
          x: cx - visW / 2,
          y: mediaH - cyTop - visH / 2,
          width: visW,
          height: visH,
        });
      }
    } catch (e) {
      warnings.push(`Text frame on ${pageLabel} failed to render: ${(e as Error).message}`);
    }
    return;
  }

  if (frame.content?.type !== 'image') return;

  // Bleed extension: an image frame that touches an OUTER cut edge is
  // extended into the bleed area (the image is re-cropped to cover the
  // extended rect) so trimming never leaves a white sliver. Gutter and
  // spine edges never extend — those are folds, not cuts.
  const { extL, extR, extT, extB } = computeFrameExtension(
    frame,
    panelW,
    panelH,
    sides,
    bleed,
    extraEdgeExtension,
  );
  if (extL || extR || extT || extB) {
    fx -= extL;
    fyTop -= extT;
    fw += extL + extR;
    fh += extT + extB;
    frame = { ...frame, x: frame.x - extL, y: frame.y - extT, width: fw, height: fh };
  }

  const photo = photos.get(frame.content.photoId);
  if (!photo) {
    warnings.push(`Image frame on ${pageLabel} references unknown photo ${frame.content.photoId}`);
    return;
  }
  const absPath = resolvePhotoPath(projectPath, photo.path);
  if (!fs.existsSync(absPath)) {
    warnings.push(`Missing file for "${photo.filename}" on ${pageLabel}: ${absPath}`);
    return;
  }

  const c = frame.content;
  const fit = c.fit ?? 'fill';
  // Content rotation (photo rotates inside the frame). sharp honors only the
  // FIRST rotate call, so EXIF auto-orientation and content rotation are
  // combined into a single explicit angle.
  const contentRot = ((((c.rotation as number | undefined) ?? 0) % 360) + 360) % 360;
  const makeBase = async () => {
    const decodable = await ensureDecodable(absPath);
    let p = sharp(decodable);
    if (contentRot) {
      const meta = await sharp(decodable).metadata();
      const exifAngle =
        meta.orientation === 6
          ? 90
          : meta.orientation === 3
            ? 180
            : meta.orientation === 8
              ? 270
              : 0;
      p = p.rotate((exifAngle + contentRot) % 360);
    } else {
      p = p.rotate(); // auto-orient like browsers (EXIF)
    }
    // Mirror in display space (after rotation) — matches the editor's
    // post-rotate CSS scale transform on the img element.
    if (c.mirrorX) p = p.flop();
    if (c.mirrorY) p = p.flip();
    // Flatten alpha onto the page white before JPEG encoding: JPEG has no
    // alpha channel, and sharp's default flatten background is BLACK — a
    // transparent PNG (the route map) would otherwise print as a black box.
    // The editor shows the page white through transparent pixels, so white
    // is the WYSIWYG match. No-op for images without an alpha channel.
    p = p.flatten({ background: '#ffffff' });
    return p;
  };

  if (fit === 'stretch' || !imageGeometry(frame, photo)) {
    // Stretch: draw the whole (auto-oriented) image into the frame rect
    try {
      const buf = await (
        await makeBase()
      )
        .resize({
          width: Math.max(1, Math.round((fw / PT_PER_INCH) * dpi)),
          height: Math.max(1, Math.round((fh / PT_PER_INCH) * dpi)),
          fit: 'fill',
        })
        .jpeg({ quality })
        .toBuffer();
      const img = await pdf.embedJpg(buf);
      page.drawImage(img, { x: fx, y: mediaH - fyTop - fh, width: fw, height: fh });
    } catch (e) {
      warnings.push(`Image "${photo.filename}" on ${pageLabel} failed: ${(e as Error).message}`);
    }
    return;
  }

  const geo = imageGeometry(frame, photo)!;
  // Visible region = intersection of frame rect and geometry rect (frame-local pt)
  const visL = Math.max(0, geo.left);
  const visT = Math.max(0, geo.top);
  const visR = Math.min(fw, geo.left + geo.width);
  const visB = Math.min(fh, geo.top + geo.height);
  if (visR <= visL || visB <= visT) {
    warnings.push(
      `Photo "${photo.filename}" on ${pageLabel} is positioned entirely outside its frame`,
    );
    return;
  }

  // Map visible region to source pixels (display orientation)
  const iw = photo.width,
    ih = photo.height;
  let sx = ((visL - geo.left) / geo.width) * iw;
  let sy = ((visT - geo.top) / geo.height) * ih;
  const sw = ((visR - visL) / geo.width) * iw;
  const sh = ((visB - visT) / geo.height) * ih;
  // Display-space mirror (base was flopped/flipped after rotation): the
  // visible region's source window mirrors within the base image.
  if (c.mirrorX) sx = iw - sx - sw;
  if (c.mirrorY) sy = ih - sy - sh;

  const visWpt = visR - visL;
  const visHpt = visB - visT;
  const effectiveDpi = sw / (visWpt / PT_PER_INCH);
  if (effectiveDpi < dpi) {
    warnings.push(
      `Low resolution: "${photo.filename}" on ${pageLabel} prints at ~${Math.round(effectiveDpi)} dpi (target ${dpi})`,
    );
  }

  const targetW = Math.max(1, Math.min(Math.round(sw), Math.round((visWpt / PT_PER_INCH) * dpi)));
  const targetH = Math.max(1, Math.min(Math.round(sh), Math.round((visHpt / PT_PER_INCH) * dpi)));

  try {
    const buf = await (
      await makeBase()
    )
      .extract({
        left: Math.max(0, Math.round(sx)),
        top: Math.max(0, Math.round(sy)),
        width: Math.max(1, Math.min(Math.round(sw), iw - Math.max(0, Math.round(sx)))),
        height: Math.max(1, Math.min(Math.round(sh), ih - Math.max(0, Math.round(sy)))),
      })
      .resize({ width: targetW, height: targetH, fit: 'fill' })
      .jpeg({ quality })
      .toBuffer();
    const img = await pdf.embedJpg(buf);
    page.drawImage(img, {
      x: fx + visL,
      y: mediaH - fyTop - visT - visHpt,
      width: visWpt,
      height: visHpt,
    });
  } catch (e) {
    warnings.push(`Image "${photo.filename}" on ${pageLabel} failed: ${(e as Error).message}`);
  }
}

async function renderPage(
  ctx: RenderCtx,
  pdfPage: any,
  docPage: any,
  offsetX: number,
  offsetY: number,
  mediaH: number,
  label: string,
  panelW: number,
  panelH: number,
  sides: BleedSides,
  extraEdgeExtension?: { top?: number; bottom?: number },
) {
  const frames = [...(docPage.frames ?? [])].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
  for (const frame of frames) {
    // Text rotation is supported (renderTextFrame); image rotation is not yet
    if (frame.rotation && frame.content?.type !== 'text') {
      ctx.warnings.push(
        `Rotated image frame on ${label} exported without rotation (unsupported in v1)`,
      );
    }
    await renderFrame(
      ctx,
      pdfPage,
      frame,
      offsetX,
      offsetY,
      mediaH,
      label,
      panelW,
      panelH,
      sides,
      extraEdgeExtension,
    );
  }
}

// ── Main export ──

/**
 * Sanitize a document title for use as an export filename: runs of characters
 * outside [A-Za-z0-9_-] collapse to a single '-', leading/trailing dashes are
 * stripped, and an empty result falls back to 'photobook'.
 *
 * Implemented as a manual scan rather than regex: quantifier regexes over
 * uncontrolled input (the document title) were flagged by CodeQL
 * (js/polynomial-redos) — e.g. /-+$/ backtracks quadratically on dash-heavy
 * strings. This loop is trivially linear. Exported for testing.
 */
export function sanitizeFilename(raw: string): string {
  let out = '';
  let inInvalidRun = false;
  for (const ch of raw) {
    const code = ch.codePointAt(0)!;
    const isWord =
      (code >= 0x30 && code <= 0x39) || // 0-9
      (code >= 0x41 && code <= 0x5a) || // A-Z
      (code >= 0x61 && code <= 0x7a) || // a-z
      code === 0x5f; // _
    if (isWord || code === 0x2d) {
      // word char or '-'
      out += ch;
      inInvalidRun = false;
    } else if (!inInvalidRun) {
      out += '-';
      inInvalidRun = true;
    }
  }
  let start = 0;
  while (start < out.length && out[start] === '-') start++;
  let end = out.length;
  while (end > start && out[end - 1] === '-') end--;
  return out.slice(start, end) || 'photobook';
}

export async function exportPdf(
  projectPath: string,
  doc: PhotobookDocument,
  options: PdfExportOptions = {},
): Promise<PdfExportResult> {
  ensureMacOSFonts();
  const includeBleed = options.includeBleed ?? true;
  const dpi = options.dpi ?? 300;
  const quality = options.quality ?? 90;
  const textMode = options.textMode ?? 'vector';
  const d = doc as any;
  const trimW = d.page.width;
  const trimH = d.page.height;
  const bleed = includeBleed ? (d.page.bleed ?? 0) : 0;
  const warnings: string[] = [];
  const photos = collectPhotos(doc);
  const outDir = options.outputDir ?? path.join(projectPath, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const title = sanitizeFilename(d.meta?.title ?? 'photobook');

  const ctx: RenderCtx = {
    pdf: null as any,
    doc,
    photos,
    projectPath,
    bleed,
    dpi,
    quality,
    textMode,
    warnings,
  };

  // ── Inner pages ──
  const innerPdf = await PDFDocument.create();
  innerPdf.registerFontkit(fontkit); // required for embedFont (vector text)
  ctx.pdf = innerPdf;
  const mediaW = trimW + 2 * bleed;
  const mediaH = trimH + 2 * bleed;
  const spreadMode = options.spreads ?? false;
  const contentSpreads = (d.spreads ?? []).filter((s: any) => s.type !== 'cover');

  // Which panel edges are outer CUT edges (bleed extends there) vs folds
  // (gutter/spine — never extended). The first page of a spread is the
  // left page; a solo page is cut on both sides.
  const pageSides = new Map<number, BleedSides>();
  for (const s of contentSpreads) {
    const sp = [...(s.pages ?? [])].sort((a: any, b: any) => a.number - b.number);
    sp.forEach((p: any, idx: number) => {
      const solo = sp.length === 1;
      pageSides.set(p.number, {
        left: solo || idx === 0,
        right: solo || idx === sp.length - 1,
        top: true,
        bottom: true,
      });
    });
  }
  const sidesFor = (pageNumber: number): BleedSides =>
    pageSides.get(pageNumber) ?? { left: true, right: true, top: true, bottom: true };

  if (spreadMode) {
    // Double-page spreads: one PDF page per spread, continuous layflat
    // (bleed only on the outer edges, no gutter bleed between pages)
    const spreadMediaW = 2 * trimW + 2 * bleed;
    for (const s of contentSpreads) {
      const pdfPage = innerPdf.addPage([spreadMediaW, mediaH]);
      pdfPage.drawRectangle({
        x: 0,
        y: 0,
        width: spreadMediaW,
        height: mediaH,
        color: rgb(1, 1, 1),
      });
      const pages = [...(s.pages ?? [])].sort((a: any, b: any) => a.number - b.number);
      for (let i = 0; i < pages.length; i++) {
        // renderFrame adds the bleed itself; offsetX is the panel offset
        await renderPage(
          ctx,
          pdfPage,
          pages[i],
          i * trimW,
          0,
          mediaH,
          `spread pages ${pages.map((p: any) => p.number).join('–')}`,
          trimW,
          trimH,
          sidesFor(pages[i].number),
        );
      }
    }
  } else {
    // Single pages in reading order
    const contentPages = contentSpreads
      .flatMap((s: any) => s.pages ?? [])
      .filter((p: any) => p.number > 0)
      .sort((a: any, b: any) => a.number - b.number);

    for (const p of contentPages) {
      const pdfPage = innerPdf.addPage([mediaW, mediaH]);
      pdfPage.drawRectangle({ x: 0, y: 0, width: mediaW, height: mediaH, color: rgb(1, 1, 1) });
      await renderPage(
        ctx,
        pdfPage,
        p,
        0,
        0,
        mediaH,
        `page ${p.number}`,
        trimW,
        trimH,
        sidesFor(p.number),
      );
    }
  }
  const innerPageCount = spreadMode
    ? contentSpreads.length
    : contentSpreads.reduce(
        (n: number, s: any) => n + (s.pages ?? []).filter((p: any) => p.number > 0).length,
        0,
      );

  // ── Cover: one wrap-around page, back | spine | front (LTR) ──
  // Saal model: cover panels extend COVER_OVERHANG_PT above/below the
  // interior pages (board overhang); edge-touching photos extend through
  // it so the wrapped board edges never print white.
  const coverPdf = await PDFDocument.create();
  coverPdf.registerFontkit(fontkit); // required for embedFont (vector text)
  ctx.pdf = coverPdf;
  const coverSpread = (d.spreads ?? []).find((s: any) => s.type === 'cover');
  const spineW = d.spineWidth ?? 0;
  const coverOverhang = COVER_OVERHANG_PT;
  const coverW = 2 * trimW + spineW + 2 * bleed;
  const coverH = trimH + 2 * bleed + 2 * coverOverhang;
  if (coverSpread) {
    const pdfPage = coverPdf.addPage([coverW, coverH]);
    pdfPage.drawRectangle({ x: 0, y: 0, width: coverW, height: coverH, color: rgb(1, 1, 1) });
    // Panel x offsets by page number: 0=back (left), -1=spine, -2=front (right)
    const panelOffset = (pageNumber: number) =>
      pageNumber === 0 ? 0 : pageNumber === -1 ? trimW : trimW + spineW;
    for (const p of coverSpread.pages ?? []) {
      const n = p.number;
      // Back cover (0) is cut on the left, front cover (-2) on the right;
      // the spine (-1) is all folds — no side bleed. Top/bottom always cut.
      const sides: BleedSides = { left: n === 0, right: n === -2, top: true, bottom: true };
      const pw = n === -1 ? spineW : trimW;
      await renderPage(
        ctx,
        pdfPage,
        p,
        panelOffset(n),
        coverOverhang,
        coverH,
        `cover panel ${n}`,
        pw,
        trimH,
        sides,
        { top: coverOverhang, bottom: coverOverhang },
      );
    }
    // Spine text comes from the document's rotated spine text frame
    // (createSpineTextFrame) via the normal text rendering path.
  } else {
    warnings.push('No cover spread found — cover PDF left empty');
    coverPdf.addPage([coverW, coverH]);
  }

  const innerPath = path.join(
    outDir,
    spreadMode ? `${title}-inner-spreads.pdf` : `${title}-inner.pdf`,
  );
  const coverPath = path.join(outDir, `${title}-cover.pdf`);
  fs.writeFileSync(innerPath, await innerPdf.save());
  fs.writeFileSync(coverPath, await coverPdf.save());

  return { innerPath, coverPath, pages: innerPageCount, warnings };
}
