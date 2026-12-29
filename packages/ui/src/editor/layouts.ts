// ============================================================================
// Layout Templates — varied page arrangements for auto-fill and manual apply
//
// SINGLE SOURCE OF TRUTH: the template list is derived from core's
// LAYOUT_TEMPLATES (packages/core/src/layout). The editor previously carried
// its own hardcoded list (17 templates) that diverged from the MCP/core list
// — app layouts and MCP layouts could drift apart. Now both consume core.
// Custom user layouts (localStorage) are appended in getAllLayouts().
// ============================================================================

// Browser-safe subpath import: the core barrel ('@photobook/core') re-exports
// Node-only modules (photos/index.ts -> sharp, export/pdf.ts -> pdf-lib), and
// bundling those for the browser crashes the whole app on load ("process is
// not defined" from sharp -> white window). The layout subpath only pulls
// browser-safe modules (uuid + type-only imports).
import {
  LAYOUT_TEMPLATES as CORE_TEMPLATES,
  mirrorSlots,
  flipSlotsY,
  adjustGapSlots,
  type GapSize,
} from '@photobook/core/layout';

export interface LayoutSlot {
  x: number; // 0-1 fraction of page width
  y: number; // 0-1 fraction of page height
  width: number; // 0-1 fraction of page width
  height: number; // 0-1 fraction of page height
}

export type { GapSize };

export interface LayoutTemplate {
  id: string;
  name: string;
  category: 'grid' | 'hero' | 'asymmetric' | 'strip' | 'collage' | 'spread';
  slots: LayoutSlot[];
  description: string;
  /** Total photos across the whole template (spread templates span pages) */
  photoCount?: number;
  /** Spread-level templates: per-page slots. Applying fills both facing pages. */
  pages?: LayoutSlot[][];
  /**
   * Spread-frame templates (the Spread.frames model): ONE frame belonging to
   * the spread, continuous across the gutter. Geometry is normalized to the
   * FULL spread width (x/width) and the page height (y/height) — applying
   * lands the frame in spread.frames (spread coordinates).
   */
  spreadFrames?: LayoutSlot[];
}

// Margin and gap as fractions of page dimensions
const M = 0.04; // ~4% margin
const G = 0.025; // ~2.5% gap

function grid(cols: number, rows: number): LayoutSlot[] {
  const slots: LayoutSlot[] = [];
  const cellW = (1 - 2 * M - (cols - 1) * G) / cols;
  const cellH = (1 - 2 * M - (rows - 1) * G) / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      slots.push({
        x: M + c * (cellW + G),
        y: M + r * (cellH + G),
        width: cellW,
        height: cellH,
      });
    }
  }
  return slots;
}

const CATEGORY_MAP: Record<string, LayoutTemplate['category']> = {
  grid: 'grid',
  editorial: 'hero',
  component: 'collage',
  spread: 'spread',
};

interface CoreFrameLike {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function toSlots(frames: CoreFrameLike[]): LayoutSlot[] {
  return frames
    .filter((f) => f.type === 'image')
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
}

export const LAYOUT_TEMPLATES: LayoutTemplate[] = CORE_TEMPLATES.map((t) => ({
  id: t.id,
  name: t.name,
  category: CATEGORY_MAP[t.category] ?? 'grid',
  slots: toSlots(t.frames),
  description: t.description ?? '',
  photoCount: t.pages ? t.pages.reduce((n, p) => n + toSlots(p).length, 0) : t.photoCount,
  pages: t.pages?.map(toSlots),
  spreadFrames: t.spreadFrames ? toSlots(t.spreadFrames) : undefined,
}));

/**
 * Transform a template for preview and application:
 * - page templates mirror WITHIN the page (mirrorX) and/or flip vertically
 *   (mirrorY) — grids and clouds with 4+ photos can be mirrored along both
 *   axes, composing to a 180° rotation;
 * - spread templates SWAP the page sides (a hero that was left moves right)
 *   and mirror within each page;
 * - gapSize/gapScale adjust the white space between frames ('small' tightens,
 *   'large' adds breathing room; gapScale is a continuous override where
 *   1.0 = default).
 */
export function transformTemplate(
  t: LayoutTemplate,
  mirrorX: boolean,
  mirrorY: boolean,
  gapSize: GapSize = 'medium',
  gapScale?: number,
): LayoutTemplate {
  const xform = (slots: LayoutSlot[]): LayoutSlot[] => {
    let out = mirrorX ? mirrorSlots(slots) : slots;
    if (mirrorY) out = flipSlotsY(out);
    if (gapSize !== 'medium' || gapScale !== undefined)
      out = adjustGapSlots(out, gapSize, gapScale);
    return out;
  };
  if (t.spreadFrames) {
    // Spread-frame slots are normalized to the full spread width — gap
    // presets scale by the PAGE aspect and are meaningless here (same rule
    // as core's fillSpread), so only mirror/flip apply.
    const sf = (slots: LayoutSlot[]): LayoutSlot[] => {
      let out = mirrorX ? mirrorSlots(slots) : slots;
      if (mirrorY) out = flipSlotsY(out);
      return out;
    };
    return { ...t, slots: xform(t.slots), spreadFrames: sf(t.spreadFrames) };
  }
  if (t.pages) {
    // ES2022 lib has no Array#toReversed; build the reversed copy manually
    // (oxlint flags .reverse() even on copies).
    const pages = mirrorX ? t.pages.map((_, i) => t.pages![t.pages!.length - 1 - i]) : t.pages;
    return { ...t, slots: xform(t.slots), pages: pages.map(xform) };
  }
  return { ...t, slots: xform(t.slots) };
}

/** @deprecated Use transformTemplate instead. */
export const mirroredTemplate = transformTemplate;

// ============================================================================
// Layout matching — pick the best template for a given photo count
// ============================================================================

export function getTemplatesForCount(count: number): LayoutTemplate[] {
  // Spread templates are excluded here: auto-fill (getBestTemplate /
  // getNextTemplate) is a per-page operation, spread templates need both
  // facing pages and are applied via the Layout Picker / MCP fill_spread.
  return LAYOUT_TEMPLATES.filter(
    (t) => !t.pages && !t.spreadFrames && (t.photoCount ?? t.slots.length) === count,
  );
}

export function getBestTemplate(count: number, preferredCategory?: string): LayoutTemplate | null {
  const matches = getTemplatesForCount(count);
  if (matches.length === 0) {
    // Fall back to a simple grid
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    return {
      id: `auto-grid-${cols}x${rows}`,
      name: `${cols}×${rows} Grid`,
      category: 'grid',
      description: `Auto-generated ${cols}×${rows} grid`,
      slots: grid(cols, rows).slice(0, count),
    };
  }
  if (preferredCategory) {
    const preferred = matches.find((t) => t.category === preferredCategory);
    if (preferred) return preferred;
  }
  // Prefer hero/collage over plain grid for visual variety
  const priority = ['hero', 'collage', 'asymmetric', 'strip', 'grid'];
  for (const cat of priority) {
    const match = matches.find((t) => t.category === cat);
    if (match) return match;
  }
  return matches[0];
}

// Cycle through templates for variety when auto-filling multiple pages
let templateCycleIndex = 0;
export function getNextTemplate(count: number): LayoutTemplate | null {
  const matches = getTemplatesForCount(count);
  if (matches.length === 0) return getBestTemplate(count);
  const template = matches[templateCycleIndex % matches.length];
  templateCycleIndex++;
  return template;
}

export function resetTemplateCycle(): void {
  templateCycleIndex = 0;
}

// ============================================================================
// Custom (user-saved) layout templates — persisted in localStorage
// ============================================================================

const CUSTOM_LAYOUTS_KEY = 'photobook:customLayouts';

export function getCustomLayouts(): LayoutTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_LAYOUTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as LayoutTemplate[];
  } catch {
    return [];
  }
}

export function saveCustomLayout(template: LayoutTemplate): void {
  try {
    const existing = getCustomLayouts();
    // Replace if same id, otherwise append
    const filtered = existing.filter((t) => t.id !== template.id);
    filtered.push(template);
    localStorage.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(filtered));
  } catch {
    /* ignore */
  }
}

export function deleteCustomLayout(id: string): void {
  try {
    const existing = getCustomLayouts();
    const filtered = existing.filter((t) => t.id !== id);
    localStorage.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(filtered));
  } catch {
    /* ignore */
  }
}

export function getAllLayouts(): LayoutTemplate[] {
  return [...LAYOUT_TEMPLATES, ...getCustomLayouts()];
}
