// ============================================================================
// Layout Templates — varied page arrangements for auto-fill and manual apply
// ============================================================================

export interface LayoutSlot {
  x: number; // 0-1 fraction of page width
  y: number; // 0-1 fraction of page height
  width: number; // 0-1 fraction of page width
  height: number; // 0-1 fraction of page height
}

export interface LayoutTemplate {
  id: string;
  name: string;
  category: 'grid' | 'hero' | 'asymmetric' | 'strip' | 'collage';
  slots: LayoutSlot[];
  description: string;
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

export const LAYOUT_TEMPLATES: LayoutTemplate[] = [
  // ── Single photo ──
  {
    id: 'full-bleed',
    name: 'Full Page',
    category: 'hero',
    description: 'One photo filling the entire page',
    slots: [{ x: 0, y: 0, width: 1, height: 1 }],
  },
  {
    id: 'single-margined',
    name: 'Single + Margin',
    category: 'hero',
    description: 'One centered photo with white margin',
    slots: [{ x: M * 2, y: M * 2, width: 1 - 4 * M, height: 1 - 4 * M }],
  },

  // ── Two photos ──
  {
    id: 'duo-horizontal',
    name: 'Side by Side',
    category: 'grid',
    description: 'Two photos side by side',
    slots: [
      { x: M, y: M, width: (1 - 2 * M - G) / 2, height: 1 - 2 * M },
      { x: M + (1 - 2 * M - G) / 2 + G, y: M, width: (1 - 2 * M - G) / 2, height: 1 - 2 * M },
    ],
  },
  {
    id: 'duo-vertical',
    name: 'Stacked',
    category: 'grid',
    description: 'Two photos stacked vertically',
    slots: [
      { x: M, y: M, width: 1 - 2 * M, height: (1 - 2 * M - G) / 2 },
      { x: M, y: M + (1 - 2 * M - G) / 2 + G, width: 1 - 2 * M, height: (1 - 2 * M - G) / 2 },
    ],
  },
  {
    id: 'duo-hero-top',
    name: 'Hero Top + Wide',
    category: 'hero',
    description: 'Large photo on top, wide photo below',
    slots: [
      { x: M, y: M, width: 1 - 2 * M, height: 0.58 },
      { x: M, y: M + 0.58 + G, width: 1 - 2 * M, height: 1 - 2 * M - 0.58 - G },
    ],
  },

  // ── Three photos ──
  {
    id: 'trio-hero-left',
    name: 'Hero Left + 2 Stacked',
    category: 'hero',
    description: 'Large photo left, two stacked right',
    slots: [
      { x: M, y: M, width: 0.58, height: 1 - 2 * M },
      { x: M + 0.58 + G, y: M, width: 1 - 2 * M - 0.58 - G, height: (1 - 2 * M - G) / 2 },
      {
        x: M + 0.58 + G,
        y: M + (1 - 2 * M - G) / 2 + G,
        width: 1 - 2 * M - 0.58 - G,
        height: (1 - 2 * M - G) / 2,
      },
    ],
  },
  {
    id: 'trio-hero-top',
    name: 'Hero Top + 2 Below',
    category: 'hero',
    description: 'Large photo on top, two side by side below',
    slots: [
      { x: M, y: M, width: 1 - 2 * M, height: 0.55 },
      { x: M, y: M + 0.55 + G, width: (1 - 2 * M - G) / 2, height: 1 - 2 * M - 0.55 - G },
      {
        x: M + (1 - 2 * M - G) / 2 + G,
        y: M + 0.55 + G,
        width: (1 - 2 * M - G) / 2,
        height: 1 - 2 * M - 0.55 - G,
      },
    ],
  },
  {
    id: 'trio-row',
    name: 'Three Across',
    category: 'strip',
    description: 'Three photos in a horizontal row',
    slots: grid(3, 1),
  },

  // ── Four photos ──
  {
    id: 'quad-grid',
    name: '2×2 Grid',
    category: 'grid',
    description: 'Four photos in a square grid',
    slots: grid(2, 2),
  },
  {
    id: 'quad-hero-left',
    name: 'Hero + 3 Grid',
    category: 'hero',
    description: 'Large photo left, 3 smaller on right',
    slots: [
      { x: M, y: M, width: 0.55, height: 1 - 2 * M },
      { x: M + 0.55 + G, y: M, width: 1 - 2 * M - 0.55 - G, height: (1 - 2 * M - 2 * G) / 3 },
      {
        x: M + 0.55 + G,
        y: M + (1 - 2 * M - 2 * G) / 3 + G,
        width: 1 - 2 * M - 0.55 - G,
        height: (1 - 2 * M - 2 * G) / 3,
      },
      {
        x: M + 0.55 + G,
        y: M + 2 * ((1 - 2 * M - 2 * G) / 3 + G),
        width: 1 - 2 * M - 0.55 - G,
        height: (1 - 2 * M - 2 * G) / 3,
      },
    ],
  },
  {
    id: 'quad-hero-top',
    name: 'Hero Top + 3 Row',
    category: 'hero',
    description: 'Large photo top, 3 in a row below',
    slots: [
      { x: M, y: M, width: 1 - 2 * M, height: 0.6 },
      { x: M, y: M + 0.6 + G, width: (1 - 2 * M - 2 * G) / 3, height: 1 - 2 * M - 0.6 - G },
      {
        x: M + (1 - 2 * M - 2 * G) / 3 + G,
        y: M + 0.6 + G,
        width: (1 - 2 * M - 2 * G) / 3,
        height: 1 - 2 * M - 0.6 - G,
      },
      {
        x: M + 2 * ((1 - 2 * M - 2 * G) / 3 + G),
        y: M + 0.6 + G,
        width: (1 - 2 * M - 2 * G) / 3,
        height: 1 - 2 * M - 0.6 - G,
      },
    ],
  },

  // ── Five photos ──
  {
    id: 'penta-hero-center',
    name: 'Center Hero + 4 Corners',
    category: 'collage',
    description: 'Large center photo surrounded by 4 smaller',
    slots: [
      { x: M, y: M, width: 0.28, height: 0.28 },
      { x: 1 - M - 0.28, y: M, width: 0.28, height: 0.28 },
      { x: 0.5 - 0.22, y: 0.5 - 0.22, width: 0.44, height: 0.44 },
      { x: M, y: 1 - M - 0.28, width: 0.28, height: 0.28 },
      { x: 1 - M - 0.28, y: 1 - M - 0.28, width: 0.28, height: 0.28 },
    ],
  },
  {
    id: 'penta-hero-top',
    name: 'Hero + 4 Grid',
    category: 'hero',
    description: 'Large photo top, 2×2 grid below',
    slots: [
      { x: M, y: M, width: 1 - 2 * M, height: 0.48 },
      ...grid(2, 2).map((s) => ({ ...s, y: s.y * 0.48 + 0.48 + G, height: s.height * 0.48 })),
    ],
  },

  // ── Six photos ──
  {
    id: 'hexa-grid',
    name: '3×2 Grid',
    category: 'grid',
    description: 'Six photos in a 3×2 grid',
    slots: grid(3, 2),
  },
  {
    id: 'hexa-hero-left',
    name: 'Hero Left + 5',
    category: 'hero',
    description: 'Large photo left, 5 smaller on right',
    slots: [
      { x: M, y: M, width: 0.5, height: 1 - 2 * M },
      {
        x: M + 0.5 + G,
        y: M,
        width: (1 - 2 * M - 0.5 - G - G) / 2,
        height: (1 - 2 * M - 2 * G) / 3,
      },
      {
        x: M + 0.5 + G + (1 - 2 * M - 0.5 - G - G) / 2 + G,
        y: M,
        width: (1 - 2 * M - 0.5 - G - G) / 2,
        height: (1 - 2 * M - 2 * G) / 3,
      },
      {
        x: M + 0.5 + G,
        y: M + (1 - 2 * M - 2 * G) / 3 + G,
        width: (1 - 2 * M - 0.5 - G - G) / 2,
        height: (1 - 2 * M - 2 * G) / 3,
      },
      {
        x: M + 0.5 + G + (1 - 2 * M - 0.5 - G - G) / 2 + G,
        y: M + (1 - 2 * M - 2 * G) / 3 + G,
        width: (1 - 2 * M - 0.5 - G - G) / 2,
        height: (1 - 2 * M - 2 * G) / 3,
      },
      {
        x: M + 0.5 + G,
        y: M + 2 * ((1 - 2 * M - 2 * G) / 3 + G),
        width: 1 - 2 * M - 0.5 - G,
        height: (1 - 2 * M - 2 * G) / 3,
      },
    ],
  },

  // ── Nine photos ──
  {
    id: 'nona-grid',
    name: '3×3 Grid',
    category: 'grid',
    description: 'Nine photos in a 3×3 grid',
    slots: grid(3, 3),
  },

  // ── Strip layouts (film strip style) ──
  {
    id: 'strip-4-horizontal',
    name: 'Film Strip (4)',
    category: 'strip',
    description: 'Four photos in a horizontal film strip',
    slots: (() => {
      const slots: LayoutSlot[] = [];
      const w = (1 - 2 * M - 3 * G) / 4;
      for (let i = 0; i < 4; i++) {
        slots.push({ x: M + i * (w + G), y: 0.35, width: w, height: 0.3 });
      }
      return slots;
    })(),
  },
];

// ============================================================================
// Layout matching — pick the best template for a given photo count
// ============================================================================

export function getTemplatesForCount(count: number): LayoutTemplate[] {
  return LAYOUT_TEMPLATES.filter((t) => t.slots.length === count);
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
