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
  X,
  ClipboardCheck,
} from 'lucide-react';
import type { SpreadReview } from '@photobook/types';
import {
  renumberContentPages,
  type EditorState,
  type EditorActions,
  type EditorSpread,
  type EditorDoc,
} from './useEditorState';
import {
  overlayBarChrome,
  overlayButtonChrome,
  overlayButtonActiveChrome,
  overlayButtonDangerChrome,
} from '../components/overlayChrome';
import { TooltipButton } from '../components/TooltipButton';
import {
  COVER_OVERHANG_PT,
  getContentRotation,
  getImageGeometry,
  rotatedImgStyle,
} from './imageGeometry';

interface PagesPanelProps {
  state: EditorState;
  actions: EditorActions;
  onRequestDeleteSpread: (index: number) => void;
  /** Set/clear review metadata on a spread (owned by EditorView: hashing). */
  onSetReview: (index: number, status: SpreadReview['status'] | null, note?: string) => void;
}

// Container query units (cqw) let thumbnail text scale with the panel width.
// Fallback for older WebViews: estimate panel px from the sidebar width.
const SUPPORTS_CQW =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('font-size', '1cqw');

// Review status presentation (proposal #57). Green = approved (success),
// sky = seen (informational), violet = locked (frozen), orange = conflict.
const REVIEW_STATUS = {
  seen: { label: 'Seen', icon: Eye, badge: 'bg-sky-600' },
  approved: { label: 'Approved', icon: Check, badge: 'bg-green-600' },
  locked: { label: 'Locked', icon: Lock, badge: 'bg-violet-600' },
} as const;

export function PagesPanel({
  state,
  actions,
  onRequestDeleteSpread,
  onSetReview,
}: PagesPanelProps) {
  const { doc, currentSpreadIndex } = state;
  const pageW = doc.pageWidth;
  const pageH = doc.pageHeight;
  const spineW = doc.spineWidth || 20;
  const hasCover = doc.spreads[0]?.type === 'cover';
  const contentSpreads = doc.spreads.filter((s) => s.type !== 'cover').length;
  const reviewedCount = doc.spreads.filter((s) => s.review).length;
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
      {/* Header */}
      <div className="flex justify-between items-center px-3 py-2.5 border-b border-border">
        <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
          Pages
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-muted">
            {contentSpreads} spreads{hasCover ? ' + cover' : ''}
            {reviewedCount > 0 && (
              <span className="text-green-500"> · {reviewedCount} reviewed</span>
            )}
          </span>
          {conflicts.length > 0 && (
            <TooltipButton
              onPress={() => setShowConflicts((v) => !v)}
              className="text-[10px] font-medium text-orange-400 hover:text-orange-300 cursor-pointer"
              title="Spreads whose geometry changed since review — click to list"
            >
              {conflicts.length} changed
            </TooltipButton>
          )}
          <TooltipButton
            onPress={() => setApprovedOnly((v) => !v)}
            className={`text-[10px] font-medium px-1.5 py-0.5 rounded cursor-pointer ${
              approvedOnly ? 'bg-accent text-white' : 'text-text-muted hover:text-text-primary'
            }`}
            title="Show only approved/locked spreads"
          >
            Approved only
          </TooltipButton>
        </div>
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
  const imageFrameCount = spread.pages.reduce(
    (n, p) => n + p.frames.filter((f) => f.content.type === 'image').length,
    0,
  );
  const photoCount = spread.pages.reduce(
    (n, p) =>
      n + p.frames.filter((f) => f.content.type === 'image' && (f.content as any).photoId).length,
    0,
  );
  const emptyFrames = imageFrameCount - photoCount;
  // Panel widths: cover spine is narrow, back/front panels are full page width
  const panelWidth = (pageNumber: number) => (isCover && pageNumber === -1 ? spineW : pageW);
  const totalW = spread.pages.reduce((n, p) => n + panelWidth(p.number), 0);
  // Cover panels extend above/below the page area by the board overhang
  const ohPt = isCover ? COVER_OVERHANG_PT : 0;
  const panelH = pageH + 2 * ohPt;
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
      {/* Spread thumbnail — panels sized proportionally (spine is narrow) */}
      <div className="p-1.5">
        <div className="flex gap-0.5 w-full" style={{ aspectRatio: `${totalW} / ${panelH}` }}>
          {spread.pages.map((page) => {
            const pw = panelWidth(page.number);
            return (
              <div
                key={page.id}
                className="bg-white rounded-sm overflow-hidden relative"
                style={{ flexGrow: pw, flexBasis: 0, flexShrink: 1, containerType: 'inline-size' }}
              >
                {/* Mini frame preview — positions relative to the panel width */}
                {page.frames.map((frame) => {
                  const photo =
                    frame.content.type === 'image'
                      ? photos.find((p) => p.id === (frame.content as any).photoId)
                      : null;
                  // Cover board overhang: edge-touching image frames extend
                  // through it, exactly like the PDF export extends them (no
                  // white slivers on the wrapped board edges). Text frames
                  // never extend. object-cover re-crops to the extended box,
                  // matching the export's re-crop semantics.
                  let extT = 0;
                  let extB = 0;
                  if (isCover && frame.content.type === 'image') {
                    if (frame.y <= 0.5) extT = ohPt;
                    if (frame.y + frame.height >= pageH - 0.5) extB = ohPt;
                  }
                  const frameStyle = {
                    left: `${(frame.x / pw) * 100}%`,
                    top: `${((frame.y + ohPt - extT) / panelH) * 100}%`,
                    width: `${(frame.width / pw) * 100}%`,
                    height: `${((frame.height + extT + extB) / panelH) * 100}%`,
                    zIndex: frame.zIndex,
                  };
                  if (frame.content.type === 'text') {
                    // Render actual text, scaled to the thumbnail panel width.
                    // The cqw container is the PANEL (pw pt wide), not a full
                    // page — using pageW here shrank spine text ~5x (spine
                    // panel is spineW wide). Frame rotation (e.g. 270° spine
                    // text) rotates about the frame center, matching the
                    // editor canvas and the PDF export.
                    const c = frame.content;
                    const fs = c.fontSize ?? 14;
                    const fontSize = SUPPORTS_CQW
                      ? `${(fs / pw) * 100}cqw`
                      : `${(fs * 280 * (pw / totalW)) / pw}px`;
                    return (
                      <div
                        key={frame.id}
                        className="absolute overflow-hidden"
                        style={{
                          ...frameStyle,
                          fontSize,
                          lineHeight: 1.3,
                          fontFamily: c.fontFamily ?? 'Inter',
                          fontWeight: c.fontWeight ?? 'normal',
                          fontStyle: c.fontStyle ?? 'normal',
                          textAlign: (c.textAlign ?? 'left') as any,
                          color: c.color ?? '#1a1a1a',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
                        }}
                      >
                        {c.text}
                      </div>
                    );
                  }
                  if (!photo?.thumbnailUrl) {
                    return (
                      <div key={frame.id} className="absolute bg-gray-200" style={frameStyle} />
                    );
                  }
                  // Explicit image geometry (same math as the editor canvas) so
                  // spread frames — panoramas split across two pages via
                  // offsetX/contentScale — render as continuous halves in the
                  // thumbnail instead of duplicated object-cover center crops.
                  // Falls back to object-cover when geometry or cqw units are
                  // unavailable. The extended cover box re-crops like the
                  // export does, so geometry is computed against it.
                  const geoFrame =
                    extT || extB ? { ...frame, height: frame.height + extT + extB } : frame;
                  const geo = SUPPORTS_CQW ? getImageGeometry(geoFrame, photo) : null;
                  if (!geo) {
                    return (
                      <img
                        key={frame.id}
                        src={photo.thumbnailUrl}
                        className="absolute object-cover"
                        style={frameStyle}
                        draggable={false}
                        loading="lazy"
                      />
                    );
                  }
                  // cqw per pt — the panel (containerType: inline-size) is the
                  // query container, and its scale is uniform across axes.
                  const u = 100 / pw;
                  const gs = rotatedImgStyle(
                    geo,
                    u,
                    getContentRotation(frame),
                    !!(frame.content as any).mirrorX,
                    !!(frame.content as any).mirrorY,
                  );
                  return (
                    <div key={frame.id} className="absolute overflow-hidden" style={frameStyle}>
                      <img
                        src={photo.thumbnailUrl}
                        className="absolute pointer-events-none select-none"
                        style={{
                          left: `${gs.left}cqw`,
                          top: `${gs.top}cqw`,
                          width: `${gs.width}cqw`,
                          height: `${gs.height}cqw`,
                          maxWidth: 'none',
                          transform: gs.transform,
                          transformOrigin: gs.transformOrigin,
                        }}
                        draggable={false}
                        loading="lazy"
                      />
                    </div>
                  );
                })}
                {page.frames.length === 0 && (
                  <div
                    className="absolute inset-0 flex items-center justify-center"
                    title="Blank page — intentional (e.g. back cover, or page 1 which some print services cannot print)"
                  >
                    <File size={16} className="text-gray-300" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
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
              title="Review spread: status, note, hashes (Alt+A approve · Alt+L lock · Alt+S seen)"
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
        {([null, 'seen', 'approved', 'locked'] as const).map((st) => (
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
                  ? 'Mark as seen (Alt+S)'
                  : st === 'approved'
                    ? 'Approve — carried across rebuilds (Alt+A)'
                    : 'Lock — reproduced verbatim on rebuild (Alt+L)'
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
        </div>
      )}
    </div>
  );
}
