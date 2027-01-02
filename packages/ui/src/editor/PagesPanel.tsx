import { useState, useEffect, useRef, useCallback } from 'react';
import {
  FilePlus2,
  FileMinus2,
  Copy,
  ChevronUp,
  ChevronDown,
  File,
  ImageIcon,
  Lock,
  LocateFixed,
  FileText,
  Check,
  AlertTriangle,
  Eye,
  Wrench,
  X,
  ClipboardCheck,
} from 'lucide-react';
import type { SpreadReview, DocumentResources } from '@photobook/types';
import type { SpreadViewData, SpreadViewFrame } from '@photobook/core/spread-view';
import {
  renumberContentPages,
  type EditorState,
  type EditorActions,
  type EditorSpread,
  type EditorDoc,
  type EditorFrame,
} from './useEditorState';
import { countSpreadPhotos } from './frameScope';
import {
  overlayBarChrome,
  overlayButtonChrome,
  overlayButtonActiveChrome,
  overlayButtonDangerChrome,
} from '../components/overlayChrome';
import { TooltipButton } from '../components/TooltipButton';
import { SidebarPanelHeader } from '../components/sidebarChrome';
import { ALT_KEY_LABEL } from '../lib/platform';
import { SpreadCard as SharedSpreadCard } from '../components/SpreadCard';
import { COVER_OVERHANG_PT, getContentRotation, getImageGeometry } from './imageGeometry';
import { resolveTextStyle } from '@photobook/core/text';

interface PagesPanelProps {
  state: EditorState;
  actions: EditorActions;
  onRequestDeleteSpread: (index: number) => void;
  /** Set/clear review metadata on a spread (owned by EditorView: hashing). */
  onSetReview: (index: number, status: SpreadReview['status'] | null, note?: string) => void;
  /** Style collection — theme master for text frame thumbnails (WYSIWYG). */
  resources?: DocumentResources;
}

// Review status presentation (proposal #57). Green = approved (success),
// sky = seen (informational), violet = locked (frozen), orange = needs
// attention (rework marker / geometry conflict).
const REVIEW_STATUS = {
  seen: { label: 'Seen', icon: Eye, badge: 'bg-sky-600' },
  approved: { label: 'Approved', icon: Check, badge: 'bg-green-600' },
  locked: { label: 'Locked', icon: Lock, badge: 'bg-violet-600' },
  rework: { label: 'Rework', icon: Wrench, badge: 'bg-orange-600' },
} as const;

/**
 * Build the SpreadViewData for one panel thumbnail — the same payload shape
 * the MCP Apps chat card renders, so panel thumbnails and chat cards share
 * one rendering path (the shared SpreadCard component). Normalization is
 * panel-local: frame percentages are relative to each panel's own width (the
 * cover spine is narrow) and to the row height (cover panels extend through
 * the board overhang, and edge-touching image frames extend with them — the
 * same extension the PDF export applies). Photo srcs are the editor's
 * cache-busted thumbnail URLs (asset:/https:), which the shared card's
 * scheme allowlist accepts. Frames whose photo is missing keep their rect
 * with no src — the card renders its placeholder, like the panel always did.
 */
function buildThumbnailData(
  spread: EditorSpread,
  photos: EditorState['photos'],
  pageW: number,
  pageH: number,
  spineW: number,
  isCover: boolean,
  resources?: DocumentResources,
): SpreadViewData {
  const ohPt = isCover ? COVER_OVERHANG_PT : 0;
  const panelH = pageH + 2 * ohPt;
  const panelWidth = (pageNumber: number) => (isCover && pageNumber === -1 ? spineW : pageW);
  // Spread-level frames normalize x/w against the FULL ROW width (their
  // geometry is in spread coordinates) — unlike page frames, which are
  // panel-local. The shared SpreadCard renders them in a row-spanning
  // overlay so a cross-gutter frame stays one continuous image.
  const rowW = spread.pages.reduce((n, p) => n + panelWidth(p.number), 0);
  const styleDoc = { resources };
  return {
    pageWidth: pageW,
    pageHeight: pageH,
    rowHeightPt: panelH,
    pages: spread.pages.map((page) => {
      const pw = panelWidth(page.number);
      return {
        number: page.number,
        widthPt: pw,
        frames: page.frames.map((frame) => toThumbFrame(frame, pw, styleDoc)),
      };
    }),
    ...((spread.frames ?? []).length > 0
      ? {
          spreadFrames: (spread.frames ?? []).map((frame) => toThumbFrame(frame, rowW, styleDoc)),
        }
      : {}),
  };

  /** Map one frame (page-local or spread-level) to its thumbnail payload.
   *  `baseW` normalizes x/w: the panel width for page frames, the full row
   *  width for spread-level frames. */
  function toThumbFrame(
    frame: EditorFrame,
    baseW: number,
    doc: { resources?: DocumentResources },
  ): SpreadViewFrame {
    // Cover board overhang: edge-touching image frames extend through
    // it, exactly like the PDF export extends them (no white slivers on
    // the wrapped board edges). Text frames never extend.
    let extT = 0;
    let extB = 0;
    if (isCover && frame.content.type === 'image') {
      if (frame.y <= 0.5) extT = ohPt;
      if (frame.y + frame.height >= pageH - 0.5) extB = ohPt;
    }
    const base = {
      x: (frame.x / baseW) * 100,
      y: ((frame.y + ohPt - extT) / panelH) * 100,
      w: (frame.width / baseW) * 100,
      h: ((frame.height + extT + extB) / panelH) * 100,
      rotation: frame.rotation ?? 0,
      zIndex: frame.zIndex,
    };
    if (frame.content.type === 'text') {
      // Theme master: resolve style refs with inline overrides so style-only
      // frames (e.g. migrated captions) render their true appearance in
      // thumbnails — WYSIWYG with the canvas and PDF export.
      const raw = frame.content as any;
      const r = resolveTextStyle(doc, frame.content);
      return {
        ...base,
        type: 'text',
        text: raw.text,
        fontSize: r.fontSize ?? 14,
        fontFamily: r.fontFamily,
        fontWeight: r.fontWeight,
        fontStyle: r.fontStyle,
        color: r.color,
        textAlign: r.textAlign,
        letterSpacing: r.letterSpacing,
        textTransform: r.textTransform,
        // Editor text frames are top-aligned (canvas + PDF export
        // semantics); the shared TextFrame defaults to middle.
        verticalAlign: 'top',
      };
    }
    // Image frames (and any other content type, which the panel always
    // showed as an empty placeholder box).
    const c = frame.content as {
      photoId?: string;
      fit?: string;
      mirrorX?: boolean;
      mirrorY?: boolean;
    };
    const photo = c.photoId ? photos.find((p) => p.id === c.photoId) : undefined;
    // Geometry is computed against the extended box so the re-crop
    // matches the export's re-crop semantics.
    const geoFrame = extT || extB ? { ...frame, height: frame.height + extT + extB } : frame;
    return {
      ...base,
      type: 'image',
      src: photo?.thumbnailUrl,
      geo: photo ? getImageGeometry(geoFrame, photo) : null,
      contentRotation: getContentRotation(frame),
      mirrorX: !!c.mirrorX,
      mirrorY: !!c.mirrorY,
      fit: c.fit ?? 'fill',
    };
  }
}

export function PagesPanel({
  state,
  actions,
  onRequestDeleteSpread,
  onSetReview,
  resources,
}: PagesPanelProps) {
  const { doc, currentSpreadIndex } = state;
  const pageW = doc.pageWidth;
  const pageH = doc.pageHeight;
  const spineW = doc.spineWidth || 20;
  const hasCover = doc.spreads[0]?.type === 'cover';
  const contentSpreads = doc.spreads.filter((s) => s.type !== 'cover').length;
  // 'rework' is a to-do marker, not a review — it never counts as reviewed.
  const reviewedCount = doc.spreads.filter((s) => s.review && s.review.status !== 'rework').length;
  // "Approved only" filter (proposal #57): approved + locked spreads (the
  // cover always stays visible). Insert zones hide while filtering.
  const [approvedOnly, setApprovedOnly] = useState(false);
  const visibleIndexes = doc.spreads
    .map((_, i) => i)
    .filter((i) => {
      if (!approvedOnly) return true;
      const s = doc.spreads[i];
      return s.type === 'cover' || s.review?.status === 'approved' || s.review?.status === 'locked';
    });
  // Conflict list (proposal #57): geometry changed since review.
  const conflicts = doc.spreads.map((s, i) => ({ s, i })).filter(({ s }) => s.review?.conflict);
  const [showConflicts, setShowConflicts] = useState(false);

  // Keep the current spread visible in the list when navigating the book
  // (arrow keys, photo-panel jumps, spread moves) and when the panel mounts
  // (e.g. switching from the Photos tab). Manual scrollTop math instead of
  // scrollIntoView — deterministic in WKWebView, and only scrolls when the
  // card is actually out of view (clicking a visible card never jumps).
  const listRef = useRef<HTMLDivElement>(null);
  const prevSpreadRef = useRef(-1); // -1 → scroll on mount too
  const [currentOutOfView, setCurrentOutOfView] = useState(false);
  const scrollToCurrent = useCallback(() => {
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-spread-index="${currentSpreadIndex}"]`);
    if (!el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const margin = 8;
    if (eRect.top < cRect.top + margin) {
      container.scrollTop -= cRect.top + margin - eRect.top;
    } else if (eRect.bottom > cRect.bottom - margin) {
      container.scrollTop += eRect.bottom - (cRect.bottom - margin);
    }
  }, [currentSpreadIndex]);
  // Is the current spread card completely outside the visible scroll area?
  // Drives the floating "Current spread" pill — only shown when the card is
  // fully out of view, not when just one edge is clipped.
  const checkCurrentVisibility = useCallback(() => {
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-spread-index="${currentSpreadIndex}"]`);
    if (!el) {
      setCurrentOutOfView(false);
      return;
    }
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const margin = 4;
    setCurrentOutOfView(eRect.bottom < cRect.top + margin || eRect.top > cRect.bottom - margin);
  }, [currentSpreadIndex]);
  useEffect(() => {
    if (prevSpreadRef.current === currentSpreadIndex) return;
    prevSpreadRef.current = currentSpreadIndex;
    scrollToCurrent();
  }, [currentSpreadIndex, scrollToCurrent]);
  useEffect(() => {
    checkCurrentVisibility();
  }, [checkCurrentVisibility]);

  const handleDuplicateSpread = (index: number) => {
    // Duplicate: add a new spread after the current one, then copy frames
    actions.addSpread(index);
    // Note: frame copying would need a separate action — simplified for now
  };

  const moveSpread = (index: number, direction: 'up' | 'down') => {
    const spread = doc.spreads[index];
    if (!spread || spread.type === 'cover') return; // cover stays at position 0
    let newIndex = direction === 'up' ? index - 1 : index + 1;
    // Never move a content spread above the mandatory cover
    if (newIndex === 0 && hasCover) newIndex = 1;
    if (newIndex < 0 || newIndex >= doc.spreads.length || newIndex === index) return;
    // Copy spread/page objects so renumbering doesn't mutate the old doc
    const newSpreads = doc.spreads.map((s) => ({
      ...s,
      pages: s.pages.map((p) => ({ ...p })),
    }));
    const [moved] = newSpreads.splice(index, 1);
    newSpreads.splice(newIndex, 0, moved);
    const newDoc: EditorDoc = { ...doc, spreads: newSpreads };
    renumberContentPages(newDoc);
    actions.setDocWithHistory(newDoc);
    actions.setCurrentSpread(newIndex);
  };

  return (
    <div className="w-full h-full bg-bg-secondary border-r border-border flex flex-col overflow-hidden relative">
      {/* Header — original row: label + spread count only. Review feedback lives
          on its own row below so nothing collides at narrow sidebar widths.
          Shared sidebar chrome: fixed h-9 row, identical to the Photos header. */}
      <SidebarPanelHeader label="Pages">
        {contentSpreads} spreads{hasCover ? ' + cover' : ''}
      </SidebarPanelHeader>

      {/* Review summary row — GitHub-diff-style short status line. nowrap +
          shrink-0 so it never wraps or overflows the ~300px sidebar. */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border whitespace-nowrap overflow-hidden">
        {reviewedCount > 0 && (
          <span className="text-[10px] text-green-500 flex items-center gap-1 shrink-0">
            <Check size={11} />
            {reviewedCount} reviewed
          </span>
        )}
        {conflicts.length > 0 && (
          <TooltipButton
            onPress={() => setShowConflicts((v) => !v)}
            className="text-[10px] font-medium text-orange-400 hover:text-orange-300 cursor-pointer flex items-center gap-1 shrink-0"
            title="Spreads whose geometry changed since review — click to list"
          >
            <AlertTriangle size={11} />
            {conflicts.length} changed
          </TooltipButton>
        )}
        <TooltipButton
          onPress={() => setApprovedOnly((v) => !v)}
          className={`text-[10px] font-medium px-1.5 py-0.5 rounded cursor-pointer ml-auto shrink-0 ${
            approvedOnly ? 'bg-accent text-white' : 'text-text-muted hover:text-text-primary'
          }`}
          title="Show only approved/locked spreads"
        >
          Approved only
        </TooltipButton>
      </div>

      {/* Conflict list (proposal #57): geometry changed since review */}
      {showConflicts && conflicts.length > 0 && (
        <div className="border-b border-border px-3 py-2 flex flex-col gap-1 max-h-40 overflow-auto">
          {conflicts.map(({ s, i }) => (
            <div key={s.id} className="flex items-center justify-between gap-2 text-[11px]">
              <TooltipButton
                className="text-text-secondary hover:text-text-primary cursor-pointer truncate text-left"
                title="Jump to spread"
                onPress={() => actions.setCurrentSpread(i)}
              >
                Pages {s.pages.map((p) => p.number).join('–')} · {s.review?.status}
                {s.review?.note ? ` · ${s.review.note}` : ''}
              </TooltipButton>
              <TooltipButton
                className="text-green-500 hover:text-green-400 cursor-pointer flex-shrink-0"
                title="Re-approve: accept current geometry, refresh hashes, clear conflict"
                onPress={() => void onSetReview(i, s.review?.status ?? 'approved')}
              >
                Re-approve
              </TooltipButton>
            </div>
          ))}
        </div>
      )}

      {/* Spreads list with hover insert zones */}
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-auto p-2"
        onScroll={checkCurrentVisibility}
      >
        {/* Insert zone at the very top (after the mandatory cover, if present) */}
        {!approvedOnly && (
          <InsertZone
            onInsert={() => actions.addSpread(hasCover ? 0 : -1)}
            label={hasCover ? 'Insert first content spread' : 'Insert at beginning'}
          />
        )}

        {visibleIndexes.map((index) => {
          const spread = doc.spreads[index];
          // Numbering counts content spreads only — the cover is unnumbered
          const contentIndex = index - (hasCover ? 1 : 0) + 1;
          return (
            <div key={spread.id} data-spread-index={index}>
              <SpreadCard
                spread={spread}
                index={index}
                isActive={index === currentSpreadIndex}
                totalSpreads={doc.spreads.length}
                photos={state.photos}
                pageW={pageW}
                pageH={pageH}
                spineW={spineW}
                firstSpreadIsCover={hasCover}
                contentIndex={contentIndex}
                contentTotal={contentSpreads}
                resources={resources}
                onSelect={() => actions.setCurrentSpread(index)}
                onDelete={() => onRequestDeleteSpread(index)}
                onDuplicate={() => handleDuplicateSpread(index)}
                onMoveUp={() => moveSpread(index, 'up')}
                onMoveDown={() => moveSpread(index, 'down')}
                onSetReview={onSetReview}
              />
              {/* Insert zone after each spread */}
              {!approvedOnly && (
                <InsertZone
                  onInsert={() => actions.addSpread(index)}
                  label={`Insert after spread ${index + 1}`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Floating "jump to current spread" pill — only visible when the
          current spread card is scrolled out of view */}
      {currentOutOfView && (
        <TooltipButton
          onPress={scrollToCurrent}
          title="Scroll the list to the current spread"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-accent hover:bg-accent-hover text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg cursor-pointer"
        >
          <LocateFixed size={13} />
          Current spread
        </TooltipButton>
      )}
    </div>
  );
}

// ============================================================================
// Insert Zone — thin hover area between spreads
// ============================================================================

function InsertZone({ onInsert, label }: { onInsert: () => void; label: string }) {
  const [hovered, setHovered] = useState(false);

  return (
    <div
      className="relative h-3 flex items-center justify-center cursor-pointer group/insert"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onInsert}
      title={label}
    >
      {/* Line that appears on hover */}
      <div
        className={`absolute left-2 right-2 h-0.5 rounded transition-all ${
          hovered ? 'bg-accent' : 'bg-transparent group-hover/insert:bg-border-light'
        }`}
      />
      {/* Plus button that appears on hover */}
      <div
        className={`relative z-10 flex items-center justify-center w-5 h-5 rounded-full transition-all ${
          hovered
            ? 'bg-accent text-white scale-100 opacity-100'
            : 'bg-bg-elevated text-text-muted scale-75 opacity-0 group-hover/insert:opacity-60'
        }`}
      >
        <FilePlus2 size={12} />
      </div>
    </div>
  );
}

interface SpreadCardProps {
  spread: EditorSpread;
  index: number;
  isActive: boolean;
  totalSpreads: number;
  photos: EditorState['photos'];
  pageW: number;
  pageH: number;
  spineW: number;
  firstSpreadIsCover: boolean;
  contentIndex: number;
  contentTotal: number;
  resources?: DocumentResources;
  onSelect: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSetReview: PagesPanelProps['onSetReview'];
}

function SpreadCard({
  spread,
  index,
  isActive,
  totalSpreads,
  photos,
  pageW,
  pageH,
  spineW,
  firstSpreadIsCover,
  contentIndex,
  contentTotal,
  resources,
  onSelect,
  onDelete,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onSetReview,
}: SpreadCardProps) {
  const [showActions, setShowActions] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewTriggerRef = useRef<HTMLSpanElement | null>(null);
  const isCover = spread.type === 'cover';
  const review = spread.review;
  const reviewConflict = !!review?.conflict;
  const statusMeta = review ? REVIEW_STATUS[review.status] : null;
  const pageNumbers = spread.pages.map((p) => p.number).join('–');
  // Photos actually placed vs image frames — empty IMAGE frames mean
  // unfinished. Text frames always have content and are never "empty".
  // Counts include SPREAD-LEVEL frames: a spread whose only photo lives in
  // a spread frame (e.g. a full-spread panorama) must not read "0 photos".
  const { imageFrames: imageFrameCount, placedPhotos: photoCount } = countSpreadPhotos(spread);
  const emptyFrames = imageFrameCount - photoCount;
  // Thumbnail content payload for the shared SpreadCard renderer (same
  // component the MCP Apps chat card uses) — panel chrome stays below.
  const thumbData = buildThumbnailData(spread, photos, pageW, pageH, spineW, isCover, resources);
  const canMoveUp = index > 0 && !(index === 1 && firstSpreadIsCover);

  return (
    <div
      className={`relative rounded-lg border transition-all cursor-pointer ${
        isActive
          ? 'border-accent ring-1 ring-accent bg-accent-subtle'
          : 'border-border bg-bg-tertiary hover:border-border-light'
      }`}
      onClick={onSelect}
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
      title={isCover ? 'Wrap-around cover (mandatory): back · spine · front' : undefined}
    >
      {/* Review status badge — always visible when reviewed (corner-positioned,
          like the orange unused marker). Orange = geometry changed since
          review (conflict flag); click opens the review popover. */}
      {review && statusMeta && !isCover && (
        <div
          className={`absolute top-1 left-1 z-[100] flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-white cursor-pointer ${
            reviewConflict ? 'bg-orange-500' : statusMeta.badge
          }`}
          title={
            reviewConflict
              ? 'Geometry changed since review — open the review popover to re-approve'
              : `${statusMeta.label} ${new Date(review.reviewedAt).toLocaleString()}${
                  review.note ? ` — ${review.note}` : ''
                }`
          }
          onClick={(e) => {
            e.stopPropagation();
            setReviewOpen((v) => !v);
          }}
        >
          {reviewConflict ? <AlertTriangle size={10} /> : <statusMeta.icon size={10} />}
          {reviewConflict ? 'Changed' : statusMeta.label}
        </div>
      )}
      {/* Spread thumbnail — content (photos + text) rendered by the shared
          SpreadCard in embed (bare) mode; panels sized proportionally via the
          payload's per-panel widths (spine is narrow). */}
      <div className="p-1.5">
        <SharedSpreadCard
          bare
          data={thumbData}
          renderEmpty={() => (
            <div
              className="absolute inset-0 flex items-center justify-center"
              title="Blank page — intentional (e.g. back cover, or page 1 which some print services cannot print)"
            >
              <File size={16} className="text-gray-300" />
            </div>
          )}
        />
      </div>

      {/* Info bar — label, photo count, unfinished-frame warning */}
      <div className="flex items-center justify-between px-2 py-1 border-t border-border/50">
        <span
          className="text-[10px] text-text-muted flex items-center gap-1"
          title={
            isCover
              ? 'Mandatory wrap-around cover — panels are not page-numbered'
              : `${photoCount} photo(s) placed, ${imageFrameCount} image frame(s) total${emptyFrames > 0 ? ` — ${emptyFrames} empty` : ''} on pages ${pageNumbers}`
          }
        >
          {isCover && <Lock size={9} className="flex-shrink-0" />}
          {isCover ? 'Cover' : <FileText size={9} className="flex-shrink-0" />}
          {!isCover && pageNumbers}
          <ImageIcon size={9} className="flex-shrink-0" />
          {photoCount}
          {emptyFrames > 0 && (
            <span
              className="text-orange-400 flex items-center gap-0.5"
              title={`${emptyFrames} empty frame(s) — page unfinished`}
            >
              <FileMinus2 size={9} />
              {emptyFrames}
            </span>
          )}
        </span>
        <span className="text-[10px] text-text-muted">
          {isCover ? '' : `${contentIndex}/${contentTotal}`}
        </span>
      </div>

      {/* Hover actions — not available on the mandatory cover spread.
          High z-index: controls must always be the topmost element (thumbnail
          frames carry their own zIndex from the document). */}
      {showActions && !isCover && (
        <div className={`absolute top-1 right-1 z-[100] ${overlayBarChrome}`}>
          <span ref={reviewTriggerRef} className="flex">
            <TooltipButton
              onPress={() => setReviewOpen((v) => !v)}
              className={`${overlayButtonChrome} ${review ? overlayButtonActiveChrome : ''}`}
              title={`Review spread: status, note, hashes (${ALT_KEY_LABEL}+A approve · ${ALT_KEY_LABEL}+L lock · ${ALT_KEY_LABEL}+S seen · ${ALT_KEY_LABEL}+R rework)`}
            >
              <ClipboardCheck size={14} />
            </TooltipButton>
          </span>
          <TooltipButton
            onPress={() => {
              // RAC press events stop propagation to parents by default,
              // so the card's onSelect is not triggered (no stopPropagation needed).
              onMoveUp();
            }}
            isDisabled={!canMoveUp}
            className={overlayButtonChrome}
            title="Move up"
          >
            <ChevronUp size={14} />
          </TooltipButton>
          <TooltipButton
            onPress={() => {
              onMoveDown();
            }}
            isDisabled={index === totalSpreads - 1}
            className={overlayButtonChrome}
            title="Move down"
          >
            <ChevronDown size={14} />
          </TooltipButton>
          <TooltipButton
            onPress={() => {
              onDuplicate();
            }}
            className={overlayButtonChrome}
            title="Duplicate spread"
          >
            <Copy size={14} />
          </TooltipButton>
          <TooltipButton
            onPress={() => {
              onDelete();
            }}
            className={overlayButtonDangerChrome}
            title="Delete spread"
          >
            <FileMinus2 size={14} />
          </TooltipButton>
        </div>
      )}

      {/* Review popover (proposal #57) */}
      {reviewOpen && !isCover && (
        <ReviewPopover
          spread={spread}
          index={index}
          onSetReview={onSetReview}
          onClose={() => setReviewOpen(false)}
          triggerRef={reviewTriggerRef}
        />
      )}
    </div>
  );
}

// ============================================================================
// Review Popover — status, note, hashes, conflict state (proposal #57).
// Click-triggered, positioned next to its trigger, closes on outside click
// (capture phase, per the ui-ux skill) or the X button.
// ============================================================================

function ReviewPopover({
  spread,
  index,
  onSetReview,
  onClose,
  triggerRef,
}: {
  spread: EditorSpread;
  index: number;
  onSetReview: PagesPanelProps['onSetReview'];
  onClose: () => void;
  triggerRef: React.RefObject<HTMLSpanElement | null>;
}) {
  const review = spread.review;
  const [note, setNote] = useState(review?.note ?? '');
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t)) return;
      if (triggerRef.current?.contains(t)) return; // trigger toggles itself
      onClose();
    };
    window.addEventListener('mousedown', handler, true);
    return () => window.removeEventListener('mousedown', handler, true);
  }, [onClose, triggerRef]);

  const status = review?.status;
  const conflict = !!review?.conflict;

  return (
    <div
      ref={popRef}
      className="absolute top-9 right-1 z-[101] w-60 rounded-md border border-border-light bg-bg-elevated shadow-lg p-2 flex flex-col gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-text-primary">
          Review · pages {spread.pages.map((p) => p.number).join('–')}
        </span>
        <TooltipButton
          onPress={onClose}
          className="text-text-muted hover:text-text-primary cursor-pointer"
          title="Close"
        >
          <X size={12} />
        </TooltipButton>
      </div>

      {/* Status segmented control */}
      <div className="flex gap-1">
        {([null, 'seen', 'approved', 'locked', 'rework'] as const).map((st) => (
          <TooltipButton
            key={String(st)}
            onPress={() => void onSetReview(index, st)}
            className={`flex-1 text-[10px] py-1 rounded cursor-pointer ${
              (st === null ? !status : status === st)
                ? 'bg-accent text-white'
                : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
            }`}
            title={
              st === null
                ? 'Clear review metadata'
                : st === 'seen'
                  ? `Mark as seen (${ALT_KEY_LABEL}+S)`
                  : st === 'approved'
                    ? `Approve — carried across rebuilds (${ALT_KEY_LABEL}+A)`
                    : st === 'locked'
                      ? `Lock — reproduced verbatim on rebuild (${ALT_KEY_LABEL}+L)`
                      : `Rework — redo this spread in the next rebuild (${ALT_KEY_LABEL}+R)`
            }
          >
            {st === null ? 'None' : st[0].toUpperCase() + st.slice(1)}
          </TooltipButton>
        ))}
      </div>

      {/* Note */}
      <div className="flex gap-1">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          className="flex-1 min-w-0 text-[11px] bg-bg-tertiary border border-border rounded px-1.5 py-1 text-text-primary placeholder:text-text-muted outline-none focus:border-accent"
        />
        <TooltipButton
          onPress={() => void onSetReview(index, status ?? 'seen', note)}
          className="text-green-500 hover:text-green-400 cursor-pointer px-1"
          title={status ? 'Save note' : 'Save note (marks as seen)'}
        >
          <Check size={13} />
        </TooltipButton>
      </div>

      {/* Meta: timestamps, hashes, conflict state */}
      {review && (
        <div className="text-[10px] text-text-muted flex flex-col gap-0.5">
          <span>Reviewed {new Date(review.reviewedAt).toLocaleString()}</span>
          {review.buildHash && (
            <span className="truncate" title={review.buildHash}>
              build {review.buildHash.slice(0, 12)}…
            </span>
          )}
          {review.geometryHash && (
            <span className="truncate" title={review.geometryHash}>
              geometry {review.geometryHash.slice(0, 12)}…
            </span>
          )}
          {conflict && (
            <TooltipButton
              onPress={() => void onSetReview(index, review.status)}
              className="text-orange-400 hover:text-orange-300 cursor-pointer text-left"
              title="Accept current geometry: refresh hashes and clear the conflict"
            >
              Changed since review — click to re-approve
            </TooltipButton>
          )}
          {review.status === 'locked' && (
            <span className="text-violet-400">Locked: reproduced verbatim on rebuild</span>
          )}
          {review.status === 'rework' && (
            <span className="text-orange-400">Rework: redo this spread in the next rebuild</span>
          )}
        </div>
      )}
    </div>
  );
}
