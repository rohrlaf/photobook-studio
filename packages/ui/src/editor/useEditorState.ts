import { useState, useCallback, useRef, useMemo } from 'react';
// Browser-safe subpath import — see layouts.ts for why the core barrel must
// not be imported from UI code (it drags sharp/pdf-lib into the browser bundle).
import { assignPhotosToSlots, dpiForSlot } from '@photobook/core/layout';
import type { SpreadReview } from '@photobook/types';
import { getNextTemplate, type LayoutTemplate, type LayoutSlot } from './layouts';
import {
  SPREAD_FRAME_PAGE_INDEX,
  framesOfScope,
  panelWidthOf,
  spreadWidthOf,
  spreadSlotsToFrames,
} from './frameScope';
import { clampCropScale } from './cropZoom';

// Minimum effective print dpi for auto-placed photos (Saal Digital target).
// Photos that would print below this in a slot are skipped, never placed
// blurry — same guard as the MCP layout tools (shared core helpers).
const MIN_PLACEMENT_DPI = 300;

/** Result of an auto-placement pass, for user feedback. */
export interface PlacementResult {
  placed: number;
  skippedLowDpi: number;
}

// ============================================================================
// Types
// ============================================================================

export interface EditorPhoto {
  id: string;
  path: string;
  filename: string;
  width: number;
  height: number;
  aspectRatio: number;
  collectionId: string;
  collectionName: string;
  placements: { pageNumber: number; frameId?: string }[];
  thumbnailUrl?: string;
}

export interface EditorFrame {
  id: string;
  type: 'image' | 'text' | 'component' | 'shape';
  x: number; // points from page top-left
  y: number;
  width: number; // points
  height: number;
  rotation: number;
  zIndex: number;
  content: EditorFrameContent;
  constraints?: {
    aspectRatio?: number;
    aspectRatioPreset?: string;
  };
}

export type EditorFrameContent =
  | {
      type: 'image';
      photoId: string;
      fit: 'fill' | 'fit' | 'stretch';
      src?: string;
      offsetX?: number;
      offsetY?: number;
      contentScale?: number;
      anchorX?: number;
      anchorY?: number;
    }
  | {
      type: 'text';
      text: string;
      fontSize?: number;
      fontFamily?: string;
      fontWeight?: string;
      fontStyle?: string;
      textAlign?: string;
      color?: string;
    }
  | { type: 'component'; componentId: string; props: Record<string, unknown> }
  | { type: 'shape'; shape: 'rectangle' | 'ellipse'; fillColor?: string };

export interface EditorPage {
  id: string;
  number: number;
  frames: EditorFrame[];
}

export interface EditorSpread {
  id: string;
  type?: 'cover' | 'content'; // cover spreads have 3 panels, content spreads have 2 pages
  pages: EditorPage[];
  /**
   * Spread-level frames (Spread.frames in the file format) — one frame
   * spanning both pages across the gutter. Geometry is in SPREAD
   * coordinates (x from the spread's left edge). Fully interactive in the
   * editor: selection/move/resize/crop work through the same actions as
   * page frames, with the scope sentinel SPREAD_FRAME_PAGE_INDEX (-1) as
   * the pageIndex (see frameScope.ts).
   */
  frames?: EditorFrame[];
  /** Editorial review metadata (approval lock-in) — preserved through load/save */
  review?: SpreadReview;
}

export interface EditorDoc {
  title: string;
  pageWidth: number; // points
  pageHeight: number; // points
  bleed: number; // points
  facingPages: boolean;
  binding?: string; // 'layflat' | 'perfect' | 'spiral' | 'saddle' — drives spine fold guides
  hasCover: boolean; // whether the book has a wrap-around cover
  spineWidth: number; // spine width in points (calculated from page count)
  spreads: EditorSpread[];
}

// ============================================================================
// Editor State Hook
// ============================================================================

export interface EditorState {
  doc: EditorDoc;
  photos: EditorPhoto[];
  currentSpreadIndex: number;
  selectedFrameId: string | null;
  selectedPageIndex: number; // which page in the spread (0 or 1)
  /** Full multi-selection (includes the primary frame). Cmd/Ctrl+click or
   *  Shift+click toggles membership; dragging any selected frame moves all. */
  selectedFrames: FrameRef[];
  zoom: number;
  panX: number;
  panY: number;
  showGuides: boolean;
  snapToGrid: boolean;
  gridSize: number; // points
  canUndo: boolean;
  canRedo: boolean;
  snapLines: SnapLine[];
}

/** A frame reference within the current spread (page index + frame id).
 *  pageIndex === SPREAD_FRAME_PAGE_INDEX (-1) means the frame lives in
 *  spread.frames (spread coordinates), not on a page. */
export interface FrameRef {
  frameId: string;
  pageIndex: number;
}

export interface SnapLine {
  orientation: 'horizontal' | 'vertical';
  position: number; // in points from page top-left
  pageIndex: number;
}

export interface EditorActions {
  setDoc: (doc: EditorDoc) => void;
  /** Replace the whole doc AND push a history entry (one undo step). Use for
   *  discrete non-frame actions (e.g. review metadata) that bypass mutateDoc. */
  setDocWithHistory: (doc: EditorDoc) => void;
  setCurrentSpread: (index: number) => void;
  selectFrame: (frameId: string | null, pageIndex?: number, additive?: boolean) => void;
  addFrame: (pageIndex: number, frame: Omit<EditorFrame, 'id'>) => string;
  updateFrame: (pageIndex: number, frameId: string, updates: Partial<EditorFrame>) => void;
  updateFrameLive: (pageIndex: number, frameId: string, updates: Partial<EditorFrame>) => void;
  removeFrame: (pageIndex: number, frameId: string) => void;
  /** Remove several frames at once (multi-selection delete), one history entry. */
  removeFrames: (refs: FrameRef[]) => void;
  setFramePosition: (pageIndex: number, frameId: string, x: number, y: number) => void;
  /** Drag the whole selection: origin snapshots + total mouse delta (pt).
   *  Snaps the selection's union bbox against both pages of the spread
   *  (edges, centers, gutter, equal-gap midpoints) and moves every selected
   *  frame by the same adjusted delta. */
  dragSelection: (origin: (FrameRef & { x: number; y: number })[], dx: number, dy: number) => void;
  /** Fine-position the selection with keyboard arrows (no snapping). */
  nudgeSelection: (dx: number, dy: number) => void;
  /** Clamp selected frames into their current pages after a move drag. */
  finalizeDrag: () => void;
  resizeFrameAbsolute: (
    pageIndex: number,
    frameId: string,
    handle: ResizeHandle,
    originX: number,
    originY: number,
    originW: number,
    originH: number,
    totalDx: number,
    totalDy: number,
  ) => void;
  resizeFrame: (
    pageIndex: number,
    frameId: string,
    handle: ResizeHandle,
    dx: number,
    dy: number,
  ) => void;
  panContent: (pageIndex: number, frameId: string, dx: number, dy: number) => void;
  setContentOffset: (pageIndex: number, frameId: string, x: number, y: number) => void;
  setContentAnchor: (pageIndex: number, frameId: string, anchorX: number, anchorY: number) => void;
  setContentZoom: (pageIndex: number, frameId: string, scale: number) => void;
  applyAspectRatio: (
    pageIndex: number,
    frameId: string,
    ratio: number | null,
    preset?: string,
  ) => void;
  addSpread: (afterIndex?: number) => void;
  removeSpread: (index: number) => void;
  autoFillPage: (pageIndex: number, templateId?: string) => PlacementResult;
  applyLayoutTemplate: (
    pageIndex: number,
    template: import('./layouts').LayoutTemplate,
  ) => PlacementResult;
  clearFramePhoto: (pageIndex: number, frameId: string) => void;
  addTextFrame: (pageIndex: number, x: number, y: number, width: number, height: number) => string;
  swapFramePhotos: (
    pageIndexA: number,
    frameIdA: string,
    pageIndexB: number,
    frameIdB: string,
  ) => void;
  setZoom: (zoom: number) => void;
  setPan: (x: number, y: number) => void;
  toggleGuides: () => void;
  toggleSnap: () => void;
  bringToFront: (pageIndex: number, frameId: string) => void;
  sendToBack: (pageIndex: number, frameId: string) => void;
  bringForward: (pageIndex: number, frameId: string) => void;
  sendBackward: (pageIndex: number, frameId: string) => void;
  undo: () => void;
  redo: () => void;
  beginTransaction: () => void;
  endTransaction: () => void;
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const MAX_HISTORY = 50;

/**
 * Renumber content pages sequentially from 1. Cover spreads are skipped
 * entirely — their panels keep their special numbers (0 = back, -1 = spine,
 * -2 = front) and are never counted.
 */
export function renumberContentPages(doc: EditorDoc): void {
  let n = 1;
  for (const spread of doc.spreads) {
    if (spread.type === 'cover') continue;
    for (const page of spread.pages) {
      page.number = n++;
    }
  }
}

/** Photo ids placed anywhere in the doc — page frames AND spread-level
 *  frames. Without the spread frames a photo living only in a spread frame
 *  would count as "unused" and get auto-placed a second time. */
function placedPhotoIds(doc: EditorDoc): Set<string> {
  const ids = new Set<string>();
  for (const s of doc.spreads) {
    for (const f of [...s.pages.flatMap((p) => p.frames), ...(s.frames ?? [])]) {
      if (f.content.type !== 'image') continue;
      const pid = (f.content as { photoId?: string }).photoId;
      if (pid) ids.add(pid);
    }
  }
  return ids;
}

export function useEditorState(
  initialDoc: EditorDoc,
  initialPhotos: EditorPhoto[],
  initialPosition?: { spreadIndex?: number; pageIndex?: number },
) {
  const [doc, setDoc] = useState<EditorDoc>(initialDoc);
  // Latest-doc ref: endTransaction must see mutations applied earlier in the
  // SAME event handler (e.g. finalizeDrag's clamp before the history push) —
  // the closure `doc` would be one render stale. The canvas flushSyncs those
  // mutations so this ref is current by the time endTransaction runs.
  const docRef = useRef(doc);
  docRef.current = doc;
  // Photos with placements derived from the LIVE editor doc — frames are the
  // single source of truth, so the sidebar list updates immediately when
  // frames are added/removed/edited (previously placements were frozen at
  // mount time from the app-level doc, which only refreshes on save).
  const photos = useMemo<EditorPhoto[]>(() => {
    const placements = new Map<
      string,
      { pageNumber: number; pageId?: string; spreadId?: string; frameId?: string }[]
    >();
    for (const s of doc.spreads) {
      for (const p of s.pages) {
        for (const f of p.frames) {
          const photoId = (f.content as any)?.photoId;
          if (f.type === 'image' && photoId) {
            const list = placements.get(photoId) ?? [];
            list.push({ pageNumber: p.number, pageId: p.id, spreadId: s.id, frameId: f.id });
            placements.set(photoId, list);
          }
        }
      }
      // Spread-level frames belong to the spread, not a page — the placement
      // cites the spread's first page so "is this photo used?" queries and
      // the Photos panel's placed/unplaced indicators see them (same
      // convention as EditorView's derivePlacements).
      for (const f of s.frames ?? []) {
        const photoId = (f.content as any)?.photoId;
        if (f.type === 'image' && photoId) {
          const first = s.pages[0];
          const list = placements.get(photoId) ?? [];
          list.push({
            pageNumber: first?.number ?? 0,
            pageId: first?.id,
            spreadId: s.id,
            frameId: f.id,
          });
          placements.set(photoId, list);
        }
      }
    }
    return initialPhotos.map((p) => ({ ...p, placements: placements.get(p.id) ?? [] }));
  }, [initialPhotos, doc]);
  // Restored position (Reload persistence) — clamped to the loaded doc, since
  // a regenerated book may have fewer spreads/pages than when it was saved.
  const initialSpread = Math.max(
    0,
    Math.min(initialPosition?.spreadIndex ?? 0, initialDoc.spreads.length - 1),
  );
  const [currentSpreadIndex, setCurrentSpreadIndex] = useState(initialSpread);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [selectedFrames, setSelectedFrames] = useState<FrameRef[]>([]);
  const [selectedPageIndex, setSelectedPageIndex] = useState(() =>
    Math.max(
      0,
      Math.min(
        initialPosition?.pageIndex ?? 0,
        (initialDoc.spreads[initialSpread]?.pages.length ?? 1) - 1,
      ),
    ),
  );
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [showGuides, setShowGuides] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [gridSize] = useState(14.17); // 5mm in points
  const [snapLines, setSnapLines] = useState<SnapLine[]>([]);

  // History — using state (not ref) so canUndo/canRedo trigger re-renders
  const [history, setHistory] = useState<EditorDoc[]>([initialDoc]);
  const [historyIndex, setHistoryIndex] = useState(0);

  // Transaction support: during drag, we mutate doc without pushing history.
  // On endTransaction, we push the final state once.
  const transactionStartRef = useRef<EditorDoc | null>(null);

  const pushHistory = useCallback(
    (newDoc: EditorDoc) => {
      setHistory((prev) => {
        const trimmed = prev.slice(0, historyIndex + 1);
        const next = [...trimmed, JSON.parse(JSON.stringify(newDoc))];
        if (next.length > MAX_HISTORY) next.shift();
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [historyIndex],
  );

  const beginTransaction = useCallback(() => {
    transactionStartRef.current = JSON.parse(JSON.stringify(doc));
  }, [doc]);

  const endTransaction = useCallback(() => {
    if (transactionStartRef.current) {
      // Read the latest doc via ref (see docRef) — the closure doc can be one
      // render stale when a mutation and endTransaction share a handler.
      const latest = docRef.current;
      // Only push if the doc actually changed
      const start = JSON.stringify(transactionStartRef.current);
      const end = JSON.stringify(latest);
      if (start !== end) {
        // Replace the last history entry (which is the pre-drag state) and push new
        setHistory((prev) => {
          const trimmed = prev.slice(0, historyIndex + 1);
          const next = [...trimmed, JSON.parse(JSON.stringify(latest))];
          if (next.length > MAX_HISTORY) next.shift();
          setHistoryIndex(next.length - 1);
          return next;
        });
      }
      transactionStartRef.current = null;
    }
    setSnapLines([]);
  }, [historyIndex]);

  const currentSpread = doc.spreads[currentSpreadIndex];

  const getPage = useCallback(
    (pageIndex: number): EditorPage | undefined => {
      return currentSpread?.pages[pageIndex];
    },
    [currentSpread],
  );

  const getSelectedFrame = useCallback((): EditorFrame | undefined => {
    if (!selectedFrameId) return undefined;
    return framesOfScope(currentSpread, selectedPageIndex)?.find((f) => f.id === selectedFrameId);
  }, [selectedFrameId, selectedPageIndex, currentSpread]);

  // ── Actions ──

  const setCurrentSpread = useCallback(
    (index: number) => {
      setCurrentSpreadIndex(Math.max(0, Math.min(doc.spreads.length - 1, index)));
      setSelectedFrameId(null);
      setSelectedFrames([]);
    },
    [doc.spreads.length],
  );

  // selectFrame: plain click replaces the selection with a single frame;
  // additive (Cmd/Ctrl/Shift+click) toggles the frame in the multi-selection.
  // The primary selection (selectedFrameId/selectedPageIndex) always tracks
  // the most recently clicked frame so existing single-frame UI keeps working.
  const selectFrame = useCallback(
    (frameId: string | null, pageIndex = 0, additive = false) => {
      if (!frameId) {
        setSelectedFrameId(null);
        setSelectedFrames([]);
        return;
      }
      if (!additive) {
        setSelectedFrameId(frameId);
        setSelectedPageIndex(pageIndex);
        setSelectedFrames([{ frameId, pageIndex }]);
        return;
      }
      const exists = selectedFrames.some((f) => f.frameId === frameId && f.pageIndex === pageIndex);
      const next = exists
        ? selectedFrames.filter((f) => !(f.frameId === frameId && f.pageIndex === pageIndex))
        : [...selectedFrames, { frameId, pageIndex }];
      setSelectedFrames(next);
      if (!exists) {
        setSelectedFrameId(frameId);
        setSelectedPageIndex(pageIndex);
      } else if (selectedFrameId === frameId && selectedPageIndex === pageIndex) {
        // Primary was toggled off — hand primary to the last remaining frame
        const last = next[next.length - 1];
        if (last) {
          setSelectedFrameId(last.frameId);
          setSelectedPageIndex(last.pageIndex);
        } else {
          setSelectedFrameId(null);
        }
      }
    },
    [selectedFrames, selectedFrameId, selectedPageIndex],
  );

  // Helper: mutate doc immutably without pushing history (for drag operations)
  const mutateDoc = useCallback((fn: (draft: EditorDoc) => void) => {
    setDoc((prev) => {
      const next = JSON.parse(JSON.stringify(prev)) as EditorDoc;
      fn(next);
      return next;
    });
  }, []);

  // Helper: mutate doc AND push history (for discrete actions)
  const mutateDocWithHistory = useCallback(
    (fn: (draft: EditorDoc) => void) => {
      setDoc((prev) => {
        const next = JSON.parse(JSON.stringify(prev)) as EditorDoc;
        fn(next);
        pushHistory(next);
        return next;
      });
    },
    [pushHistory],
  );

  // Whole-doc replacement with a history entry — for discrete actions that
  // construct the next doc directly instead of mutating a draft.
  const setDocWithHistory = useCallback(
    (newDoc: EditorDoc) => {
      setDoc(newDoc);
      pushHistory(newDoc);
    },
    [pushHistory],
  );

  const addFrame = useCallback(
    (pageIndex: number, frame: Omit<EditorFrame, 'id'>): string => {
      const id = `frame-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mutateDocWithHistory((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        const page = spread.pages[pageIndex];
        if (!page) return;
        const maxZ = Math.max(0, ...page.frames.map((f) => f.zIndex));
        page.frames.push({ ...frame, id, zIndex: maxZ + 1 });
      });
      return id;
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const updateFrame = useCallback(
    (pageIndex: number, frameId: string, updates: Partial<EditorFrame>) => {
      mutateDocWithHistory((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        const frame = frames?.find((f) => f.id === frameId);
        if (!frame) return;
        Object.assign(frame, updates);
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  // Live update WITHOUT history push — for continuous edits (inline text
  // typing). Wrap with beginTransaction/endTransaction so the whole edit
  // becomes a single undo step.
  const updateFrameLive = useCallback(
    (pageIndex: number, frameId: string, updates: Partial<EditorFrame>) => {
      mutateDoc((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        const frame = frames?.find((f) => f.id === frameId);
        if (!frame) return;
        Object.assign(frame, updates);
      });
    },
    [currentSpreadIndex, mutateDoc],
  );

  const removeFrame = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        if (pageIndex === SPREAD_FRAME_PAGE_INDEX) {
          spread.frames = (spread.frames ?? []).filter((f) => f.id !== frameId);
        } else {
          const page = spread.pages[pageIndex];
          if (page) page.frames = page.frames.filter((f) => f.id !== frameId);
        }
      });
      if (selectedFrameId === frameId) setSelectedFrameId(null);
      setSelectedFrames((prev) =>
        prev.filter((f) => !(f.frameId === frameId && f.pageIndex === pageIndex)),
      );
    },
    [currentSpreadIndex, selectedFrameId, mutateDocWithHistory],
  );

  // removeFrames: multi-selection delete as ONE history entry. After removal
  // the selection is cleared (primary included) so no dangling refs remain.
  const removeFrames = useCallback(
    (refs: FrameRef[]) => {
      if (!refs.length) return;
      mutateDocWithHistory((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        for (const r of refs) {
          if (r.pageIndex === SPREAD_FRAME_PAGE_INDEX) {
            spread.frames = (spread.frames ?? []).filter((f) => f.id !== r.frameId);
          } else {
            const page = spread.pages[r.pageIndex];
            if (page) page.frames = page.frames.filter((f) => f.id !== r.frameId);
          }
        }
      });
      setSelectedFrameId(null);
      setSelectedFrames([]);
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  // setFramePosition: absolute positioning — used during drag.
  // Canvas calculates target from drag origin + total mouse offset.
  // Snapping is applied to the absolute position (no accumulation errors).
  const setFramePosition = useCallback(
    (pageIndex: number, frameId: string, targetX: number, targetY: number) => {
      const lines: SnapLine[] = [];
      mutateDoc((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        // Spread scope: geometry is already in spread coordinates — clamp to
        // the full spread width, snap against spread-wide targets. (The
        // canvas routes all live moves through dragSelection; this is the
        // absolute-position fallback.)
        if (pageIndex === SPREAD_FRAME_PAGE_INDEX) {
          const frame = spread.frames?.find((f) => f.id === frameId);
          if (!frame) return;
          const spreadW = spreadWidthOf(spread, next.pageWidth, next.spineWidth);
          const SNAP = 8;
          const xTargets = [0, spreadW / 2, spreadW];
          const yTargets = [0, next.pageHeight / 2, next.pageHeight];
          for (const other of spread.frames ?? []) {
            if (other.id === frameId) continue;
            xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
            yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
          }
          let newX = targetX;
          let newY = targetY;
          let bestX: { d: number; line: number } | null = null;
          let bestY: { d: number; line: number } | null = null;
          for (const t of xTargets) {
            for (const edge of [newX, newX + frame.width / 2, newX + frame.width]) {
              const d = t - edge;
              if (Math.abs(d) < SNAP && (!bestX || Math.abs(d) < Math.abs(bestX.d))) {
                bestX = { d, line: t };
              }
            }
          }
          for (const t of yTargets) {
            for (const edge of [newY, newY + frame.height / 2, newY + frame.height]) {
              const d = t - edge;
              if (Math.abs(d) < SNAP && (!bestY || Math.abs(d) < Math.abs(bestY.d))) {
                bestY = { d, line: t };
              }
            }
          }
          if (bestX) {
            newX += bestX.d;
            // Render the guide on every page the line crosses (spread-wide
            // alignment shows on both pages) — same as dragSelection.
            const offsets: number[] = [];
            let acc = 0;
            for (const p of spread.pages) {
              offsets.push(acc);
              acc += panelWidthOf(p, next.pageWidth, next.spineWidth);
            }
            spread.pages.forEach((p, i) => {
              const w = panelWidthOf(p, next.pageWidth, next.spineWidth);
              const local = bestX!.line - offsets[i];
              if (local >= -0.01 && local <= w + 0.01) {
                lines.push({ orientation: 'vertical', position: local, pageIndex: i });
              }
            });
          }
          if (bestY) {
            newY += bestY.d;
            spread.pages.forEach((_p, i) => {
              lines.push({ orientation: 'horizontal', position: bestY!.line, pageIndex: i });
            });
          }
          frame.x = Math.max(0, Math.min(spreadW - frame.width, newX));
          frame.y = Math.max(0, Math.min(next.pageHeight - frame.height, newY));
          return;
        }
        const page = spread.pages[pageIndex];
        if (!page) return;
        const frame = page.frames.find((f) => f.id === frameId);
        if (!frame) return;

        let newX = targetX;
        let newY = targetY;

        const SNAP_THRESHOLD = 8; // points
        const pageW = next.pageWidth;
        const pageH = next.pageHeight;

        // Collect snap targets
        const xTargets: number[] = [0, pageW / 2, pageW];
        const yTargets: number[] = [0, pageH / 2, pageH];

        for (const other of page.frames) {
          if (other.id === frameId) continue;
          xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
          yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
        }

        // Snap X
        const frameCenterX = newX + frame.width / 2;
        const frameRightX = newX + frame.width;
        let bestXSnap: { delta: number; line: number } | null = null;

        for (const target of xTargets) {
          for (const edgePos of [newX, frameCenterX, frameRightX]) {
            const d = target - edgePos;
            if (
              Math.abs(d) < SNAP_THRESHOLD &&
              (!bestXSnap || Math.abs(d) < Math.abs(bestXSnap.delta))
            ) {
              bestXSnap = { delta: d, line: target };
            }
          }
        }

        // Snap Y
        const frameCenterY = newY + frame.height / 2;
        const frameBottomY = newY + frame.height;
        let bestYSnap: { delta: number; line: number } | null = null;

        for (const target of yTargets) {
          for (const [edgePos] of [[newY], [frameCenterY], [frameBottomY]] as [number][]) {
            const d = target - edgePos;
            if (
              Math.abs(d) < SNAP_THRESHOLD &&
              (!bestYSnap || Math.abs(d) < Math.abs(bestYSnap.delta))
            ) {
              bestYSnap = { delta: d, line: target };
            }
          }
        }

        if (bestXSnap) {
          newX += bestXSnap.delta;
          lines.push({ orientation: 'vertical', position: bestXSnap.line, pageIndex });
        } else if (snapToGrid) {
          newX = Math.round(newX / gridSize) * gridSize;
        }

        if (bestYSnap) {
          newY += bestYSnap.delta;
          lines.push({ orientation: 'horizontal', position: bestYSnap.line, pageIndex });
        } else if (snapToGrid) {
          newY = Math.round(newY / gridSize) * gridSize;
        }

        newX = Math.max(0, Math.min(pageW - frame.width, newX));
        newY = Math.max(0, Math.min(pageH - frame.height, newY));

        frame.x = newX;
        frame.y = newY;
      });
      setSnapLines(lines);
    },
    [currentSpreadIndex, snapToGrid, gridSize, mutateDoc],
  );

  // dragSelection: move the whole multi-selection by a total mouse delta.
  // Snapping works on the selection's UNION bounding box (in spread
  // coordinates) against targets from BOTH pages of the spread:
  //  - page outer edges, page centers, and the gutter (spread center),
  //  - every other frame's left/center/right + top/center/bottom edges,
  //  - equal-gap midpoints: the union center snaps to the midpoint between
  //    any two adjacent vertical (or horizontal) edges, which makes the gaps
  //    on both sides equal (rows, columns, and gaps to page edges).
  // The winning snap delta is applied to every selected frame equally, so
  // relative positions inside the selection never change. Each frame is
  // clamped into its own page afterwards.
  const dragSelection = useCallback(
    (origin: (FrameRef & { x: number; y: number })[], dx: number, dy: number) => {
      const lines: SnapLine[] = [];
      mutateDoc((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread || !origin.length) return;
        const pageW = next.pageWidth;
        const pageH = next.pageHeight;

        // Panel geometry in spread coordinates (cover spreads include the
        // spine panel, which is narrower than a page).
        const panelWidth = (p: EditorPage) => (p.number === -1 ? next.spineWidth || 20 : pageW);
        const offsets: number[] = [];
        let acc = 0;
        for (const p of spread.pages) {
          offsets.push(acc);
          acc += panelWidth(p);
        }

        // Resolve moving frames against the live doc. Search ALL pages: a
        // frame that crossed the gutter mid-drag now lives on the other page
        // (its origin ref still points at the old page). Position math below
        // always uses the ORIGIN page offset + origin x (absolute spread
        // coords), so re-homing mid-drag does not disturb the drag.
        // Spread-scope origins (pageIndex -1) resolve in spread.frames and
        // their x is already an absolute spread coordinate (offset 0).
        const off = (pi: number) => (pi === SPREAD_FRAME_PAGE_INDEX ? 0 : offsets[pi]);
        const moving: {
          o: FrameRef & { x: number; y: number };
          f: EditorFrame;
          curPage: number;
        }[] = [];
        origin.forEach((o) => {
          if (o.pageIndex === SPREAD_FRAME_PAGE_INDEX) {
            const f = spread.frames?.find((fr) => fr.id === o.frameId);
            if (f) moving.push({ o, f, curPage: SPREAD_FRAME_PAGE_INDEX });
            return;
          }
          for (let i = 0; i < spread.pages.length; i++) {
            const f = spread.pages[i].frames.find((fr) => fr.id === o.frameId);
            if (f) {
              moving.push({ o, f, curPage: i });
              break;
            }
          }
        });
        if (!moving.length) return;
        const movingIds = new Set(moving.map((m) => m.o.frameId));

        // Union bbox at the target position, in spread coordinates
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        for (const m of moving) {
          const sx = off(m.o.pageIndex) + m.o.x + dx;
          const sy = m.o.y + dy;
          minX = Math.min(minX, sx);
          maxX = Math.max(maxX, sx + m.f.width);
          minY = Math.min(minY, sy);
          maxY = Math.max(maxY, sy + m.f.height);
        }
        const unionW = maxX - minX;
        const unionH = maxY - minY;
        const centerX = minX + unionW / 2;
        const centerY = minY + unionH / 2;

        // Snap targets in spread coordinates
        const xTargets: number[] = [];
        const yTargets: number[] = [0, pageH / 2, pageH];
        const xEdges: number[] = []; // for equal-gap midpoints
        const yEdges: number[] = [];
        spread.pages.forEach((p, i) => {
          const w = panelWidth(p);
          xTargets.push(offsets[i], offsets[i] + w / 2, offsets[i] + w);
          xEdges.push(offsets[i], offsets[i] + w);
          yEdges.push(0, pageH);
          for (const f of p.frames) {
            if (movingIds.has(f.id)) continue;
            const fx = offsets[i] + f.x;
            xTargets.push(fx, fx + f.width / 2, fx + f.width);
            xEdges.push(fx, fx + f.width);
            yTargets.push(f.y, f.y + f.height / 2, f.y + f.height);
            yEdges.push(f.y, f.y + f.height);
          }
        });
        // Spread-level frames are snap targets too (offset 0 — their
        // geometry is already in spread coordinates).
        for (const f of spread.frames ?? []) {
          if (movingIds.has(f.id)) continue;
          xTargets.push(f.x, f.x + f.width / 2, f.x + f.width);
          xEdges.push(f.x, f.x + f.width);
          yTargets.push(f.y, f.y + f.height / 2, f.y + f.height);
          yEdges.push(f.y, f.y + f.height);
        }

        const SNAP = 8; // pt — same threshold as single-frame dragging
        // Wrapper object (not `let`): TS control-flow analysis cannot track
        // assignments made inside the consider closures below.
        const best: {
          x: { d: number; line: number } | null;
          y: { d: number; line: number } | null;
        } = {
          x: null,
          y: null,
        };
        const considerX = (target: number, edgePos: number) => {
          const d = target - edgePos;
          if (Math.abs(d) <= SNAP && (!best.x || Math.abs(d) < Math.abs(best.x.d))) {
            best.x = { d, line: target };
          }
        };
        const considerY = (target: number, edgePos: number) => {
          const d = target - edgePos;
          if (Math.abs(d) <= SNAP && (!best.y || Math.abs(d) < Math.abs(best.y.d))) {
            best.y = { d, line: target };
          }
        };
        for (const t of xTargets) {
          considerX(t, minX);
          considerX(t, centerX);
          considerX(t, maxX);
        }
        for (const t of yTargets) {
          considerY(t, minY);
          considerY(t, centerY);
          considerY(t, maxY);
        }
        // Equal-gap midpoints between adjacent edges (rows/columns/page edges)
        const uniqSorted = (arr: number[]) =>
          [...new Set(arr.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b);
        const xs = uniqSorted(xEdges);
        for (let i = 0; i + 1 < xs.length; i++) {
          const mid = (xs[i] + xs[i + 1]) / 2;
          // only meaningful when the union actually fits between the edges
          if (unionW <= xs[i + 1] - xs[i] + SNAP) considerX(mid, centerX);
        }
        const ys = uniqSorted(yEdges);
        for (let i = 0; i + 1 < ys.length; i++) {
          const mid = (ys[i] + ys[i + 1]) / 2;
          if (unionH <= ys[i + 1] - ys[i] + SNAP) considerY(mid, centerY);
        }

        const adjDX = best.x
          ? best.x.d
          : snapToGrid
            ? Math.round(minX / gridSize) * gridSize - minX
            : 0;
        const adjDY = best.y
          ? best.y.d
          : snapToGrid
            ? Math.round(minY / gridSize) * gridSize - minY
            : 0;

        // Guide lines: render on every page the line crosses (spread-wide
        // alignment shows on both pages)
        if (best.x) {
          const line = best.x.line;
          spread.pages.forEach((p, i) => {
            const w = panelWidth(p);
            const local = line - offsets[i];
            if (local >= -0.01 && local <= w + 0.01) {
              lines.push({ orientation: 'vertical', position: local, pageIndex: i });
            }
          });
        }
        if (best.y) {
          const line = best.y.line;
          spread.pages.forEach((_p, i) => {
            lines.push({ orientation: 'horizontal', position: line, pageIndex: i });
          });
        }

        // Final delta after snapping
        let fdx = dx + adjDX;
        let fdy = dy + adjDY;

        // Union bounds at ORIGIN (no delta), in spread coordinates
        let oMinX = Infinity,
          oMinY = Infinity,
          oMaxX = -Infinity,
          oMaxY = -Infinity;
        for (const m of moving) {
          const sx = off(m.o.pageIndex) + m.o.x;
          oMinX = Math.min(oMinX, sx);
          oMaxX = Math.max(oMaxX, sx + m.f.width);
          oMinY = Math.min(oMinY, m.o.y);
          oMaxY = Math.max(oMaxY, m.o.y + m.f.height);
        }
        const spreadW =
          offsets[offsets.length - 1] + panelWidth(spread.pages[spread.pages.length - 1]);

        // Union clamp: clamp the DELTA once so the whole selection keeps its
        // shape at the spread borders. Per-frame clamping used to collapse
        // the selection against the page edge (frames piled up, relative
        // positions destroyed) — keep selection stable across re-layouts.
        fdx = Math.max(-oMinX, Math.min(spreadW - oMaxX, fdx));
        fdy = Math.max(-oMinY, Math.min(pageH - oMaxY, fdy));

        // Cross-page moving (content spreads only): during the drag the frame
        // stays on its current page and may overhang the gutter — the canvas
        // unclips the page and lifts the dragged frame above the sibling page
        // while dragging, so it glides across smoothly. Re-homing to the other
        // page happens ONCE on mouse-up in finalizeDrag; mid-drag re-homing
        // unmounted/remounted the frame in the other page's DOM (visible jump
        // + lost focus — keep focus stable across re-layouts).
        const isContentSpread =
          spread.pages.length === 2 && spread.pages.every((p) => p.number !== -1);
        for (const m of moving) {
          // Spread-scope frames live in spread coordinates and never re-home:
          // clamp into the full spread bounds and skip the page logic.
          if (m.curPage === SPREAD_FRAME_PAGE_INDEX) {
            m.f.x = Math.max(0, Math.min(spreadW - m.f.width, m.o.x + fdx));
            m.f.y = Math.max(0, Math.min(pageH - m.f.height, m.o.y + fdy));
            continue;
          }
          const c = m.f.content as any;
          const panoLocked =
            m.f.content.type === 'image' &&
            (c.offsetX !== undefined || c.contentScale !== undefined);
          const spreadX = off(m.o.pageIndex) + m.o.x + fdx;
          const spreadY = m.o.y + fdy;
          if (panoLocked || !isContentSpread) {
            const w = panelWidth(spread.pages[m.curPage]);
            m.f.x = Math.max(0, Math.min(w - m.f.width, m.o.x + fdx));
            m.f.y = Math.max(0, Math.min(pageH - m.f.height, spreadY));
            continue;
          }
          // No clamp and no re-home during the drag: position in spread
          // coordinates relative to the CURRENT page (may overhang the gutter).
          m.f.x = spreadX - offsets[m.curPage];
          m.f.y = spreadY;
        }
      });
      setSnapLines(lines);
    },
    [currentSpreadIndex, snapToGrid, gridSize, mutateDoc],
  );

  // finalizeDrag: on mouse-up, clamp every selected frame into its current
  // page (during the drag a frame may transiently overhang the gutter while
  // crossing). Called by the canvas after a move drag ends.
  const finalizeDrag = useCallback(() => {
    if (!selectedFrames.length) return;
    const movedPage = new Map<string, number>(); // frameId -> new pageIndex
    mutateDoc((next) => {
      const spread = next.spreads[currentSpreadIndex];
      if (!spread) return;
      const pageW = next.pageWidth;
      const pageH = next.pageHeight;
      const panelWidth = (p: EditorPage) => (p.number === -1 ? next.spineWidth || 20 : pageW);
      const offsets: number[] = [];
      let acc = 0;
      for (const p of spread.pages) {
        offsets.push(acc);
        acc += panelWidth(p);
      }
      const isContentSpread =
        spread.pages.length === 2 && spread.pages.every((p) => p.number !== -1);
      const spreadW =
        offsets[offsets.length - 1] + panelWidth(spread.pages[spread.pages.length - 1]);
      for (const r of selectedFrames) {
        // Spread-scope frames never re-home — clamp into the spread bounds.
        if (r.pageIndex === SPREAD_FRAME_PAGE_INDEX) {
          const f = spread.frames?.find((fr) => fr.id === r.frameId);
          if (!f) continue;
          f.x = Math.max(0, Math.min(spreadW - f.width, f.x));
          f.y = Math.max(0, Math.min(pageH - f.height, f.y));
          continue;
        }
        // Find the frame on whichever page it currently lives on.
        let curPage = -1;
        let f: EditorFrame | undefined;
        for (let i = 0; i < spread.pages.length; i++) {
          const found = spread.pages[i].frames.find((fr) => fr.id === r.frameId);
          if (found) {
            curPage = i;
            f = found;
            break;
          }
        }
        if (!f || curPage < 0) continue;
        const c = f.content as any;
        const panoLocked =
          f.content.type === 'image' && (c.offsetX !== undefined || c.contentScale !== undefined);
        // Re-home once, by frame center in spread coordinates (pano halves and
        // cover panels stay page-locked).
        let target = curPage;
        if (isContentSpread && !panoLocked) {
          const centerX = offsets[curPage] + f.x + f.width / 2;
          for (let i = 0; i < spread.pages.length; i++) {
            const w = panelWidth(spread.pages[i]);
            if (centerX >= offsets[i] && centerX < offsets[i] + w) {
              target = i;
              break;
            }
          }
        }
        if (target !== curPage) {
          const from = spread.pages[curPage];
          const to = spread.pages[target];
          from.frames = from.frames.filter((fr) => fr.id !== f.id);
          f.x -= offsets[target] - offsets[curPage]; // re-base into the new page
          to.frames.push(f);
          movedPage.set(f.id, target);
          // Keep photo placement metadata in sync (photo panel state)
          if (f.content.type === 'image') {
            const pid = (f.content as any).photoId;
            for (const col of (next as any).collections ?? []) {
              const ph = (col.photos ?? []).find((p: any) => p.id === pid);
              const pl = ph?.placements?.find((x: any) => x.frameId === f.id);
              if (pl) {
                pl.pageId = to.id;
                pl.pageNumber = to.number;
              }
            }
          }
        }
        const page = spread.pages[target];
        const w = panelWidth(page);
        f.x = Math.max(0, Math.min(w - f.width, f.x));
        f.y = Math.max(0, Math.min(pageH - f.height, f.y));
      }
    });
    // Selection refs must follow frames that crossed the gutter, otherwise
    // the next drag/nudge would look them up on the wrong page.
    if (movedPage.size) {
      setSelectedFrames((prev) =>
        prev.map((r) =>
          movedPage.has(r.frameId) ? { ...r, pageIndex: movedPage.get(r.frameId)! } : r,
        ),
      );
      if (selectedFrameId && movedPage.has(selectedFrameId)) {
        setSelectedPageIndex(movedPage.get(selectedFrameId)!);
      }
    }
  }, [selectedFrames, selectedFrameId, currentSpreadIndex, mutateDoc]);

  // nudgeSelection: keyboard fine-positioning (arrow keys). No snapping —
  // free 1pt (or 10pt with Shift) steps; history coalescing is handled by
  // the caller via beginTransaction/endTransaction. The delta is clamped to
  // the INTERSECTION of all frames' allowed ranges, so the selection keeps
  // its shape at page borders instead of collapsing frame-by-frame.
  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (!selectedFrames.length) return;
      mutateDoc((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        const pageW = next.pageWidth;
        const pageH = next.pageHeight;
        const items: { f: EditorFrame; w: number }[] = [];
        let loX = -Infinity,
          hiX = Infinity,
          loY = -Infinity,
          hiY = Infinity;
        for (const r of selectedFrames) {
          const f = framesOfScope(spread, r.pageIndex)?.find((fr) => fr.id === r.frameId);
          if (!f) continue;
          // Spread scope: bounds are the full spread width, not a page.
          const w =
            r.pageIndex === SPREAD_FRAME_PAGE_INDEX
              ? spreadWidthOf(spread, pageW, next.spineWidth)
              : panelWidthOf(spread.pages[r.pageIndex], pageW, next.spineWidth);
          items.push({ f, w });
          loX = Math.max(loX, -f.x);
          hiX = Math.min(hiX, w - f.width - f.x);
          loY = Math.max(loY, -f.y);
          hiY = Math.min(hiY, pageH - f.height - f.y);
        }
        if (!items.length) return;
        const ddx = Math.max(loX, Math.min(hiX, dx));
        const ddy = Math.max(loY, Math.min(hiY, dy));
        for (const { f } of items) {
          f.x += ddx;
          f.y += ddy;
        }
      });
    },
    [selectedFrames, currentSpreadIndex, mutateDoc],
  );

  // panContent: move the image inside its frame (crop position)
  const panContent = useCallback(
    (pageIndex: number, frameId: string, dx: number, dy: number) => {
      mutateDoc((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame || frame.content.type !== 'image') return;
        const content = frame.content;
        content.offsetX = (content.offsetX ?? 0) + dx;
        content.offsetY = (content.offsetY ?? 0) + dy;
      });
    },
    [currentSpreadIndex, mutateDoc],
  );

  // setContentOffset: absolute position of the image inside its frame (pt)
  const setContentOffset = useCallback(
    (pageIndex: number, frameId: string, x: number, y: number) => {
      mutateDoc((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame || frame.content.type !== 'image') return;
        frame.content.offsetX = x;
        frame.content.offsetY = y;
      });
    },
    [currentSpreadIndex, mutateDoc],
  );

  // setContentAnchor: persist the object-position anchor so the smart default
  // no longer applies once the user has manually adjusted the photo
  const setContentAnchor = useCallback(
    (pageIndex: number, frameId: string, anchorX: number, anchorY: number) => {
      mutateDoc((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame || frame.content.type !== 'image') return;
        frame.content.anchorX = anchorX;
        frame.content.anchorY = anchorY;
      });
    },
    [currentSpreadIndex, mutateDoc],
  );

  // setContentZoom: zoom the image inside its frame
  const setContentZoom = useCallback(
    (pageIndex: number, frameId: string, scale: number) => {
      mutateDoc((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame || frame.content.type !== 'image') return;
        frame.content.contentScale = clampCropScale(scale);
      });
    },
    [currentSpreadIndex, mutateDoc],
  );

  // applyAspectRatio: actually resize the frame to match the ratio
  const applyAspectRatio = useCallback(
    (pageIndex: number, frameId: string, ratio: number | null, preset?: string) => {
      mutateDocWithHistory((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame) return;

        if (ratio === null) {
          frame.constraints = undefined;
          return;
        }

        // Orientation-aware: fixed presets are listed in landscape form (3:2);
        // applying one to a portrait frame yields the portrait equivalent
        // (2:3), so each ratio only needs to be listed once. "Native" keeps
        // the photo's own orientation untouched.
        const effective =
          ratio > 1 && frame.height > frame.width && preset !== 'native' ? 1 / ratio : ratio;
        frame.constraints = { aspectRatio: effective, aspectRatioPreset: preset };

        // Resize the frame to the ratio while keeping its smallest dimension
        // fixed — the frame never shrinks below its current smallest side,
        // the other dimension grows/shrinks to match the ratio. Center is
        // preserved and nothing is clamped to the page, so toggling ratios
        // is fully predictable (no jumps, no shrinking).
        const currentRatio = frame.width / frame.height;
        let reshaped = false;
        if (Math.abs(currentRatio - effective) > 0.01) {
          reshaped = true;
          const m = Math.min(frame.width, frame.height);
          const newW = effective >= 1 ? m * effective : m;
          const newH = effective >= 1 ? m : m / effective;
          frame.x = frame.x + (frame.width - newW) / 2;
          frame.y = frame.y + (frame.height - newH) / 2;
          frame.width = newW;
          frame.height = newH;
        }

        // When the frame was reshaped, reset the photo crop to its default
        // state so it fills the frame again with the default crop
        if (reshaped && frame.content.type === 'image') {
          frame.content.offsetX = 0;
          frame.content.offsetY = 0;
          frame.content.contentScale = 1;
          frame.content.anchorX = undefined;
          frame.content.anchorY = undefined;
        }
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  // resizeFrame: NO history push — used during drag.
  const resizeFrame = useCallback(
    (pageIndex: number, frameId: string, handle: ResizeHandle, dx: number, dy: number) => {
      mutateDoc((next) => {
        const spread = next.spreads[currentSpreadIndex];
        const frame = framesOfScope(spread, pageIndex)?.find((f) => f.id === frameId);
        if (!frame || !spread) return;
        // Spread scope clamps against the full spread width, not a page.
        const scopeW =
          pageIndex === SPREAD_FRAME_PAGE_INDEX
            ? spreadWidthOf(spread, next.pageWidth, next.spineWidth)
            : next.pageWidth;

        const minSize = 20;
        let { x, y, width, height } = frame;

        switch (handle) {
          case 'nw':
            x += dx;
            y += dy;
            width -= dx;
            height -= dy;
            break;
          case 'n':
            y += dy;
            height -= dy;
            break;
          case 'ne':
            y += dy;
            width += dx;
            height -= dy;
            break;
          case 'e':
            width += dx;
            break;
          case 'se':
            width += dx;
            height += dy;
            break;
          case 's':
            height += dy;
            break;
          case 'sw':
            x += dx;
            width -= dx;
            height += dy;
            break;
          case 'w':
            x += dx;
            width -= dx;
            break;
        }

        // Aspect ratio lock
        if (frame.constraints?.aspectRatio) {
          const ratio = frame.constraints.aspectRatio;
          if (handle === 'e' || handle === 'w') {
            height = width / ratio;
          } else if (handle === 'n' || handle === 's') {
            width = height * ratio;
          } else {
            const newHeightFromWidth = width / ratio;
            const newWidthFromHeight = height * ratio;
            if (Math.abs(width - frame.width) > Math.abs(height - frame.height)) {
              height = newHeightFromWidth;
            } else {
              width = newWidthFromHeight;
            }
          }
          if (handle === 'nw' || handle === 'w' || handle === 'sw') {
            x = frame.x + frame.width - width;
          }
          if (handle === 'nw' || handle === 'n' || handle === 'ne') {
            y = frame.y + frame.height - height;
          }
        }

        width = Math.max(minSize, width);
        height = Math.max(minSize, height);

        if (snapToGrid) {
          width = Math.round(width / gridSize) * gridSize;
          height = Math.round(height / gridSize) * gridSize;
          x = Math.round(x / gridSize) * gridSize;
          y = Math.round(y / gridSize) * gridSize;
        }

        x = Math.max(0, x);
        y = Math.max(0, y);
        width = Math.min(scopeW - x, width);
        height = Math.min(next.pageHeight - y, height);

        frame.x = x;
        frame.y = y;
        frame.width = width;
        frame.height = height;
      });
    },
    [currentSpreadIndex, snapToGrid, gridSize, mutateDoc],
  );

  // resizeFrameAbsolute: handles resize with all logic in one place.
  // Takes the handle, original geometry, and total mouse delta.
  // Aspect ratio lock, position adjustment, smart snapping all applied atomically.
  const resizeFrameAbsolute = useCallback(
    (
      pageIndex: number,
      frameId: string,
      handle: ResizeHandle,
      originX: number,
      originY: number,
      originW: number,
      originH: number,
      totalDx: number,
      totalDy: number,
    ) => {
      const lines: SnapLine[] = [];
      mutateDoc((next) => {
        const spread = next.spreads[currentSpreadIndex];
        const frame = framesOfScope(spread, pageIndex)?.find((f) => f.id === frameId);
        if (!frame || !spread) return;
        // Spread scope: origin geometry is in spread coordinates and the
        // frame clamps against the full spread width, not a page width.
        const isSpreadScope = pageIndex === SPREAD_FRAME_PAGE_INDEX;
        const pageW = isSpreadScope
          ? spreadWidthOf(spread, next.pageWidth, next.spineWidth)
          : next.pageWidth;
        const pageH = next.pageHeight;
        // Panel offsets in spread coordinates (spread scope only) — snap
        // targets and guide lines are collected/ rendered spread-wide.
        const offsets: number[] = [];
        if (isSpreadScope) {
          let acc = 0;
          for (const p of spread.pages) {
            offsets.push(acc);
            acc += panelWidthOf(p, next.pageWidth, next.spineWidth);
          }
        }
        // A spread-coordinate guide line renders on every page it crosses
        // (vertical) or on all pages (horizontal) — same as dragSelection.
        const pushLine = (orientation: 'vertical' | 'horizontal', position: number) => {
          if (!isSpreadScope) {
            lines.push({ orientation, position, pageIndex });
            return;
          }
          spread.pages.forEach((p, i) => {
            if (orientation === 'horizontal') {
              lines.push({ orientation, position, pageIndex: i });
              return;
            }
            const w = panelWidthOf(p, next.pageWidth, next.spineWidth);
            const local = position - offsets[i];
            if (local >= -0.01 && local <= w + 0.01) {
              lines.push({ orientation, position: local, pageIndex: i });
            }
          });
        };

        const minSize = 20;
        const SNAP_THRESHOLD = 8;

        // Step 1: Calculate raw new geometry from handle + delta
        let x = originX;
        let y = originY;
        let w = originW;
        let h = originH;

        switch (handle) {
          case 'nw':
            x = originX + totalDx;
            y = originY + totalDy;
            w = originW - totalDx;
            h = originH - totalDy;
            break;
          case 'n':
            y = originY + totalDy;
            h = originH - totalDy;
            break;
          case 'ne':
            y = originY + totalDy;
            w = originW + totalDx;
            h = originH - totalDy;
            break;
          case 'e':
            w = originW + totalDx;
            break;
          case 'se':
            w = originW + totalDx;
            h = originH + totalDy;
            break;
          case 's':
            h = originH + totalDy;
            break;
          case 'sw':
            x = originX + totalDx;
            w = originW - totalDx;
            h = originH + totalDy;
            break;
          case 'w':
            x = originX + totalDx;
            w = originW - totalDx;
            break;
        }

        // Step 2: Apply aspect ratio lock — adjust dimensions AND position together
        if (frame.constraints?.aspectRatio) {
          const ratio = frame.constraints.aspectRatio;

          if (handle === 'e' || handle === 'w') {
            h = w / ratio;
            y = originY + (originH - h) / 2;
            if (handle === 'w') x = originX + originW - w;
          } else if (handle === 'n' || handle === 's') {
            w = h * ratio;
            x = originX + (originW - w) / 2;
            if (handle === 'n') y = originY + originH - h;
          } else {
            const dw = Math.abs(w - originW);
            const dh = Math.abs(h - originH);
            if (dw >= dh) {
              h = w / ratio;
            } else {
              w = h * ratio;
            }
            if (handle === 'nw') {
              x = originX + originW - w;
              y = originY + originH - h;
            }
            if (handle === 'ne') {
              y = originY + originH - h;
            }
            if (handle === 'sw') {
              x = originX + originW - w;
            }
          }
        } else {
          if (handle === 'nw' || handle === 'w' || handle === 'sw') {
            x = originX + originW - w;
          }
          if (handle === 'nw' || handle === 'n' || handle === 'ne') {
            y = originY + originH - h;
          }
        }

        // Step 2.5: Smart snapping — snap moving edges to targets
        // Collect snap targets from page edges, center, and other frames.
        // Spread scope: targets are collected in SPREAD coordinates (panel
        // edges/centers + every frame of the spread, page frames offset by
        // their panel origin).
        const xTargets: number[] = [0, pageW / 2, pageW];
        const yTargets: number[] = [0, pageH / 2, pageH];
        if (isSpreadScope) {
          spread.pages.forEach((p, i) => {
            const pw = panelWidthOf(p, next.pageWidth, next.spineWidth);
            xTargets.push(offsets[i], offsets[i] + pw / 2, offsets[i] + pw);
            for (const other of p.frames) {
              if (other.id === frameId) continue;
              const fx = offsets[i] + other.x;
              xTargets.push(fx, fx + other.width / 2, fx + other.width);
              yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
            }
          });
          for (const other of spread.frames ?? []) {
            if (other.id === frameId) continue;
            xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
            yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
          }
        } else {
          for (const other of spread.pages[pageIndex].frames) {
            if (other.id === frameId) continue;
            xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
            yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
          }
        }

        // Determine which edges are moving based on handle
        const movesLeft = handle === 'nw' || handle === 'w' || handle === 'sw';
        const movesRight = handle === 'ne' || handle === 'e' || handle === 'se';
        const movesTop = handle === 'nw' || handle === 'n' || handle === 'ne';
        const movesBottom = handle === 'sw' || handle === 's' || handle === 'se';

        // Snap X axis
        if (movesLeft || movesRight) {
          const movingEdgeX = movesLeft ? x : x + w;
          let bestSnap: { delta: number; line: number } | null = null;
          for (const target of xTargets) {
            const d = target - movingEdgeX;
            if (
              Math.abs(d) < SNAP_THRESHOLD &&
              (!bestSnap || Math.abs(d) < Math.abs(bestSnap.delta))
            ) {
              bestSnap = { delta: d, line: target };
            }
          }
          if (bestSnap) {
            if (movesLeft) {
              x += bestSnap.delta;
              w -= bestSnap.delta;
            } else {
              w += bestSnap.delta;
            }
            pushLine('vertical', bestSnap.line);
          } else if (snapToGrid) {
            // Grid snap on the moving edge
            if (movesLeft) {
              const snappedX = Math.round(x / gridSize) * gridSize;
              w += x - snappedX;
              x = snappedX;
            } else {
              const rightEdge = x + w;
              const snappedRight = Math.round(rightEdge / gridSize) * gridSize;
              w = snappedRight - x;
            }
          }
        }

        // Snap Y axis
        if (movesTop || movesBottom) {
          const movingEdgeY = movesTop ? y : y + h;
          let bestSnap: { delta: number; line: number } | null = null;
          for (const target of yTargets) {
            const d = target - movingEdgeY;
            if (
              Math.abs(d) < SNAP_THRESHOLD &&
              (!bestSnap || Math.abs(d) < Math.abs(bestSnap.delta))
            ) {
              bestSnap = { delta: d, line: target };
            }
          }
          if (bestSnap) {
            if (movesTop) {
              y += bestSnap.delta;
              h -= bestSnap.delta;
            } else {
              h += bestSnap.delta;
            }
            pushLine('horizontal', bestSnap.line);
          } else if (snapToGrid) {
            if (movesTop) {
              const snappedY = Math.round(y / gridSize) * gridSize;
              h += y - snappedY;
              y = snappedY;
            } else {
              const bottomEdge = y + h;
              const snappedBottom = Math.round(bottomEdge / gridSize) * gridSize;
              h = snappedBottom - y;
            }
          }
        }

        // Step 3: Minimum size
        w = Math.max(minSize, w);
        h = Math.max(minSize, h);

        // Step 4: Constrain to the scope (page panel, or full spread width
        // for spread-level frames)
        w = Math.min(w, pageW);
        h = Math.min(h, pageH);
        x = Math.max(0, Math.min(pageW - w, x));
        y = Math.max(0, Math.min(pageH - h, y));

        frame.x = x;
        frame.y = y;
        frame.width = w;
        frame.height = h;
      });
      setSnapLines(lines);
    },
    [currentSpreadIndex, snapToGrid, gridSize, mutateDoc],
  );

  // addSpread: insert a new blank spread after the given index.
  // Never inserts before the mandatory cover spread.
  const addSpread = useCallback(
    (afterIndex?: number) => {
      const minInsert = doc.spreads[0]?.type === 'cover' ? 1 : 0;
      const insertAt = Math.max(
        minInsert,
        afterIndex !== undefined ? afterIndex + 1 : doc.spreads.length,
      );
      mutateDocWithHistory((next) => {
        const pageCount = next.facingPages ? 2 : 1;
        const startNum =
          next.spreads
            .slice(0, insertAt)
            .reduce((n, s) => n + (s.type === 'cover' ? 0 : s.pages.length), 0) + 1;
        const pages: EditorPage[] = Array.from({ length: pageCount }, (_, i) => ({
          id: `page-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
          number: startNum + i,
          frames: [],
        }));
        next.spreads.splice(insertAt, 0, {
          id: `spread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          pages,
        });
        renumberContentPages(next);
      });
      // Navigate to the new spread
      setCurrentSpreadIndex(insertAt);
    },
    [mutateDocWithHistory, doc.spreads],
  );

  // removeSpread: remove a spread by index. The cover spread is mandatory and
  // can never be removed; at least one content spread must remain.
  const removeSpread = useCallback(
    (index: number) => {
      const spread = doc.spreads[index];
      if (!spread || spread.type === 'cover') return;
      const contentSpreads = doc.spreads.filter((s) => s.type !== 'cover').length;
      if (contentSpreads <= 1) return;
      mutateDocWithHistory((next) => {
        next.spreads.splice(index, 1);
        renumberContentPages(next);
      });
      if (currentSpreadIndex >= index) {
        setCurrentSpreadIndex(Math.max(0, currentSpreadIndex - 1));
      }
      setSelectedFrameId(null);
      setSelectedFrames([]);
    },
    [doc.spreads, currentSpreadIndex, mutateDocWithHistory],
  );

  // autoFillPage: place unused photos using varied layout templates.
  // Cycles through different templates for visual variety across pages.
  const autoFillPage = useCallback(
    (pageIndex: number, templateId?: string): PlacementResult => {
      let lastPlacementResult: PlacementResult = { placed: 0, skippedLowDpi: 0 };
      mutateDocWithHistory((next) => {
        const page = next.spreads[currentSpreadIndex]?.pages[pageIndex];
        if (!page) return;

        // Find unused photos
        const usedPhotoIds = placedPhotoIds(next);
        const unusedPhotos = photos.filter((p) => !usedPhotoIds.has(p.id));
        if (unusedPhotos.length === 0) return;

        const pageW = next.pageWidth;
        const pageH = next.pageHeight;

        // Pick a layout template — use specified one or cycle through variety
        const count = Math.min(unusedPhotos.length, 12);
        const template = templateId
          ? getNextTemplate(count) // Will be replaced by direct lookup
          : getNextTemplate(count);
        if (!template) return;

        const maxZ = Math.max(0, ...page.frames.map((f) => f.zIndex));

        // Orientation-aware slot assignment + DPI guard (shared core helpers —
        // identical logic to the MCP layout tools).
        const batch = unusedPhotos.slice(0, Math.min(count, template.slots.length));
        const assignment = assignPhotosToSlots(batch, template.slots, pageW, pageH);
        let placed = 0;
        let skippedLowDpi = 0;
        for (const { photo, slot } of assignment) {
          const dpi = dpiForSlot(photo, slot, pageW, pageH);
          if (dpi !== null && dpi < MIN_PLACEMENT_DPI) {
            skippedLowDpi++;
            console.warn(
              `Skipped "${photo.filename}": would print at ~${Math.round(dpi)} dpi in this slot (target ${MIN_PLACEMENT_DPI})`,
            );
            continue;
          }
          page.frames.push({
            id: `frame-${Date.now()}-${placed}-${Math.random().toString(36).slice(2, 8)}`,
            type: 'image',
            x: slot.x * pageW,
            y: slot.y * pageH,
            width: slot.width * pageW,
            height: slot.height * pageH,
            rotation: 0,
            zIndex: maxZ + placed + 1,
            content: {
              type: 'image',
              photoId: photo.id,
              fit: 'fill',
            },
            constraints: {
              aspectRatio: photo.aspectRatio,
              aspectRatioPreset: 'native',
            },
          });
          placed++;
        }
        lastPlacementResult = { placed, skippedLowDpi };
      });
      return lastPlacementResult;
    },
    [currentSpreadIndex, photos, mutateDocWithHistory],
  );

  // applyLayoutTemplate: apply a specific layout template to the current page,
  // placing unused photos into the template slots.
  const applyLayoutTemplate = useCallback(
    (pageIndex: number, template: LayoutTemplate): PlacementResult => {
      let lastPlacementResult: PlacementResult = { placed: 0, skippedLowDpi: 0 };
      mutateDocWithHistory((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;

        // Find unused photos
        const usedPhotoIds = placedPhotoIds(next);
        const unusedPhotos = photos.filter((p) => !usedPhotoIds.has(p.id));
        if (unusedPhotos.length === 0) return;

        const pageW = next.pageWidth;
        const pageH = next.pageHeight;

        // Spread-frame templates (Spread.frames model): ONE continuous frame
        // across the gutter, landing in spread.frames (spread coordinates) —
        // mirrors core's fillSpread: slots are normalized to the FULL spread
        // width, so the shared helpers take spreadWidth where they would
        // take pageWidth. Gap presets don't apply (page-aspect scaling is
        // meaningless against spread-width normalization).
        if (template.spreadFrames) {
          const spreadW = spreadWidthOf(spread, pageW, next.spineWidth);
          const slots = template.spreadFrames;
          const batch = unusedPhotos.slice(0, slots.length);
          const assignment = assignPhotosToSlots(batch, slots, spreadW, pageH);
          const rects = spreadSlotsToFrames(
            assignment.map((a) => a.slot),
            spreadW,
            pageH,
          );
          const maxZ = Math.max(0, ...(spread.frames ?? []).map((f) => f.zIndex));
          let placed = 0;
          let skippedLowDpi = 0;
          assignment.forEach(({ photo, slot }, i) => {
            const dpi = dpiForSlot(photo, slot, spreadW, pageH);
            if (dpi !== null && dpi < MIN_PLACEMENT_DPI) {
              skippedLowDpi++;
              console.warn(
                `Skipped "${photo.filename}": would print at ~${Math.round(dpi)} dpi in the spread frame (target ${MIN_PLACEMENT_DPI})`,
              );
              return;
            }
            const rect = rects[i];
            spread.frames = [
              ...(spread.frames ?? []),
              {
                id: `frame-${Date.now()}-${placed}-${Math.random().toString(36).slice(2, 8)}`,
                type: 'image',
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                rotation: 0,
                zIndex: maxZ + placed + 1,
                content: { type: 'image', photoId: photo.id, fit: 'fill' },
                constraints: {
                  aspectRatio: photo.aspectRatio,
                  aspectRatioPreset: 'native',
                },
              },
            ];
            placed++;
          });
          lastPlacementResult = { placed, skippedLowDpi };
          return;
        }

        // Spread-level templates fill BOTH facing pages (per-page slots);
        // page templates fill only the requested page. Photos flow in order
        // across the targets.
        const targets: { page: (typeof spread.pages)[number]; slots: LayoutSlot[] }[] =
          template.pages
            ? spread.pages.map((p, i) => ({ page: p, slots: template.pages![i] ?? [] }))
            : [{ page: spread.pages[pageIndex], slots: template.slots }];

        let offset = 0;
        let placed = 0;
        let skippedLowDpi = 0;
        for (const { page, slots } of targets) {
          if (!page || slots.length === 0) continue;
          const maxZ = Math.max(0, ...page.frames.map((f) => f.zIndex));
          const batch = unusedPhotos.slice(offset, offset + slots.length);
          offset += slots.length;

          // Orientation-aware slot assignment + DPI guard (shared core
          // helpers — identical logic to the MCP layout tools).
          const assignment = assignPhotosToSlots(batch, slots, pageW, pageH);
          for (const { photo, slot } of assignment) {
            const dpi = dpiForSlot(photo, slot, pageW, pageH);
            if (dpi !== null && dpi < MIN_PLACEMENT_DPI) {
              skippedLowDpi++;
              console.warn(
                `Skipped "${photo.filename}": would print at ~${Math.round(dpi)} dpi in this slot (target ${MIN_PLACEMENT_DPI})`,
              );
              continue;
            }
            page.frames.push({
              id: `frame-${Date.now()}-${placed}-${Math.random().toString(36).slice(2, 8)}`,
              type: 'image',
              x: slot.x * pageW,
              y: slot.y * pageH,
              width: slot.width * pageW,
              height: slot.height * pageH,
              rotation: 0,
              zIndex: maxZ + placed + 1,
              content: {
                type: 'image',
                photoId: photo.id,
                fit: 'fill',
              },
              constraints: {
                aspectRatio: photo.aspectRatio,
                aspectRatioPreset: 'native',
              },
            });
            placed++;
          }
        }
        lastPlacementResult = { placed, skippedLowDpi };
      });
      return lastPlacementResult;
    },
    [currentSpreadIndex, photos, mutateDocWithHistory],
  );

  // clearFramePhoto: remove the photo from a frame but keep the frame itself
  const clearFramePhoto = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const frame = framesOfScope(next.spreads[currentSpreadIndex], pageIndex)?.find(
          (f) => f.id === frameId,
        );
        if (!frame || frame.content.type !== 'image') return;
        frame.content = { type: 'image', photoId: '', fit: 'fill' };
        frame.constraints = undefined;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  // addTextFrame: create a new text frame at the given position
  const addTextFrame = useCallback(
    (pageIndex: number, x: number, y: number, width: number, height: number): string => {
      const id = `frame-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mutateDocWithHistory((next) => {
        const page = next.spreads[currentSpreadIndex]?.pages[pageIndex];
        if (!page) return;
        const maxZ = Math.max(0, ...page.frames.map((f) => f.zIndex));
        page.frames.push({
          id,
          type: 'text',
          x,
          y,
          width,
          height,
          rotation: 0,
          zIndex: maxZ + 1,
          content: {
            type: 'text',
            text: '',
            fontSize: 14,
            fontFamily: 'Inter',
            fontWeight: 'normal',
            fontStyle: 'normal',
            textAlign: 'left',
            color: '#1a1a1a',
          },
        });
      });
      return id;
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  // swapFramePhotos: swap the photo content between two frames
  const swapFramePhotos = useCallback(
    (pageIndexA: number, frameIdA: string, pageIndexB: number, frameIdB: string) => {
      if (frameIdA === frameIdB) return;
      mutateDocWithHistory((next) => {
        const spread = next.spreads[currentSpreadIndex];
        if (!spread) return;
        const frameA = spread.pages[pageIndexA]?.frames.find((f) => f.id === frameIdA);
        const frameB = spread.pages[pageIndexB]?.frames.find((f) => f.id === frameIdB);
        if (!frameA || !frameB) return;
        if (frameA.content.type !== 'image' || frameB.content.type !== 'image') return;

        const contentA = frameA.content;
        const constraintsA = frameA.constraints;
        frameA.content = frameB.content;
        frameA.constraints = frameB.constraints;
        frameB.content = contentA;
        frameB.constraints = constraintsA;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const bringToFront = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        if (!frames?.length) return;
        const maxZ = Math.max(...frames.map((f) => f.zIndex));
        const frame = frames.find((f) => f.id === frameId);
        if (frame) frame.zIndex = maxZ + 1;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const sendToBack = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        if (!frames?.length) return;
        const minZ = Math.min(...frames.map((f) => f.zIndex));
        const frame = frames.find((f) => f.id === frameId);
        if (frame) frame.zIndex = minZ - 1;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const bringForward = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        if (!frames?.length) return;
        const sorted = [...frames].sort((a, b) => a.zIndex - b.zIndex);
        const idx = sorted.findIndex((f) => f.id === frameId);
        if (idx < 0 || idx >= sorted.length - 1) return;
        // Swap zIndex with the next frame up
        const current = sorted[idx];
        const above = sorted[idx + 1];
        const tmp = current.zIndex;
        current.zIndex = above.zIndex;
        above.zIndex = tmp;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const sendBackward = useCallback(
    (pageIndex: number, frameId: string) => {
      mutateDocWithHistory((next) => {
        const frames = framesOfScope(next.spreads[currentSpreadIndex], pageIndex);
        if (!frames?.length) return;
        const sorted = [...frames].sort((a, b) => a.zIndex - b.zIndex);
        const idx = sorted.findIndex((f) => f.id === frameId);
        if (idx <= 0) return;
        // Swap zIndex with the previous frame down
        const current = sorted[idx];
        const below = sorted[idx - 1];
        const tmp = current.zIndex;
        current.zIndex = below.zIndex;
        below.zIndex = tmp;
      });
    },
    [currentSpreadIndex, mutateDocWithHistory],
  );

  const toggleGuides = useCallback(() => setShowGuides((v) => !v), []);
  const toggleSnap = useCallback(() => setSnapToGrid((v) => !v), []);

  const undo = useCallback(() => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      setDoc(JSON.parse(JSON.stringify(history[newIndex])));
    }
  }, [history, historyIndex]);

  const redo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      setDoc(JSON.parse(JSON.stringify(history[newIndex])));
    }
  }, [history, historyIndex]);

  const state: EditorState = {
    doc,
    photos,
    currentSpreadIndex,
    selectedFrameId,
    selectedPageIndex,
    selectedFrames,
    zoom,
    panX,
    panY,
    showGuides,
    snapToGrid,
    gridSize,
    canUndo: historyIndex > 0,
    canRedo: historyIndex < history.length - 1,
    snapLines,
  };

  const actions: EditorActions = {
    setDoc,
    setDocWithHistory,
    setCurrentSpread,
    selectFrame,
    addFrame,
    updateFrame,
    updateFrameLive,
    removeFrame,
    removeFrames,
    setFramePosition,
    dragSelection,
    nudgeSelection,
    finalizeDrag,
    resizeFrameAbsolute,
    resizeFrame,
    panContent,
    setContentOffset,
    setContentAnchor,
    setContentZoom,
    applyAspectRatio,
    addSpread,
    removeSpread,
    autoFillPage,
    applyLayoutTemplate,
    clearFramePhoto,
    addTextFrame,
    swapFramePhotos,
    setZoom,
    setPan: (x: number, y: number) => {
      setPanX(x);
      setPanY(y);
    },
    toggleGuides,
    toggleSnap,
    bringToFront,
    sendToBack,
    bringForward,
    sendBackward,
    undo,
    redo,
    beginTransaction,
    endTransaction,
  };

  return { state, actions, currentSpread, getPage, getSelectedFrame };
}
