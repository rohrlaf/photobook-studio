import { useState, useRef, useEffect, useCallback } from 'react';
import {
  X,
  LayoutGrid,
  Trash2,
  CaretsFromAxisDashedVertical,
  CaretsFromAxisDashedHorizontal,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from 'lucide-react';
import {
  getAllLayouts,
  deleteCustomLayout,
  transformTemplate,
  type LayoutTemplate,
  type LayoutSlot,
  type GapSize,
} from '../editor/layouts';
import { TooltipButton } from './TooltipButton';

interface LayoutPickerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Receives the transformed template and the target page index (0 = left,
   *  1 = right). Spread templates ignore the index and fill both pages. */
  onSelect: (template: LayoutTemplate, pageIndex: number) => void;
  /** Pages in the current spread — the Right target needs at least 2. */
  pageCount?: number;
  /** Page index the editor currently has selected — the default target. */
  initialPage?: number;
}

// Filters are two orthogonal dimensions: scope (page vs spread geometry) and
// theme (layout style). Spreads are pairings of facing pages, not a theme —
// they get their own scope filter instead of sitting alongside Hero/Grid.
const SCOPES = [
  { id: 'all', label: 'All' },
  { id: 'pages', label: 'Pages' },
  { id: 'spreads', label: 'Facing pages' },
] as const;

const THEMES = [
  { id: 'all', label: 'All' },
  { id: 'hero', label: 'Hero' },
  { id: 'grid', label: 'Grid' },
  { id: 'strip', label: 'Strip' },
  { id: 'collage', label: 'Collage' },
  { id: 'custom', label: 'Custom' },
] as const;

// Gap and mirror/flip are customizations applied to the chosen template,
// not filters — they live in their own row below the filter rows.
const GAP_PRESETS: { id: GapSize; label: string; title: string }[] = [
  { id: 'small', label: 'S', title: 'Tighter gaps between photos' },
  { id: 'medium', label: 'M', title: 'Default spacing' },
  { id: 'large', label: 'L', title: 'Larger gaps, more breathing room' },
];

// Every page preview uses the same fixed height — whether it stands alone
// (page template) or sits beside its facing page (spread template). This
// keeps all cards the same height so names/categories align in the grid.
// 128px is the max where two pages + gap still fit the card content width
// (~192px): 2 × 128 × 210/297 + 4 ≈ 185px.
const PREVIEW_HEIGHT = 128;

/** Render a single page preview with slots at the shared fixed height. */
function PagePreview({ slots, slotCount }: { slots: LayoutSlot[]; slotCount: number }) {
  return (
    <div
      className="relative bg-white rounded-sm overflow-hidden shrink-0"
      style={{ height: PREVIEW_HEIGHT, aspectRatio: '210/297' }}
    >
      {slots.map((slot, i) => (
        <div
          key={i}
          className="absolute bg-gray-300 group-hover:bg-accent/30 transition-colors"
          style={{
            left: `${slot.x * 100}%`,
            top: `${slot.y * 100}%`,
            width: `${slot.width * 100}%`,
            height: `${slot.height * 100}%`,
            border: '1px solid white',
            boxSizing: 'border-box',
          }}
        />
      ))}
      <div className="absolute bottom-1 right-1 bg-black/60 text-white text-[9px] px-1.5 py-0.5 rounded font-medium">
        {slotCount}
      </div>
    </div>
  );
}

/** Preview for spread-frame templates (the Spread.frames model): ONE wide
 *  frame across both pages. Slot geometry is normalized to the FULL spread
 *  width and the page height, so percentages map directly onto a two-page-
 *  wide box. Matted templates show white margins around the frame; bleed
 *  templates fill the whole box. The center line marks the gutter fold the
 *  frame continues across. */
function SpreadFramePreview({ slots }: { slots: LayoutSlot[] }) {
  return (
    <div
      className="relative bg-white rounded-sm overflow-hidden shrink-0"
      style={{ height: PREVIEW_HEIGHT, aspectRatio: '420/297' }}
    >
      {slots.map((slot, i) => (
        <div
          key={i}
          className="absolute bg-gray-300 group-hover:bg-accent/30 transition-colors"
          style={{
            left: `${slot.x * 100}%`,
            top: `${slot.y * 100}%`,
            width: `${slot.width * 100}%`,
            height: `${slot.height * 100}%`,
            border: '1px solid white',
            boxSizing: 'border-box',
          }}
        />
      ))}
      <div className="absolute top-0 bottom-0 left-1/2 w-px bg-gray-400/50 pointer-events-none" />
      <div className="absolute bottom-1 right-1 bg-black/60 text-white text-[9px] px-1.5 py-0.5 rounded font-medium">
        {slots.length}
      </div>
    </div>
  );
}

export function LayoutPicker({
  isOpen,
  onClose,
  onSelect,
  pageCount = 2,
  initialPage = 0,
}: LayoutPickerProps) {
  const [scope, setScope] = useState<(typeof SCOPES)[number]['id']>('all');
  const [theme, setTheme] = useState<string>('all');
  const [countFilter, setCountFilter] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [flip, setFlip] = useState(false);
  const [gapSize, setGapSize] = useState<GapSize>('medium');
  const [targetPage, setTargetPage] = useState(0);

  // Persist scroll position across modal close/reopen — the modal closes on
  // selection, and without this the user loses their place in the list.
  const scrollRef = useRef<HTMLDivElement>(null);
  const savedScrollRef = useRef(0);

  const handleScroll = useCallback(() => {
    if (scrollRef.current) savedScrollRef.current = scrollRef.current.scrollTop;
  }, []);

  // Restore scroll position when the modal opens
  useEffect(() => {
    if (isOpen && scrollRef.current) {
      scrollRef.current.scrollTop = savedScrollRef.current;
    }
  }, [isOpen]);

  // Default the target page to the editor's current selection each time the
  // picker opens, so applying to the right page follows where the user works.
  useEffect(() => {
    if (isOpen) setTargetPage(Math.max(0, Math.min(initialPage, pageCount - 1)));
  }, [isOpen, initialPage, pageCount]);

  const resetFilters = useCallback(() => {
    setScope('all');
    setTheme('all');
    setCountFilter(null);
    setMirror(false);
    setFlip(false);
    setGapSize('medium');
  }, []);

  if (!isOpen) return null;

  const allLayouts = getAllLayouts();
  const filtered = allLayouts.filter((t) => {
    const isCustom = t.id.startsWith('custom-');
    // Spread scope covers both per-page spread templates (`pages`) and
    // spread-frame templates (`spreadFrames` — one frame across the gutter).
    const isSpread = !!t.pages || !!t.spreadFrames;
    if (scope === 'pages' && isSpread) return false;
    if (scope === 'spreads' && !isSpread) return false;
    // Theme doesn't apply to spreads — they are pairings, not themed pages.
    if (scope !== 'spreads') {
      if (theme === 'custom' && !isCustom) return false;
      if (theme !== 'all' && theme !== 'custom' && t.category !== theme) return false;
    }
    const count = t.photoCount ?? t.slots.length;
    if (countFilter !== null && count !== countFilter) return false;
    return true;
  });

  // Group by photo count for the count filter
  const counts = [...new Set(allLayouts.map((t) => t.photoCount ?? t.slots.length))].sort(
    (a, b) => a - b,
  );

  const hasActiveFilters =
    scope !== 'all' ||
    theme !== 'all' ||
    countFilter !== null ||
    mirror ||
    flip ||
    gapSize !== 'medium';

  // The Custom theme chip is disabled when no custom layouts exist.
  const hasCustom = allLayouts.some((t) => t.id.startsWith('custom-'));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        // Fixed height, not max-height: a content-sized modal re-centers and
        // jumps when filters yield few results, moving the filter rows under
        // the cursor. The template grid scrolls internally instead.
        className="w-[720px] h-[80vh] bg-bg-secondary border border-border rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <LayoutGrid size={20} className="text-accent" />
            <h2 className="text-lg font-semibold text-text-primary">Layout Templates</h2>
          </div>
          <div className="flex items-center gap-1">
            {hasActiveFilters && (
              <TooltipButton
                onPress={resetFilters}
                className="p-1.5 text-text-muted hover:text-text-primary rounded-md hover:bg-bg-tertiary transition-colors cursor-pointer flex items-center gap-1 text-xs"
                title="Reset all filters and transforms"
              >
                <RotateCcw size={14} />
                Reset
              </TooltipButton>
            )}
            <TooltipButton
              onPress={onClose}
              className="p-1.5 text-text-muted hover:text-text-primary rounded-md hover:bg-bg-tertiary transition-colors cursor-pointer"
            >
              <X size={20} />
            </TooltipButton>
          </div>
        </div>

        {/* Filters — scope, theme, photo count */}
        <div className="px-5 py-2.5 border-b border-border space-y-2">
          {/* Row 1: scope + photo count */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-text-muted shrink-0">Scope:</span>
            {SCOPES.map((s) => (
              <TooltipButton
                key={s.id}
                onPress={() => setScope(s.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  scope === s.id
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                {s.label}
              </TooltipButton>
            ))}
            <span className="text-xs text-text-muted shrink-0 ml-4">Photos:</span>
            <TooltipButton
              onPress={() => setCountFilter(null)}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                countFilter === null
                  ? 'bg-accent text-white'
                  : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
            >
              Any
            </TooltipButton>
            {counts.map((count) => (
              <TooltipButton
                key={count}
                onPress={() => setCountFilter(count)}
                className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                  countFilter === count
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                {count}
              </TooltipButton>
            ))}
          </div>

          {/* Row 2: theme — disabled for spreads (pairings, not themed pages) */}
          <div
            className={`flex items-center gap-1.5 ${scope === 'spreads' ? 'opacity-40 pointer-events-none' : ''}`}
            title={
              scope === 'spreads'
                ? 'Facing-page layouts pair two pages — theme filters apply to single-page layouts'
                : undefined
            }
          >
            <span className="text-xs text-text-muted shrink-0">Theme:</span>
            {THEMES.map((t) => {
              const chipDisabled = t.id === 'custom' && !hasCustom;
              return (
                <TooltipButton
                  key={t.id}
                  onPress={() => setTheme(t.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    chipDisabled
                      ? 'opacity-40 pointer-events-none bg-bg-tertiary text-text-secondary'
                      : `cursor-pointer ${
                          theme === t.id
                            ? 'bg-accent text-white'
                            : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                        }`
                  }`}
                  title={
                    chipDisabled
                      ? 'No custom layouts saved yet — save one from the editor'
                      : undefined
                  }
                >
                  {t.label}
                </TooltipButton>
              );
            })}
          </div>
        </div>

        {/* Customization — applied to the chosen template, not filters.
            Groups are self-labeled (Gap / Orientation / Page), no row label. */}
        <div className="px-5 py-2 border-b border-border flex items-center gap-1.5">
          <span className="text-xs text-text-muted shrink-0">Gap:</span>
          {GAP_PRESETS.map((g) => (
            <TooltipButton
              key={g.id}
              onPress={() => setGapSize(g.id)}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                gapSize === g.id
                  ? 'bg-accent text-white'
                  : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
              title={g.title}
            >
              {g.label}
            </TooltipButton>
          ))}

          {/* Orientation: icon-only toggles — the carets icons show the axis
              of reflection (vertical axis = mirror, horizontal = flip) */}
          <span className="text-xs text-text-muted shrink-0 ml-4">Orientation:</span>
          <TooltipButton
            onPress={() => setMirror((m) => !m)}
            className={`p-1.5 rounded text-xs cursor-pointer transition-colors flex items-center ${
              mirror
                ? 'bg-accent text-white'
                : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
            }`}
            title="Mirror horizontally — previews update live (two-page templates swap page sides)"
          >
            <CaretsFromAxisDashedVertical size={14} />
          </TooltipButton>
          <TooltipButton
            onPress={() => setFlip((f) => !f)}
            className={`p-1.5 rounded text-xs cursor-pointer transition-colors flex items-center ${
              flip
                ? 'bg-accent text-white'
                : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
            }`}
            title="Flip vertically — previews update live (composes with Mirror for 180°)"
          >
            <CaretsFromAxisDashedHorizontal size={14} />
          </TooltipButton>

          {/* Target page for page templates, right-aligned — spreads always
              fill both pages, so the group greys out under Scope = Spreads */}
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-xs text-text-muted shrink-0">Page:</span>
            <div
              className={`flex items-center gap-1.5 ${scope === 'spreads' ? 'opacity-40 pointer-events-none' : ''}`}
              title={
                scope === 'spreads'
                  ? 'Facing-page templates always fill both pages'
                  : 'Page templates fill only the chosen page'
              }
            >
              {['Left', 'Right'].map((label, i) =>
                i < pageCount ? (
                  <TooltipButton
                    key={label}
                    onPress={() => setTargetPage(i)}
                    className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors flex items-center gap-1 ${
                      targetPage === i
                        ? 'bg-accent text-white'
                        : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                    }`}
                    title={`${label} page`}
                  >
                    {i === 0 ? <PanelLeft size={13} /> : <PanelRight size={13} />}
                    {label}
                  </TooltipButton>
                ) : null,
              )}
            </div>
          </div>
        </div>

        {/* Template grid */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="flex-1 overflow-auto p-5"
          key={refreshKey}
        >
          <div className="grid grid-cols-3 gap-4">
            {filtered.map((template) => {
              const isCustom = template.id.startsWith('custom-');
              const isSpread = !!template.pages || !!template.spreadFrames;
              // Live-preview the transformed template (mirror/flip/gapSize applied)
              const preview = transformTemplate(template, mirror, flip, gapSize);
              return (
                <div
                  key={template.id}
                  className="group relative flex flex-col items-center gap-2 p-3 bg-bg-tertiary border border-border rounded-lg hover:border-accent transition-colors"
                >
                  <TooltipButton
                    onPress={() => {
                      onSelect(preview, targetPage);
                      onClose();
                    }}
                    className="flex flex-col items-center gap-2 w-full cursor-pointer text-left"
                    title={template.description}
                  >
                    {/* Template preview — every page at the same fixed height,
                        so single pages and spread sides are identical in size
                        and all card texts align */}
                    {preview.spreadFrames ? (
                      <div className="flex justify-center w-full">
                        <SpreadFramePreview slots={preview.spreadFrames} />
                      </div>
                    ) : isSpread && preview.pages ? (
                      <div className="flex gap-1 justify-center w-full">
                        <PagePreview
                          slots={preview.pages[0] ?? []}
                          slotCount={preview.pages[0]?.length ?? 0}
                        />
                        <PagePreview
                          slots={preview.pages[1] ?? []}
                          slotCount={preview.pages[1]?.length ?? 0}
                        />
                      </div>
                    ) : (
                      <div className="flex justify-center w-full">
                        <PagePreview slots={preview.slots} slotCount={preview.slots.length} />
                      </div>
                    )}

                    {/* Template name */}
                    <div className="w-full">
                      <div className="text-xs font-medium text-text-primary truncate">
                        {template.name}
                      </div>
                      <div className="text-micro text-text-muted capitalize">
                        {isCustom ? 'Custom' : template.category}
                      </div>
                    </div>
                  </TooltipButton>

                  {/* Delete button for custom layouts */}
                  {isCustom && (
                    <TooltipButton
                      onPress={() => {
                        // RAC press events stop propagation to parents by default.
                        deleteCustomLayout(template.id);
                        // Deleting the last custom layout while the Custom filter
                        // is active would leave a dead empty state — fall back to All.
                        if (
                          theme === 'custom' &&
                          !getAllLayouts().some((t) => t.id.startsWith('custom-'))
                        ) {
                          setTheme('all');
                        }
                        setRefreshKey((k) => k + 1);
                      }}
                      className="absolute top-1 right-1 p-1 bg-black/60 text-white/60 hover:text-error rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity cursor-pointer data-[focus-visible]:ring-2 data-[focus-visible]:ring-inset data-[focus-visible]:ring-accent"
                      title="Delete custom layout"
                    >
                      <Trash2 size={12} />
                    </TooltipButton>
                  )}
                </div>
              );
            })}
          </div>

          {filtered.length === 0 && (
            <div className="text-center py-12 text-text-muted text-sm">
              No templates match the current filters.
            </div>
          )}
        </div>

        {/* Footer hint */}
        <div className="px-5 py-2.5 border-t border-border text-xs text-text-muted text-center">
          Click a template to apply it · {filtered.length} templates
        </div>
      </div>
    </div>
  );
}
