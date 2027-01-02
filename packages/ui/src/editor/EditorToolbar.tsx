import { useCallback, useState } from 'react';
import {
  Import,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Maximize2,
  Ruler,
  Magnet,
  Undo2,
  Redo2,
  ImageIcon,
  FilePlus2,
  FileMinus2,
  Wand2,
  LayoutGrid,
  Type,
  BookmarkPlus,
} from 'lucide-react';
import { TooltipButton } from '../components/TooltipButton';
import { topRowGapChrome, topRowPaddingChrome } from '../components/overlayChrome';
import { MOD_KEY_LABEL } from '../lib/platform';
import type { EditorState, EditorActions, EditorSpread } from './useEditorState';

// ============================================================================
// Toolbar Button
// ============================================================================

interface TbButtonProps {
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  title: string;
  className?: string;
  children: React.ReactNode;
}

function TbButton({ onClick, disabled, active, title, className, children }: TbButtonProps) {
  return (
    <TooltipButton
      onPress={onClick}
      isDisabled={disabled}
      title={title}
      className={`
        flex items-center justify-center gap-1.5 h-9 px-3 rounded-md text-sm font-medium
        border cursor-pointer transition-colors whitespace-nowrap
        ${
          disabled
            ? 'bg-bg-tertiary border-border text-text-muted cursor-not-allowed opacity-50'
            : active
              ? 'bg-accent border-accent text-white'
              : 'bg-bg-elevated border-border-light text-text-primary hover:bg-border-light'
        }
        ${className ?? ''}
      `}
    >
      {children}
    </TooltipButton>
  );
}

function TbDivider() {
  return <div className="w-px h-6 bg-border-light mx-1.5 flex-shrink-0" />;
}

export interface EditorToolbarProps {
  state: EditorState;
  actions: EditorActions;
  currentSpread: EditorSpread | undefined;
  onImportPhotos: () => void;
  onOpenLayoutPicker: () => void;
  onSaveLayout: () => void;
  onRequestDeleteSpread: (index: number) => void;
  showToast: (msg: string) => void;
}

/** The editor top toolbar row — extracted from EditorView so the REAL row
 *  can be mounted standalone in verification harnesses (a markup replica
 *  hid real integration breakage before). The shared top-row padding token
 *  keeps its edges aligned with the app header row above it. */
export function EditorToolbar({
  state,
  actions,
  currentSpread,
  onImportPhotos,
  onOpenLayoutPicker,
  onSaveLayout,
  onRequestDeleteSpread,
  showToast,
}: EditorToolbarProps) {
  // ── Inline page jump (click the pagination label between the arrows) ──
  const [jumpEditing, setJumpEditing] = useState(false);
  const [jumpValue, setJumpValue] = useState('');

  const commitJump = useCallback(() => {
    setJumpEditing(false);
    const v = jumpValue.trim().toLowerCase();
    if (!v) return;
    if (v === 'c' || v === 'cover') {
      const coverIdx = state.doc.spreads.findIndex((s) => s.type === 'cover');
      if (coverIdx >= 0) actions.setCurrentSpread(coverIdx);
      else showToast('This project has no cover spread');
      return;
    }
    const n = parseInt(v, 10);
    if (!isNaN(n) && n > 0) {
      const idx = state.doc.spreads.findIndex((s) => s.pages.some((p) => p.number === n));
      if (idx >= 0) actions.setCurrentSpread(idx);
      else showToast(`Page ${n} not found`);
    } else {
      showToast(`"${jumpValue}" is not a page number — enter a number or C for cover`);
    }
  }, [jumpValue, state.doc.spreads, actions, showToast]);

  const currentSpreadIsCover = currentSpread?.type === 'cover';
  const currentSpreadLabel = currentSpreadIsCover
    ? 'Cover'
    : (currentSpread?.pages.map((p) => p.number).join('–') ?? '—');
  const contentSpreadCount = state.doc.spreads.filter((s) => s.type !== 'cover').length;
  // Spread numbering counts content spreads only — the cover is unnumbered.
  // Arrows still cycle through all spreads including the cover.
  const hasCoverSpread = state.doc.spreads[0]?.type === 'cover';
  const currentContentIndex = state.currentSpreadIndex - (hasCoverSpread ? 1 : 0) + 1;

  return (
    <div
      className={`flex items-center ${topRowGapChrome} ${topRowPaddingChrome} py-2 bg-bg-secondary border-b border-border flex-shrink-0 flex-wrap`}
    >
      {/* Import / Undo / Redo */}
      <div className={`flex items-center ${topRowGapChrome}`}>
        <TbButton onClick={onImportPhotos} title="Import more photos">
          <Import size={16} />
          <span>Import</span>
        </TbButton>
        <TbButton
          onClick={actions.undo}
          disabled={!state.canUndo}
          title={`Undo (${MOD_KEY_LABEL}+Z)`}
        >
          <Undo2 size={16} />
        </TbButton>
        <TbButton
          onClick={actions.redo}
          disabled={!state.canRedo}
          title={`Redo (${MOD_KEY_LABEL}+Shift+Z)`}
        >
          <Redo2 size={16} />
        </TbButton>
      </div>

      <TbDivider />

      {/* Page navigation + add/delete spread */}
      <div className={`flex items-center ${topRowGapChrome}`}>
        <TbButton
          onClick={() => actions.setCurrentSpread(state.currentSpreadIndex - 1)}
          disabled={state.currentSpreadIndex === 0}
          title="Previous spread (←/↑ or PageUp)"
        >
          <ChevronLeft size={16} />
        </TbButton>
        {jumpEditing ? (
          <input
            autoFocus
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitJump();
              if (e.key === 'Escape') setJumpEditing(false);
            }}
            onBlur={commitJump}
            placeholder="Page # or C"
            title="Enter a page number (or C for cover) and press Enter"
            className="w-28 bg-bg-tertiary border border-border rounded-md px-2 py-1 text-sm text-text-primary text-center"
          />
        ) : (
          <span
            onClick={() => {
              setJumpValue('');
              setJumpEditing(true);
            }}
            className="text-sm text-text-secondary min-w-[100px] text-center tabular-nums cursor-pointer hover:text-text-primary rounded px-1"
            title={
              currentSpreadIsCover
                ? `Wrap-around cover (mandatory) · back/spine/front · ${(currentSpread?.pages.reduce((n, p) => n + p.frames.length, 0) ?? 0) + (currentSpread?.frames?.length ?? 0)} frames — click to jump to a page`
                : `Spread ${currentContentIndex} of ${contentSpreadCount} · Pages ${currentSpreadLabel} · ${(currentSpread?.pages.reduce((n, p) => n + p.frames.length, 0) ?? 0) + (currentSpread?.frames?.length ?? 0)} frames — click to jump to a page`
            }
          >
            <span className="text-text-primary font-medium">{currentSpreadLabel}</span>
            {!currentSpreadIsCover && (
              <>
                <span className="text-text-muted text-xs mx-1.5">·</span>
                <span className="text-text-muted text-xs">
                  {currentContentIndex}/{contentSpreadCount}
                </span>
              </>
            )}
          </span>
        )}
        <TbButton
          onClick={() => actions.setCurrentSpread(state.currentSpreadIndex + 1)}
          disabled={state.currentSpreadIndex >= state.doc.spreads.length - 1}
          title="Next spread (→/↓ or PageDown)"
        >
          <ChevronRight size={16} />
        </TbButton>
        <TbButton
          onClick={() => actions.addSpread(state.currentSpreadIndex)}
          title="Insert new spread after current"
        >
          <FilePlus2 size={16} />
        </TbButton>
        <TbButton
          onClick={() => onRequestDeleteSpread(state.currentSpreadIndex)}
          disabled={currentSpreadIsCover || contentSpreadCount <= 1}
          title={
            currentSpreadIsCover
              ? 'The wrap-around cover is mandatory and cannot be deleted'
              : 'Delete current spread'
          }
        >
          <FileMinus2 size={16} />
        </TbButton>
      </div>

      <TbDivider />

      {/* Zoom */}
      <div className={`flex items-center ${topRowGapChrome}`}>
        <TbButton
          onClick={() => {
            // Keep the viewport center fixed when zooming via toolbar
            const newZoom = Math.max(0.1, Math.min(10, state.zoom / 1.25));
            const r = newZoom / state.zoom;
            actions.setZoom(newZoom);
            actions.setPan(state.panX * r, state.panY * r);
          }}
          title="Zoom out"
        >
          <Minus size={16} />
        </TbButton>
        <TooltipButton
          onPress={() => {
            actions.setZoom(1);
            actions.setPan(0, 0);
          }}
          title="Zoom is relative to fit — 100% = fit to view. Click to reset."
          className="text-xs text-text-muted min-w-[44px] text-center tabular-nums cursor-pointer hover:text-text-primary"
        >
          {Math.round(state.zoom * 100)}%
        </TooltipButton>
        <TbButton
          onClick={() => {
            const newZoom = Math.max(0.1, Math.min(10, state.zoom * 1.25));
            const r = newZoom / state.zoom;
            actions.setZoom(newZoom);
            actions.setPan(state.panX * r, state.panY * r);
          }}
          title="Zoom in"
        >
          <Plus size={16} />
        </TbButton>
        <TbButton
          onClick={() => {
            actions.setZoom(1);
            actions.setPan(0, 0);
          }}
          title="Fit to view (100%)"
        >
          <Maximize2 size={16} />
        </TbButton>
      </div>

      <div className="flex-1" />

      <TbDivider />

      {/* Guides / Snap — grouped with the design tools on the right */}
      <div className={`flex items-center ${topRowGapChrome}`}>
        <TbButton
          onClick={actions.toggleGuides}
          active={state.showGuides}
          title="Toggle grid guides"
        >
          <Ruler size={16} />
        </TbButton>
        <TbButton
          onClick={actions.toggleSnap}
          active={state.snapToGrid}
          title="Toggle snap to grid"
        >
          <Magnet size={16} />
        </TbButton>
      </div>

      <TbDivider />

      {/* Page editing tools — right-aligned group */}
      <div className={`flex items-center ${topRowGapChrome}`}>
        <TbButton
          onClick={() => actions.autoFillPage(0)}
          disabled
          title="Auto-fill temporarily disabled — smart layout is done by the agent via MCP; an improved UI version is planned"
        >
          <Wand2 size={16} />
          <span>Auto-fill</span>
        </TbButton>
        <TbButton
          onClick={onOpenLayoutPicker}
          disabled={currentSpreadIsCover}
          title={
            currentSpreadIsCover
              ? 'Layout templates apply to content pages, not the cover panels'
              : 'Browse layout templates'
          }
        >
          <LayoutGrid size={16} />
          <span>Layouts</span>
        </TbButton>
        <TbButton onClick={onSaveLayout} title="Save current page arrangement as a reusable layout">
          <BookmarkPlus size={16} />
        </TbButton>
        <TbButton
          onClick={() => {
            // Empty image frame, half page size, centered on the selected
            // page. On the spine panel it fits the spine width and is
            // center-anchored horizontally like any spine frame.
            const page =
              state.doc.spreads[state.currentSpreadIndex]?.pages[state.selectedPageIndex];
            const isSpine = page?.number === -1;
            const panelW = isSpine ? state.doc.spineWidth || 20 : state.doc.pageWidth;
            const w = isSpine
              ? Math.min(panelW, state.doc.pageWidth * 0.5)
              : state.doc.pageWidth * 0.5;
            const h = state.doc.pageHeight * 0.5;
            const pageIndex = state.selectedPageIndex;
            const id = actions.addFrame(pageIndex, {
              type: 'image',
              x: (panelW - w) / 2,
              y: (state.doc.pageHeight - h) / 2,
              width: w,
              height: h,
              rotation: 0,
              zIndex: 0,
              content: { type: 'image', photoId: '', fit: 'fill' },
            });
            actions.selectFrame(id, pageIndex);
          }}
          title="Add an empty image frame"
        >
          <ImageIcon size={16} />
          <span>Frame</span>
        </TbButton>
        <TbButton
          onClick={() => {
            const id = actions.addTextFrame(
              0,
              state.doc.pageWidth * 0.1,
              state.doc.pageHeight * 0.1,
              state.doc.pageWidth * 0.8,
              40,
            );
            actions.selectFrame(id, 0);
          }}
          title="Add text frame"
        >
          <Type size={16} />
          <span>Text</span>
        </TbButton>
      </div>
    </div>
  );
}
