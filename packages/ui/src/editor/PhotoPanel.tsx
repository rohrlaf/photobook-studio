import { useState, useMemo, useRef, useCallback, memo } from 'react';
import { ImageIcon, CheckCircle2, Circle, FolderOpen, Search, Copy, Check, X, FileText } from 'lucide-react';
import type { EditorPhoto } from './useEditorState';
import { placementsBadge, placementsLabel } from '../lib/placements';
import { dragPayload } from './dragPayload';
import { PhotoTooltip, type TooltipData } from '../components/PhotoTooltip';

interface PhotoPanelProps {
  photos: EditorPhoto[];
  onPhotoDragStart: (photoId: string) => void;
  onJumpToPage?: (pageNumber: number, photoId?: string) => void;
  currentPageNumbers?: number[];
  /** Effective print DPI per photo id (for the tooltip's Print row) */
  printDpiByPhotoId?: ReadonlyMap<string, number>;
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
  } catch { /* ignore */ }
}

export const PhotoPanel = memo(function PhotoPanel({ photos, onPhotoDragStart, onJumpToPage, currentPageNumbers = [], printDpiByPhotoId }: PhotoPanelProps) {  const [filter, setFilter] = useState<'all' | 'unused' | 'used'>('all');
  const [collectionFilter, setCollectionFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [tooltip, setTooltip] = useState<TooltipData | null>(null);
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Delayed close so the pointer can travel from the thumbnail to the
  // tooltip (e.g. to click the copy button) without it disappearing.
  const tooltipCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Per-photo index of the last badge-click jump (for cycling placements)
  const badgeCycleRef = useRef<Map<string, number>>(new Map());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyFilename = useCallback((filename: string, photoId?: string) => {
    const done = () => {
      if (photoId) {
        setCopiedId(photoId);
        setTimeout(() => setCopiedId((cur) => (cur === photoId ? null : cur)), 1500);
      }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(filename).then(done).catch(() => fallbackCopy(filename, done));
    } else {
      fallbackCopy(filename, done);
    }
  }, []);

  const handleMouseEnter = useCallback((photo: EditorPhoto, e: React.MouseEvent) => {
    if (tooltipCloseTimerRef.current) clearTimeout(tooltipCloseTimerRef.current);
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    // Fixed position next to the hovered thumbnail (not the sidebar edge,
    // not the cursor): short reachable path to the copy button. Side =
    // whichever side of the thumbnail has room in the window.
    const thumbRect = e.currentTarget.getBoundingClientRect();
    const vw = window.innerWidth;
    const W = 300 + 12;
    const side: 'left' | 'right' = thumbRect.right + W + 8 <= vw ? 'right' : 'left';
    const anchorX = side === 'right' ? thumbRect.right : thumbRect.left;
    const anchorY = thumbRect.top;
    tooltipTimerRef.current = setTimeout(() => {
      setTooltip({ photo, x: anchorX, y: anchorY, side, printDpi: printDpiByPhotoId?.get(photo.id) ?? null });
    }, 600);
  }, [printDpiByPhotoId]);

  const handleMouseLeave = useCallback(() => {
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    tooltipCloseTimerRef.current = setTimeout(() => setTooltip(null), 400);
  }, []);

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
  const clearAllFilters = () => { setFilter('all'); setCollectionFilter(''); setSearch(''); };

  return (
    <div data-photo-panel className="w-full h-full bg-bg-secondary border-r border-border flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex justify-between items-center px-3 py-2.5 border-b border-border">
        <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">Photos</span>
        <span className="text-xs text-text-muted flex items-center gap-1.5">
          {hasActiveFilters ? `${filteredPhotos.length} / ${photos.length}` : filteredPhotos.length}
          {hasActiveFilters && (
            <button
              onClick={clearAllFilters}
              title="Clear all filters (collection, status, search)"
              aria-label="Clear all filters"
              className="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-bg-elevated cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </span>
      </div>

      {/* Filters */}
      <div className="p-2 flex flex-col gap-1.5 border-b border-border">
        {/* Collection selector first — status filters below are scoped to it */}
        <div className="relative">
          <FolderOpen size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
          <select
            value={collectionFilter}
            onChange={(e) => setCollectionFilter(e.target.value)}
            className="w-full bg-bg-tertiary border border-border text-text-primary text-xs pl-8 pr-2 py-1.5 rounded cursor-pointer appearance-none"
            title="Filter by collection"
          >
            <option value="">All collections</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.used}/{c.count})
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-1">
          <button
            onClick={() => setFilter('all')}
            className={`flex-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
              filter === 'all'
                ? 'bg-accent border-accent text-white'
                : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
            }`}
            title="All photos"
          >
            All ({scopedPhotos.length})
          </button>
          <button
            onClick={() => setFilter('unused')}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
              filter === 'unused'
                ? 'bg-accent border-accent text-white'
                : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
            }`}
            title="Not yet placed"
          >
            <Circle size={12} />
            {unusedCount}
          </button>
          <button
            onClick={() => setFilter('used')}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
              filter === 'used'
                ? 'bg-accent border-accent text-white'
                : 'bg-bg-tertiary border-border text-text-secondary hover:text-text-primary'
            }`}
            title="Already placed"
          >
            <CheckCircle2 size={12} />
            {usedCount}
          </button>
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
          <input
            type="text"
            placeholder="Search filename..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-bg-tertiary border border-border text-text-primary text-xs pl-8 pr-7 py-1.5 rounded placeholder:text-text-muted focus:border-accent focus:outline-none"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              title="Clear search"
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-text-muted hover:text-text-primary cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      {/* Photo grid */}
      <div
        className="flex-1 min-h-0 overflow-auto p-2"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gridAutoRows: 'min-content',
          gap: '6px',
          alignContent: 'start',
        }}
      >
        {filteredPhotos.map((photo) => {
          const isOnCurrentPage = photo.placements.some((p) => currentPageNumbers.includes(p.pageNumber));
          const pageLabels = placementsBadge(photo.placements);

          return (
            <div
              key={photo.id}
              className={`group relative rounded-md bg-bg-tertiary border cursor-grab active:cursor-grabbing transition-all ${
                isOnCurrentPage
                  ? 'border-accent ring-1 ring-accent'
                  : photo.placements.length > 0
                    ? 'border-border opacity-60 hover:opacity-100'
                    : 'border-border hover:border-border-light'
              }`}
              style={{ overflow: 'hidden', minHeight: 100 }}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/photobook-photo-id', photo.id);
                e.dataTransfer.effectAllowed = 'copy';
                // Fallback channel — WKWebView can drop custom MIME types
                dragPayload.photoId = photo.id;
                onPhotoDragStart(photo.id);
                handleMouseLeave();
              }}
              onDragEnd={() => {
                dragPayload.photoId = null;
              }}
              onMouseEnter={(e) => handleMouseEnter(photo, e)}
              onMouseLeave={handleMouseLeave}
            >
              {/* Thumbnail — inline styles for guaranteed rendering */}
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  paddingBottom: '75%',
                  background: '#111',
                  overflow: 'hidden',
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
                  <div style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                    <ImageIcon size={20} className="text-text-muted" />
                  </div>
                )}

                {/* Placement badge — page icon + number(s), "C" for cover.
                    Clicking the badge jumps to the page (clicking the photo
                    itself does NOT jump — that made browsing painful).
                    Unused photos get an orange circle icon (matches the filter button). */}
                {photo.placements.length > 0 ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      // Cycle through placements on repeated clicks — a photo
                      // can be on multiple pages (e.g. cover + page 23).
                      const list = photo.placements;
                      if (!list.length || !onJumpToPage) return;
                      const prev = badgeCycleRef.current.get(photo.id) ?? -1;
                      const next = (prev + 1) % list.length;
                      badgeCycleRef.current.set(photo.id, next);
                      onJumpToPage(list[next].pageNumber, photo.id);
                    }}
                    className="absolute bottom-1 right-1 bg-black/85 text-accent text-[10px] font-bold px-1.5 py-0.5 rounded shadow-lg border border-accent/40 flex items-center gap-1 cursor-pointer hover:bg-accent hover:text-white transition-colors"
                    title={`Jump to ${placementsLabel(photo.placements)}${photo.placements.length > 1 ? ' — click again to cycle through pages' : ''}`}
                  >
                    <FileText size={9} />
                    {pageLabels}
                  </button>
                ) : (
                  <div
                    className="absolute bottom-1 right-1 bg-black/85 text-orange-400 px-1.5 py-1 rounded shadow-lg border border-orange-400/40"
                    title="Unused — not placed on any page"
                  >
                    <Circle size={10} />
                  </div>
                )}
              </div>

              {/* Filename — click the copy icon to copy (for search / agent feedback) */}
              <div className="px-1.5 py-1 flex items-center gap-1">
                <span className="text-[10px] text-text-muted truncate flex-1">{photo.filename}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    copyFilename(photo.filename, photo.id);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-text-muted hover:text-text-primary cursor-pointer flex-shrink-0"
                  title={copiedId === photo.id ? 'Copied!' : 'Copy filename'}
                  aria-label="Copy filename"
                >
                  {copiedId === photo.id ? <Check size={11} className="text-accent" /> : <Copy size={11} />}
                </button>
              </div>
            </div>
          );
        })}
        {filteredPhotos.length === 0 && (
          <div className="col-span-2 text-center text-text-muted py-8 text-xs">
            No photos match
          </div>
        )}
      </div>

      {/* Hint */}
      <div className="px-3 py-2 text-[10px] text-text-muted border-t border-border text-center">
        Drag to place · Click placed photo to jump · ⌥-drag a photo onto another to swap
      </div>

      {/* Delayed tooltip */}
      {tooltip && (
        <PhotoTooltip
          data={tooltip}
          bridgeSide={tooltip.side === 'left' ? 'right' : 'left'}
          onMouseEnter={() => {
            if (tooltipCloseTimerRef.current) clearTimeout(tooltipCloseTimerRef.current);
          }}
          onMouseLeave={() => setTooltip(null)}
        />
      )}
    </div>
  );
}, (prev, next) => {
  // Custom comparison: only re-render when photos or jump handler changes.
  // Ignore currentPageNumbers (changes on every navigation) and onPhotoDragStart.
  // The "on current page" highlight may be slightly stale but performance is critical.
  return prev.photos === next.photos && prev.onJumpToPage === next.onJumpToPage
    && prev.printDpiByPhotoId === next.printDpiByPhotoId;
});

