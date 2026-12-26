import { useState, useMemo, useRef, useCallback, useEffect, memo, type CSSProperties } from 'react';
import {
  Input,
  SearchField,
  Slider,
  SliderFill,
  SliderThumb,
  SliderTrack,
} from 'react-aria-components';
import {
  ImageIcon,
  CheckCircle2,
  Circle,
  FolderOpen,
  Search,
  Copy,
  Check,
  X,
  FileText,
  Info,
  LayoutGrid,
  LayoutPanelTop,
  LayoutDashboard,
  LocateFixed,
} from 'lucide-react';
import type { EditorPhoto } from './useEditorState';
import { placementsBadge, placementsLabel } from '../lib/placements';
import { dragPayload } from './dragPayload';
import { PhotoTooltip, type TooltipData } from '../components/PhotoTooltip';
import { TooltipButton } from '../components/TooltipButton';
import { TooltipSelect } from '../components/TooltipSelect';

/** Keyboard focus context of the photo grid, reported to the status bar. */
export interface PhotoKeyHint {
  mode: 'card' | 'inside';
  filename: string;
}

interface PhotoPanelProps {
  photos: EditorPhoto[];
  onPhotoDragStart: (photoId: string) => void;
  onJumpToPage?: (pageNumber: number, photoId?: string) => void;
  currentPageNumbers?: number[];
  /** Effective print DPI per photo id (for the tooltip's Print row) */
  printDpiByPhotoId?: ReadonlyMap<string, number>;
  /** Photo of the currently selected frame — drives the "Current photo"
   *  jump pill when its card is scrolled out of view (Robert). */
  selectedPhotoId?: string | null;
  /** Reports the grid's keyboard focus context for status-bar hints. */
  onKeyHintChange?: (hint: PhotoKeyHint | null) => void;
}

/** Clipboard fallback for environments without navigator.clipboard (WKWebView). */
function fallbackCopy(text: string, done: () => void): void {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    done();
  } catch {
    /* ignore */
  }
}

// ============================================================================
// View modes: squared grid (crop to 4:3), justified rows (Google Photos /
// Flickr style — equal-height rows filled edge-to-edge), masonry columns
// (Pinterest style — natural aspect heights in balanced columns). The mode
// is cycled via the header toggle and remembered in localStorage.
// ============================================================================

type ViewMode = 'squared' | 'justified' | 'masonry';
const VIEW_MODES: ViewMode[] = ['squared', 'justified', 'masonry'];
const VIEW_LABEL: Record<ViewMode, string> = {
  squared: 'Squared grid',
  justified: 'Justified rows (aspect ratio)',
  masonry: 'Masonry columns (aspect ratio)',
};
const VIEW_ICON: Record<ViewMode, typeof LayoutGrid> = {
  squared: LayoutGrid,
  justified: LayoutPanelTop,
  masonry: LayoutDashboard,
};
const VIEW_STORAGE_KEY = 'photobook-photo-panel-view';

const GAP = 6;
/** Default photo height for justified rows (px) — adjustable via slider. */
const DEFAULT_ROW_H = 100;
const ROW_H_STORAGE_KEY = 'photobook-justified-row-height';

function photoAspect(p: EditorPhoto): number {
  return p.width > 0 && p.height > 0 ? p.width / p.height : 1;
}

export const PhotoPanel = memo(
  function PhotoPanel({
    photos,
    onPhotoDragStart,
    onJumpToPage,
    currentPageNumbers = [],
    printDpiByPhotoId,
    selectedPhotoId = null,
    onKeyHintChange,
  }: PhotoPanelProps) {
    const [filter, setFilter] = useState<'all' | 'unused' | 'used'>('all');
    const [collectionFilter, setCollectionFilter] = useState<string>('');
    const [search, setSearch] = useState('');
    const [tooltip, setTooltip] = useState<TooltipData | null>(null);
    // Per-photo index of the last badge-click jump (for cycling placements)
    const badgeCycleRef = useRef<Map<string, number>>(new Map());
    const [copiedId, setCopiedId] = useState<string | null>(null);

    // View mode — cycled via the header toggle, remembered across restarts.
    const [viewMode, setViewMode] = useState<ViewMode>(() => {
      const saved =
        typeof localStorage !== 'undefined' ? localStorage.getItem(VIEW_STORAGE_KEY) : null;
      return saved === 'justified' || saved === 'masonry' ? saved : 'squared';
    });
    const cycleViewMode = useCallback(() => {
      setViewMode((cur) => {
        const next = VIEW_MODES[(VIEW_MODES.indexOf(cur) + 1) % VIEW_MODES.length];
        try {
          localStorage.setItem(VIEW_STORAGE_KEY, next);
        } catch {
          /* ignore */
        }
        return next;
      });
      setTooltip(null);
    }, []);

    // Justified row height — adjustable via the slider shown in justified mode.
    const [rowHeight, setRowHeight] = useState<number>(() => {
      const saved =
        typeof localStorage !== 'undefined' ? Number(localStorage.getItem(ROW_H_STORAGE_KEY)) : NaN;
      return Number.isFinite(saved) && saved >= 60 && saved <= 200 ? saved : DEFAULT_ROW_H;
    });

    // Content width of the scroll area (for the aspect-ratio layouts).
    const scrollRef = useRef<HTMLDivElement>(null);
    const [contentW, setContentW] = useState(0);
    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      const measure = () => setContentW(el.clientWidth - 16); // p-2 on both sides
      measure();
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // "Current photo" jump pill — mirrors the Pages panel's "Current spread"
    // pill: shown only when the selected frame's photo card is fully out of
    // view, click scrolls it back (Robert's missing-feature feedback).
    const [currentPhotoOutOfView, setCurrentPhotoOutOfView] = useState(false);
    const checkCurrentPhotoVisibility = useCallback(() => {
      const container = scrollRef.current;
      if (!container || !selectedPhotoId) {
        setCurrentPhotoOutOfView(false);
        return;
      }
      const el = container.querySelector(`[data-photo-id="${selectedPhotoId}"]`);
      if (!el) {
        // Filtered out of the list — nothing to scroll to.
        setCurrentPhotoOutOfView(false);
        return;
      }
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const margin = 4;
      setCurrentPhotoOutOfView(
        eRect.bottom < cRect.top + margin || eRect.top > cRect.bottom - margin,
      );
    }, [selectedPhotoId]);
    useEffect(() => {
      checkCurrentPhotoVisibility();
    }, [checkCurrentPhotoVisibility]);
    const scrollToCurrentPhoto = useCallback(() => {
      const container = scrollRef.current;
      if (!container || !selectedPhotoId) return;
      const el = container.querySelector(`[data-photo-id="${selectedPhotoId}"]`);
      if (!el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const margin = 8;
      if (eRect.top < cRect.top + margin) {
        container.scrollTop -= cRect.top + margin - eRect.top;
      } else if (eRect.bottom > cRect.bottom - margin) {
        container.scrollTop += eRect.bottom - (cRect.bottom - margin);
      }
    }, [selectedPhotoId]);

    const copyFilename = useCallback((filename: string, photoId?: string) => {
      const done = () => {
        if (photoId) {
          setCopiedId(photoId);
          setTimeout(() => setCopiedId((cur) => (cur === photoId ? null : cur)), 1500);
        }
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(filename)
          .then(done)
          .catch(() => fallbackCopy(filename, done));
      } else {
        fallbackCopy(filename, done);
      }
    }, []);

    // Click the info bar (hover-revealed overlay at the photo bottom) to pin
    // the tooltip for that photo; click again to close. Hovering never opens
    // anything, so browsing the sidebar is never blocked by a tooltip
    // overlaying the next photos. The tooltip opens next to the bar
    // (bottom-aligned with it).
    const toggleTooltip = useCallback(
      (photo: EditorPhoto, triggerEl: HTMLElement) => {
        const r = triggerEl.getBoundingClientRect();
        const data: TooltipData = {
          photo,
          anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          printDpi: printDpiByPhotoId?.get(photo.id) ?? null,
        };
        setTooltip((cur) => (cur?.photo.id === photo.id ? null : data));
      },
      [printDpiByPhotoId],
    );

    const collections = useMemo(() => {
      const map = new Map<string, { name: string; count: number; used: number }>();
      for (const p of photos) {
        const existing = map.get(p.collectionId) ?? { name: p.collectionName, count: 0, used: 0 };
        existing.count++;
        if (p.placements.length > 0) existing.used++;
        map.set(p.collectionId, existing);
      }
      return Array.from(map.entries()).map(([id, data]) => ({ id, ...data }));
    }, [photos]);

    const filteredPhotos = useMemo(() => {
      return photos.filter((p) => {
        if (filter === 'used' && p.placements.length === 0) return false;
        if (filter === 'unused' && p.placements.length > 0) return false;
        if (collectionFilter && p.collectionId !== collectionFilter) return false;
        if (search && !p.filename.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });
    }, [photos, filter, collectionFilter, search]);

    // Status counts are scoped to the selected collection so the numbers
    // always match what the grid shows (e.g. gloves selected → All (12)).
    const scopedPhotos = useMemo(
      () => (collectionFilter ? photos.filter((p) => p.collectionId === collectionFilter) : photos),
      [photos, collectionFilter],
    );
    const unusedCount = scopedPhotos.filter((p) => p.placements.length === 0).length;
    const usedCount = scopedPhotos.filter((p) => p.placements.length > 0).length;
    const hasActiveFilters = !!collectionFilter || !!search || filter !== 'all';
    const clearAllFilters = () => {
      setFilter('all');
      setCollectionFilter('');
      setSearch('');
    };

    // ── Aspect-ratio layouts ──────────────────────────────────────────────
    // Justified rows: accumulate photos until the row fills the content width
    // at the target height, then scale the row height so it fits exactly.
    // The last row never upscales beyond the target height.
    const justifiedRows = useMemo(() => {
      if (viewMode !== 'justified' || contentW <= 0) return [];
      const rows: { photos: EditorPhoto[]; h: number }[] = [];
      let row: EditorPhoto[] = [];
      let aspectSum = 0;
      for (const p of filteredPhotos) {
        row.push(p);
        aspectSum += photoAspect(p);
        if (aspectSum * rowHeight + (row.length - 1) * GAP >= contentW) {
          rows.push({ photos: row, h: (contentW - (row.length - 1) * GAP) / aspectSum });
          row = [];
          aspectSum = 0;
        }
      }
      if (row.length) {
        rows.push({
          photos: row,
          h: Math.min(rowHeight, (contentW - (row.length - 1) * GAP) / aspectSum),
        });
      }
      return rows;
    }, [viewMode, contentW, filteredPhotos, rowHeight]);

    // Masonry: two columns, each photo keeps its natural aspect height;
    // greedy assignment to the currently shorter column balances heights.
    const masonry = useMemo(() => {
      if (viewMode !== 'masonry' || contentW <= 0) return null;
      const colW = (contentW - GAP) / 2;
      const cols: { photo: EditorPhoto; h: number }[][] = [[], []];
      const heights = [0, 0];
      for (const p of filteredPhotos) {
        const c = heights[0] <= heights[1] ? 0 : 1;
        const h = colW / photoAspect(p);
        cols[c].push({ photo: p, h });
        heights[c] += h + GAP;
      }
      return { cols, colW };
    }, [viewMode, contentW, filteredPhotos]);

    // ── Shared photo card (identical in every view mode; only the
    // thumbnail sizing and card width differ) ──────────────────────────────
    // ── Keyboard navigation: roving tabindex (WAI-ARIA composite pattern).
    // The grid is a single tab stop — the "active" card. Arrow keys move
    // between cards spatially (uses live geometry, so it works in every view
    // mode), Home/End jump to first/last, Enter/Space steps inside the
    // card's action buttons, Escape steps back out. Per-card actions are
    // only tabbable while stepped inside, so Tab no longer walks hundreds
    // of hover-only buttons.
    const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
    const [insidePhotoId, setInsidePhotoId] = useState<string | null>(null);
    const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

    // Keyboard focus context for the status bar (card focused vs. stepped
    // inside its actions). Reported via onKeyHintChange; cleared on unmount.
    const [keyHint, setKeyHint] = useState<PhotoKeyHint | null>(null);
    useEffect(() => {
      onKeyHintChange?.(keyHint);
    }, [keyHint, onKeyHintChange]);
    useEffect(() => () => onKeyHintChange?.(null), [onKeyHintChange]);

    // Fall back to the first visible card when the active one is filtered out.
    const activeId =
      activePhotoId && filteredPhotos.some((p) => p.id === activePhotoId)
        ? activePhotoId
        : (filteredPhotos[0]?.id ?? null);
    const insideId =
      insidePhotoId && filteredPhotos.some((p) => p.id === insidePhotoId) ? insidePhotoId : null;

    const focusCard = useCallback((id: string) => {
      setActivePhotoId(id);
      cardRefs.current.get(id)?.focus();
    }, []);

    // Spatial arrow navigation — nearest card center in the pressed direction.
    const moveCardFocus = useCallback(
      (dir: 'left' | 'right' | 'up' | 'down') => {
        const cur = activeId ? cardRefs.current.get(activeId) : null;
        if (!cur || !activeId) return;
        const cr = cur.getBoundingClientRect();
        const cx = cr.x + cr.width / 2;
        const cy = cr.y + cr.height / 2;
        const candidates: { id: string; score: number }[] = [];
        cardRefs.current.forEach((el, id) => {
          if (id === activeId) return;
          const r = el.getBoundingClientRect();
          const dx = r.x + r.width / 2 - cx;
          const dy = r.y + r.height / 2 - cy;
          let primary: number;
          let secondary: number;
          if (dir === 'left') {
            if (dx > -1) return;
            primary = -dx;
            secondary = Math.abs(dy);
          } else if (dir === 'right') {
            if (dx < 1) return;
            primary = dx;
            secondary = Math.abs(dy);
          } else if (dir === 'up') {
            if (dy > -1) return;
            primary = -dy;
            secondary = Math.abs(dx);
          } else {
            if (dy < 1) return;
            primary = dy;
            secondary = Math.abs(dx);
          }
          // Prefer candidates aligned on the cross axis.
          candidates.push({ id, score: primary + 2 * secondary });
        });
        candidates.sort((a, b) => a.score - b.score);
        const target = candidates[0];
        if (target) focusCard(target.id);
      },
      [activeId, focusCard],
    );

    const stepInside = useCallback((id: string) => {
      setActivePhotoId(id);
      setInsidePhotoId(id);
      // Programmatic focus works even before the tabIndex state update
      // re-renders; the badge is first in DOM order, else the copy button.
      cardRefs.current.get(id)?.querySelector<HTMLElement>('[data-card-action]')?.focus();
    }, []);

    const stepOut = useCallback((id: string) => {
      setInsidePhotoId(null);
      cardRefs.current.get(id)?.focus();
    }, []);

    // Escape while stepped inside must be caught at window CAPTURE phase:
    // an open RAC tooltip registers a document-capture keydown listener that
    // swallows Escape (to dismiss the tooltip without closing dialogs
    // underneath), so bubble-phase handlers on the card never see it.
    useEffect(() => {
      if (!insideId) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          stepOut(insideId);
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [insideId, stepOut]);

    const renderCard = (
      photo: EditorPhoto,
      thumbStyle: CSSProperties,
      cardStyle?: CSSProperties,
    ) => {
      const isOnCurrentPage = photo.placements.some((p) =>
        currentPageNumbers.includes(p.pageNumber),
      );
      const pageLabels = placementsBadge(photo.placements);

      return (
        <div
          key={photo.id}
          ref={(el) => {
            if (el) cardRefs.current.set(photo.id, el);
            else cardRefs.current.delete(photo.id);
          }}
          data-photo-id={photo.id}
          role="group"
          aria-label={`${photo.filename} — ${
            photo.placements.length > 0
              ? placementsLabel(photo.placements)
              : 'not placed on any page'
          }`}
          tabIndex={activeId === photo.id ? 0 : -1}
          onFocus={(e) => {
            setActivePhotoId(photo.id);
            // focusin bubbles up from the action buttons too — distinguish
            // card focus from stepped-inside focus for the status hint.
            setKeyHint(
              e.target === e.currentTarget
                ? { mode: 'card', filename: photo.filename }
                : { mode: 'inside', filename: photo.filename },
            );
          }}
          onBlur={(e) => {
            // Leaving the card entirely ends "stepped inside" mode and
            // clears the status-bar hint.
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setInsidePhotoId((cur) => (cur === photo.id ? null : cur));
              setKeyHint(null);
            }
          }}
          onKeyDown={(e) => {
            // Keys bubbling up from the card's action buttons: Escape steps
            // back out to the card, and Tab past the LAST action does the
            // same (so the next Tab leaves the grid instead of jumping
            // straight to the next panel). Everything else stays with the
            // buttons.
            if (e.target !== e.currentTarget) {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                stepOut(photo.id);
              } else if (e.key === 'Tab' && !e.shiftKey) {
                const actions = e.currentTarget.querySelectorAll('[data-card-action]');
                const last = actions[actions.length - 1];
                if (last && e.target === last) {
                  e.preventDefault();
                  e.stopPropagation();
                  stepOut(photo.id);
                }
              }
              return;
            }
            const dir = (
              {
                ArrowLeft: 'left',
                ArrowRight: 'right',
                ArrowUp: 'up',
                ArrowDown: 'down',
              } as const
            )[e.key as 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'];
            if (dir) {
              e.preventDefault();
              e.stopPropagation();
              moveCardFocus(dir);
            } else if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              e.stopPropagation();
              const target =
                e.key === 'Home' ? filteredPhotos[0] : filteredPhotos[filteredPhotos.length - 1];
              if (target) focusCard(target.id);
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              stepInside(photo.id);
            }
          }}
          className={`group relative rounded-md bg-bg-tertiary border cursor-grab active:cursor-grabbing transition-all ${
            isOnCurrentPage
              ? 'border-accent ring-1 ring-accent'
              : photo.placements.length > 0
                ? 'border-border hover:border-border-light'
                : 'border-border opacity-60 hover:opacity-100'
          }`}
          style={{ overflow: 'hidden', ...cardStyle }}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('application/photobook-photo-id', photo.id);
            e.dataTransfer.effectAllowed = 'copy';
            // Fallback channel — WKWebView can drop custom MIME types
            dragPayload.photoId = photo.id;
            onPhotoDragStart(photo.id);
          }}
          onDragEnd={() => {
            dragPayload.photoId = null;
          }}
        >
          {/* Thumbnail — inline styles for guaranteed rendering */}
          <div
            style={{
              position: 'relative',
              width: '100%',
              background: '#111',
              overflow: 'hidden',
              ...thumbStyle,
            }}
          >
            {photo.thumbnailUrl ? (
              <img
                src={photo.thumbnailUrl}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                }}
                draggable={false}
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ImageIcon size={20} className="text-text-muted" />
              </div>
            )}

            {/* Unused marker — ALWAYS visible (top-right): the at-a-glance
              signal that a photo is not placed on any page. Unassigned
              photos are also dimmed (see card className). */}
            {photo.placements.length === 0 && (
              <div
                className="absolute top-1 right-1 bg-black/85 text-orange-400 px-1.5 py-1 rounded shadow-lg border border-orange-400/40"
                title="Unused — not placed on any page"
              >
                <Circle size={10} />
              </div>
            )}

            {/* Placement badge — page icon + number(s), "C" for cover.
              Hover-only (top-right, opposite the info bar overlay).
              Clicking the badge jumps to the page (clicking the photo
              itself does NOT jump — that made browsing painful). */}
            {photo.placements.length > 0 && (
              <TooltipButton
                onPress={() => {
                  // RAC press events stop propagation to parents by default.
                  // Cycle through placements on repeated clicks — a photo
                  // can be on multiple pages (e.g. cover + page 23).
                  const list = photo.placements;
                  if (!list.length || !onJumpToPage) return;
                  const prev = badgeCycleRef.current.get(photo.id) ?? -1;
                  const next = (prev + 1) % list.length;
                  badgeCycleRef.current.set(photo.id, next);
                  onJumpToPage(list[next].pageNumber, photo.id);
                }}
                data-card-action
                excludeFromTabOrder={insideId !== photo.id}
                onFocus={() => {
                  setActivePhotoId(photo.id);
                  setInsidePhotoId(photo.id);
                }}
                className="absolute top-1 right-1 bg-black/85 text-accent text-[10px] font-bold px-1.5 py-0.5 rounded shadow-lg border border-accent/40 flex items-center gap-1 cursor-pointer hover:bg-accent hover:text-white transition-opacity opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto data-[focus-visible]:ring-2 data-[focus-visible]:ring-inset data-[focus-visible]:ring-accent"
                title={`Jump to ${placementsLabel(photo.placements)}${photo.placements.length > 1 ? ' — click again to cycle through pages' : ''}`}
              >
                <FileText size={9} />
                {pageLabels}
              </TooltipButton>
            )}

            {/* Info bar — hover-only overlay at the photo bottom (no reserved
              space, photos get the full card). Clicking it pins the photo
              tooltip (click again to close); the copy button copies the
              filename for search / agent feedback. */}
            <div
              data-photo-tooltip-trigger
              onClick={(e) => {
                e.stopPropagation();
                toggleTooltip(photo, e.currentTarget);
              }}
              className="absolute bottom-0 left-0 right-0 flex items-center gap-1 px-1.5 py-1 bg-black/75 cursor-pointer transition-opacity opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
            >
              <Info size={10} className="text-white/60 flex-shrink-0" />
              <span className="text-[10px] text-white/80 truncate flex-1">{photo.filename}</span>
              <TooltipButton
                onPress={() => {
                  // RAC press events stop propagation to parents by default,
                  // so the info bar's toggleTooltip onClick does not fire.
                  copyFilename(photo.filename, photo.id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                data-card-action
                excludeFromTabOrder={insideId !== photo.id}
                onFocus={() => {
                  setActivePhotoId(photo.id);
                  setInsidePhotoId(photo.id);
                }}
                className="p-1 -my-1 rounded text-white/60 hover:text-white hover:bg-white/15 cursor-pointer transition-colors flex-shrink-0 data-[focus-visible]:ring-2 data-[focus-visible]:ring-inset data-[focus-visible]:ring-accent"
                title={copiedId === photo.id ? 'Copied!' : 'Copy filename'}
                aria-label="Copy filename"
              >
                {copiedId === photo.id ? (
                  <Check size={11} className="text-accent" />
                ) : (
                  <Copy size={11} />
                )}
              </TooltipButton>
            </div>
          </div>
        </div>
      );
    };

    const ViewIcon = VIEW_ICON[viewMode];

    return (
      <div
        data-photo-panel
        className="w-full h-full bg-bg-secondary border-r border-border flex flex-col overflow-hidden relative"
      >
        {/* Header */}
        <div className="flex justify-between items-center px-3 py-2.5 border-b border-border">
          <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Photos
          </span>
          <span className="text-xs text-text-muted flex items-center gap-1.5">
            {hasActiveFilters
              ? `${filteredPhotos.length} / ${photos.length}`
              : filteredPhotos.length}
            {hasActiveFilters && (
              <TooltipButton
                onPress={clearAllFilters}
                title="Clear all filters (collection, status, search)"
                aria-label="Clear all filters"
                className="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-bg-elevated cursor-pointer"
              >
                <X size={11} />
              </TooltipButton>
            )}
            {/* View mode toggle — cycles squared → justified → masonry */}
            <TooltipButton
              onPress={cycleViewMode}
              title={`View: ${VIEW_LABEL[viewMode]} — click to switch`}
              aria-label="Switch photo view mode"
              className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-elevated cursor-pointer"
            >
              <ViewIcon size={13} />
            </TooltipButton>
          </span>
        </div>

        {/* Filters */}
        <div className="p-2 flex flex-col gap-1.5 border-b border-border">
          {/* Collection selector first — status filters below are scoped to it */}
          <TooltipSelect
            value={collectionFilter}
            onChange={setCollectionFilter}
            options={[
              { id: '', label: 'All collections' },
              ...collections.map((c) => ({
                id: c.id,
                label: `${c.name} (${c.used}/${c.count})`,
              })),
            ]}
            title="Filter by collection"
            ariaLabel="Filter by collection"
            icon={<FolderOpen size={14} className="text-text-muted flex-shrink-0" />}
            className="flex w-full items-center gap-1.5 bg-bg-tertiary border border-border text-text-primary text-xs px-2 py-1.5 rounded cursor-pointer"
          />

          <div className="flex gap-1">
            <TooltipButton
              onPress={() => setFilter('all')}
              className={`flex-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
                filter === 'all'
                  ? 'bg-accent border-accent text-white'
                  : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
              }`}
              title="All photos"
            >
              All ({scopedPhotos.length})
            </TooltipButton>
            <TooltipButton
              onPress={() => setFilter('unused')}
              className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
                filter === 'unused'
                  ? 'bg-accent border-accent text-white'
                  : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
              }`}
              title="Not yet placed"
            >
              <Circle size={12} />
              {unusedCount}
            </TooltipButton>
            <TooltipButton
              onPress={() => setFilter('used')}
              className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
                filter === 'used'
                  ? 'bg-accent border-accent text-white'
                  : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
              }`}
              title="Already placed"
            >
              <CheckCircle2 size={12} />
              {usedCount}
            </TooltipButton>
          </div>

          <SearchField
            aria-label="Search filename"
            value={search}
            onChange={setSearch}
            className="relative"
          >
            <Search
              size={14}
              className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
            />
            <Input
              placeholder="Search filename..."
              className="w-full bg-bg-tertiary border border-border text-text-primary text-xs pl-8 pr-7 py-1.5 rounded placeholder:text-text-muted"
            />
            {search && (
              <TooltipButton
                onPress={() => setSearch('')}
                title="Clear search"
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X size={11} />
              </TooltipButton>
            )}
          </SearchField>
        </div>

        {/* Justified row height — slider only shown in justified mode */}
        {viewMode === 'justified' && (
          <div className="px-2 py-1.5 border-b border-border flex items-center gap-2">
            <span className="text-[10px] text-text-muted flex-shrink-0">Row height</span>
            <Slider
              aria-label="Justified row height"
              minValue={60}
              maxValue={200}
              step={5}
              value={rowHeight}
              onChange={(v) => {
                setRowHeight(v);
                try {
                  localStorage.setItem(ROW_H_STORAGE_KEY, String(v));
                } catch {
                  /* ignore */
                }
              }}
              className="flex-1 flex items-center"
            >
              <SliderTrack className="relative h-1 flex-1 rounded-full bg-bg-elevated cursor-pointer">
                <SliderFill className="absolute left-0 top-0 h-full rounded-full bg-accent" />
                <SliderThumb className="absolute top-1/2 h-3.5 w-3.5 rounded-full border border-border-light bg-white shadow cursor-grab data-[dragging]:cursor-grabbing data-[focus-visible]:ring-2 data-[focus-visible]:ring-accent data-[focus-visible]:ring-offset-2 data-[focus-visible]:ring-offset-bg-primary" />
              </SliderTrack>
            </Slider>
            <span className="text-[10px] text-text-muted w-9 text-right flex-shrink-0">
              {rowHeight}px
            </span>
          </div>
        )}

        {/* Photo grid — layout depends on the view mode */}
        <div
          ref={scrollRef}
          role="group"
          aria-label="Photos"
          className="flex-1 min-h-0 overflow-auto p-2"
          onScroll={() => {
            setTooltip(null);
            checkCurrentPhotoVisibility();
          }}
          style={
            viewMode === 'squared'
              ? {
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gridAutoRows: 'min-content',
                  gap: `${GAP}px`,
                  alignContent: 'start',
                }
              : undefined
          }
        >
          {viewMode === 'squared' &&
            filteredPhotos.map((photo) =>
              renderCard(photo, { paddingBottom: '100%' }, { minHeight: 100 }),
            )}

          {viewMode === 'justified' && (
            <div className="flex flex-col" style={{ gap: `${GAP}px` }}>
              {justifiedRows.map((row, i) => (
                <div key={i} className="flex items-start" style={{ gap: `${GAP}px` }}>
                  {row.photos.map((p) =>
                    renderCard(
                      p,
                      { height: row.h },
                      { width: photoAspect(p) * row.h, flexShrink: 0 },
                    ),
                  )}
                </div>
              ))}
            </div>
          )}

          {viewMode === 'masonry' && masonry && (
            <div className="flex items-start" style={{ gap: `${GAP}px` }}>
              {masonry.cols.map((col, i) => (
                <div
                  key={i}
                  className="flex flex-col"
                  style={{ gap: `${GAP}px`, width: masonry.colW, flexShrink: 0 }}
                >
                  {col.map(({ photo, h }) => renderCard(photo, { height: h }))}
                </div>
              ))}
            </div>
          )}

          {filteredPhotos.length === 0 && (
            <div className="col-span-2 text-center text-text-muted py-8 text-xs">
              No photos match
            </div>
          )}
        </div>

        {/* Floating "jump to current photo" pill — only visible when the
            selected frame's photo card is scrolled out of view */}
        {currentPhotoOutOfView && selectedPhotoId && (
          <TooltipButton
            onPress={scrollToCurrentPhoto}
            title="Scroll the list to the selected frame's photo"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-accent hover:bg-accent-hover text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg cursor-pointer"
          >
            <LocateFixed size={13} />
            Current photo
          </TooltipButton>
        )}

        {/* Pinned tooltip — click the bar again, the X, or anywhere outside to close */}
        {tooltip && <PhotoTooltip data={tooltip} onClose={() => setTooltip(null)} />}
      </div>
    );
  },
  (prev, next) => {
    // Custom comparison: only re-render when photos or jump handler changes.
    // Ignore currentPageNumbers (changes on every navigation) and onPhotoDragStart.
    // The "on current page" highlight may be slightly stale but performance is critical.
    return (
      prev.photos === next.photos &&
      prev.onJumpToPage === next.onJumpToPage &&
      prev.printDpiByPhotoId === next.printDpiByPhotoId &&
      prev.selectedPhotoId === next.selectedPhotoId
    );
  },
);
