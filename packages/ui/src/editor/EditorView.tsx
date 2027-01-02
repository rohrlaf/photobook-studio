import { useCallback, useMemo, useState, useEffect, useRef, type ReactNode } from 'react';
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
  FileText,
  FilePlus2,
  FileMinus2,
  Wand2,
  LayoutGrid,
  Type,
  BookmarkPlus,
} from 'lucide-react';
import {
  useEditorState,
  type EditorDoc,
  type EditorPhoto,
  type EditorFrame,
  type EditorSpread,
} from './useEditorState';
import { SPREAD_FRAME_PAGE_INDEX } from './frameScope';
import { EditorCanvas } from './EditorCanvas';
import { PhotoPanel } from './PhotoPanel';
import type { KeyHint } from './keyHint';
import { effectivePrintDpi } from './imageGeometry';
import { PagesPanel } from './PagesPanel';
import { LayoutPicker } from '../components/LayoutPicker';
import { PromptDialog, ConfirmDialog } from '../components/Modal';
import { saveCustomLayout, getCustomLayouts, type LayoutTemplate } from './layouts';
import { resolveImageUrl } from '../lib/tauri';
import { loadSidebarPrefs, saveSidebarPrefs, saveUiPosition } from '../lib/uiState';
import { TooltipButton } from '../components/TooltipButton';
import { SidebarTabToggle, SIDEBAR_TAB_BAR_HEIGHT_PX } from '../components/sidebarChrome';
import { Kbd } from '../components/Kbd';
import { ALT_KEY_LABEL, IS_MAC, MOD_KEY_LABEL } from '../lib/platform';
import type { PinnedFrame, SpreadReview, DocumentResources } from '@photobook/types';
import { buildHash, geometryHash } from '@photobook/core/review';

// ============================================================================
// Props — data comes from the parent App (which loads from Tauri/CLI)
// ============================================================================

interface PhotobookDocLike {
  meta: { title: string };
  page: { width: number; height: number; bleed: number; facingPages: boolean; binding?: string };
  hasCover?: boolean;
  spineWidth?: number;
  /** Style collection — the theme master for text frames (editor resolves
   *  paragraphStyleId/characterStyleId against it; preserved on save via
   *  toAppDoc's ...original spread). */
  resources?: DocumentResources;
  collections: {
    id: string;
    name: string;
    photos: {
      id: string;
      path: string;
      filename: string;
      width: number;
      height: number;
      aspectRatio: number;
      placements: { pageNumber: number; frameId?: string }[];
    }[];
  }[];
  spreads: {
    id: string;
    type?: 'cover' | 'content';
    review?: SpreadReview;
    /** Spread-level frames (spread coordinates) — optional, see Spread.frames */
    frames?: AppFrameLike[];
    pages: {
      id: string;
      number: number;
      frames: {
        id: string;
        type: string;
        x: number;
        y: number;
        width: number;
        height: number;
        rotation?: number;
        zIndex?: number;
        content: any;
        constraints?: any;
      }[];
    }[];
  }[];
}

interface EditorViewProps {
  doc: PhotobookDocLike;
  projectPath: string;
  onSave: (doc: PhotobookDocLike) => void | Promise<void>;
  onImportPhotos: () => void;
  /** Lets the parent register the editor's save handler (top-bar Save button) */
  onRegisterSave?: (fn: (() => void | Promise<void>) | null) => void;
  /** Reports whether the internal doc differs from the last saved state (drives the top-bar Save highlight) */
  onDirtyChange?: (dirty: boolean) => void;
  /** Restored spread/page position (Reload persistence) — clamped by useEditorState */
  initialPosition?: { spreadIndex: number; pageIndex: number };
}

// ============================================================================
// Convert app doc format → editor format
// ============================================================================

type AppFrameLike = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  content: any;
  constraints?: any;
};

function toEditorFrame(f: AppFrameLike): EditorFrame {
  return {
    id: f.id,
    type: f.type as EditorFrame['type'],
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height,
    rotation: f.rotation ?? 0,
    zIndex: f.zIndex ?? 0,
    content: f.content,
    constraints: f.constraints,
  };
}

function toAppFrame(f: EditorFrame): AppFrameLike {
  return {
    id: f.id,
    type: f.type,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height,
    rotation: f.rotation,
    zIndex: f.zIndex,
    content: f.content,
    constraints: f.constraints,
  };
}

function toEditorDoc(doc: PhotobookDocLike): EditorDoc {
  return {
    title: doc.meta.title,
    pageWidth: doc.page.width,
    pageHeight: doc.page.height,
    bleed: doc.page.bleed,
    facingPages: doc.page.facingPages,
    binding: doc.page.binding,
    hasCover: (doc as any).hasCover ?? false,
    spineWidth: (doc as any).spineWidth ?? 0,
    spreads: doc.spreads.map((s) => ({
      id: s.id,
      type: (s as any).type,
      review: s.review,
      frames: s.frames?.map(toEditorFrame),
      pages: s.pages.map((p) => ({
        id: p.id,
        number: p.number,
        frames: p.frames.map(toEditorFrame),
      })),
    })),
  };
}

/**
 * Derive photo placements from the document's frames — frames are the single
 * source of truth (the stored photo.placements arrays go stale when frames
 * are edited in the UI).
 */
function derivePlacements(
  doc: PhotobookDocLike,
): Map<string, { pageNumber: number; pageId?: string; spreadId?: string; frameId?: string }[]> {
  const map = new Map<
    string,
    { pageNumber: number; pageId?: string; spreadId?: string; frameId?: string }[]
  >();
  for (const s of doc.spreads ?? []) {
    for (const p of s.pages ?? []) {
      for (const f of p.frames ?? []) {
        const photoId = (f.content as any)?.photoId;
        if (f.type === 'image' && photoId) {
          const list = map.get(photoId) ?? [];
          list.push({ pageNumber: p.number, pageId: p.id, spreadId: s.id, frameId: f.id });
          map.set(photoId, list);
        }
      }
    }
    // Spread-level frames belong to the spread, not a page — the placement
    // cites the spread's first page so "is this photo used?" queries work.
    for (const f of s.frames ?? []) {
      const photoId = (f.content as any)?.photoId;
      if (f.type === 'image' && photoId) {
        const first = s.pages?.[0];
        const list = map.get(photoId) ?? [];
        list.push({
          pageNumber: first?.number ?? 0,
          pageId: first?.id,
          spreadId: s.id,
          frameId: f.id,
        });
        map.set(photoId, list);
      }
    }
  }
  return map;
}

function toEditorPhotos(doc: PhotobookDocLike, projectPath: string): EditorPhoto[] {
  const placements = derivePlacements(doc);
  return doc.collections.flatMap((c) =>
    c.photos.map((p) => ({
      id: p.id,
      path: p.path,
      filename: p.filename,
      width: p.width,
      height: p.height,
      aspectRatio: p.aspectRatio,
      collectionId: c.id,
      collectionName: c.name,
      placements: placements.get(p.id) ?? [],
      // Prefer generated preview images (smaller decode memory); fall back
      // to the full image when no preview exists yet
      thumbnailUrl: resolveImageUrl((p as any).previewPath ?? p.path, projectPath),
    })),
  );
}

function toAppDoc(editorDoc: EditorDoc, original: PhotobookDocLike): PhotobookDocLike {
  const appDoc: PhotobookDocLike = {
    ...original,
    hasCover: editorDoc.hasCover,
    spineWidth: editorDoc.spineWidth,
    spreads: editorDoc.spreads.map((s, _si) => ({
      id: s.id,
      type: s.type,
      review: s.review,
      ...(s.frames ? { frames: s.frames.map(toAppFrame) } : {}),
      pages: s.pages.map((p, _pi) => {
        return {
          id: p.id,
          number: p.number,
          frames: p.frames.map(toAppFrame),
        };
      }),
    })),
  };
  // Recompute photo placements from frames so the saved document stays
  // consistent with the editor state (frames are the source of truth)
  const placements = derivePlacements(appDoc);
  appDoc.collections = (original.collections ?? []).map((c) => ({
    ...c,
    photos: c.photos.map((p) => ({
      ...p,
      placements: (placements.get(p.id) ?? []).map((pl) => ({
        pageNumber: pl.pageNumber,
        pageId: pl.pageId,
        spreadId: pl.spreadId,
        frameId: pl.frameId,
        photoId: p.id,
      })),
    })),
  }));
  return appDoc;
}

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

/** Arrow-key chips, shared by the status-bar hints. */
const ARROW_KEYS = ['←', '→', '↑', '↓'];

/** One status-bar hint segment: key chip(s) + what they do, e.g. [Tab] next frame. */
function HintKey({ keys, children }: { keys: string[]; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {keys.map((k) => (
        <Kbd key={k}>{k}</Kbd>
      ))}
      <span>{children}</span>
    </span>
  );
}

// ============================================================================
// EditorView Component
// ============================================================================

export function EditorView({
  doc,
  projectPath,
  onSave,
  onImportPhotos,
  onRegisterSave,
  onDirtyChange,
  initialPosition,
}: EditorViewProps) {
  const editorDoc = useMemo(() => toEditorDoc(doc), [doc]);
  const editorPhotos = useMemo(() => toEditorPhotos(doc, projectPath), [doc, projectPath]);

  const { state, actions, currentSpread, getSelectedFrame } = useEditorState(
    editorDoc,
    editorPhotos,
    initialPosition,
  );

  const selectedFrame = getSelectedFrame();
  // Photo of the selected frame — feeds the Photos panel's "Current photo"
  // jump pill (quick page navigation).
  const selectedPhotoId =
    selectedFrame?.content.type === 'image'
      ? ((selectedFrame.content as { photoId?: string }).photoId ?? null)
      : null;

  // Persist the effective object-position anchor before the first manual
  // zoom/pan from the properties panel, so the smart default stops applying
  // (avoids a visual jump when the anchor would otherwise flip to center)
  // Effective print DPI per photo id — feeds the shared tooltip's Print row
  // in the Photos panel, so panel and editor tooltips show the same info.
  const printDpiByPhotoId = useMemo(() => {
    const map = new Map<string, number>();
    for (const spread of state.doc.spreads) {
      // Page frames AND spread-level frames (a photo living only in a spread
      // frame still needs its print dpi in the Photos panel tooltip).
      for (const frame of [...spread.pages.flatMap((p) => p.frames), ...(spread.frames ?? [])]) {
        if (frame.content.type !== 'image') continue;
        const photoId = (frame.content as any).photoId;
        if (!photoId || map.has(photoId)) continue;
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) continue;
        const dpi = effectivePrintDpi(frame, photo);
        if (dpi !== null) map.set(photoId, dpi);
      }
    }
    return map;
  }, [state.doc, state.photos]);

  const currentPageNumbers = useMemo(
    () => currentSpread?.pages.map((p) => p.number) ?? [],
    [currentSpread],
  );
  const handlePhotoDragStart = useCallback(() => {}, []);

  // Jump glow: briefly highlight a frame when jumping from photo panel
  const [highlightedFrameId, setHighlightedFrameId] = useState<string | null>(null);
  // Mode state mirrored from EditorCanvas for context-aware status hints
  const [isCropMode, setIsCropMode] = useState(false);
  const [isSwapMode, setIsSwapMode] = useState(false);
  // Keyboard focus context of keyboard-navigable composites (photo grid,
  // canvas frames) — drives status-bar hints.
  const [keyHint, setKeyHint] = useState<KeyHint | null>(null);

  // Sidebar panel toggle: photos or pages — restored from localStorage so
  // Reload keeps the user's layout (persisted below)
  const [sidebarView, setSidebarView] = useState<'photos' | 'pages'>(
    () => loadSidebarPrefs()?.tab ?? 'photos',
  );
  // Resizable left sidebar width (drag the right edge) — restored on mount
  const [sidebarWidth, setSidebarWidth] = useState(() => loadSidebarPrefs()?.width ?? 240);

  // Persist sidebar prefs + current spread/page so Reload (and app restart)
  // returns to exactly where the user was
  useEffect(() => {
    saveSidebarPrefs({ width: sidebarWidth, tab: sidebarView });
  }, [sidebarWidth, sidebarView]);
  useEffect(() => {
    saveUiPosition({
      projectPath,
      spreadIndex: state.currentSpreadIndex,
      pageIndex: state.selectedPageIndex,
    });
  }, [projectPath, state.currentSpreadIndex, state.selectedPageIndex]);

  // Layout picker modal
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(false);

  // Delete-spread confirmation (toolbar + pages panel share this)
  const [pendingDeleteSpreadIndex, setPendingDeleteSpreadIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!highlightedFrameId) return;
    const timer = setTimeout(() => setHighlightedFrameId(null), 3000);
    return () => clearTimeout(timer);
  }, [highlightedFrameId]);

  // ── Keyboard: turn pages ──
  // ←/→ and ↑/↓ (vertical sidebar metaphor) plus PageUp/PageDown cycle
  // spreads (cover included), Home/End jump to first/last. Canvas panning
  // stays on wheel/trackpad. Skips form fields and modified shortcuts
  // (Ctrl+Z etc. are handled in EditorCanvas). Context-sensitive arrows
  // live in EditorCanvas: nudge the selected frame, or pan the photo inside
  // the frame while crop/reposition mode is active.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Arrows nudge the selected frame — or pan the photo inside it in
      // crop mode (EditorCanvas handler) — never also turn pages while a
      // frame is selected (PowerPoint-style model: Tab cycles frames,
      // arrows nudge).
      if (e.key.startsWith('Arrow') && getSelectedFrame()) return;
      const last = state.doc.spreads.length - 1;
      const cur = state.currentSpreadIndex;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        actions.setCurrentSpread(Math.max(0, cur - 1));
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        actions.setCurrentSpread(Math.min(last, cur + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        actions.setCurrentSpread(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        actions.setCurrentSpread(last);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state.currentSpreadIndex, state.doc.spreads.length, actions, getSelectedFrame]);

  // ── Handle photo drop on canvas ──
  const handleDropPhoto = useCallback(
    (photoId: string, pageIndex: number, x: number, y: number) => {
      const photo = state.photos.find((p) => p.id === photoId);
      if (!photo) return;

      // Spine-panel frames are center-anchored horizontally: dropping on the
      // spine centers the frame on the (narrow) spine panel instead of the
      // full page width.
      const targetPage = state.doc.spreads[state.currentSpreadIndex]?.pages[pageIndex];
      const isSpine = targetPage?.number === -1;
      const panelW = isSpine ? state.doc.spineWidth || 20 : state.doc.pageWidth;

      const maxW = (isSpine ? panelW : state.doc.pageWidth) * 0.4;
      const maxH = state.doc.pageHeight * 0.4;
      let w = maxW;
      let h = w / photo.aspectRatio;
      if (h > maxH) {
        h = maxH;
        w = h * photo.aspectRatio;
      }

      const frameX = isSpine
        ? (panelW - w) / 2 // center-anchored on the spine panel
        : Math.max(0, Math.min(state.doc.pageWidth - w, x - w / 2));
      const frameY = Math.max(0, Math.min(state.doc.pageHeight - h, y - h / 2));

      const frameId = actions.addFrame(pageIndex, {
        type: 'image',
        x: frameX,
        y: frameY,
        width: w,
        height: h,
        rotation: 0,
        zIndex: 0,
        content: {
          type: 'image',
          photoId: photo.id,
          fit: 'fill',
          src: resolveImageUrl(photo.path, projectPath),
        },
        constraints: {
          aspectRatio: photo.aspectRatio,
        },
      });
      actions.selectFrame(frameId, pageIndex);
    },
    [state.photos, state.doc, projectPath, actions],
  );

  // ── Spread review (lock-in, proposal #57) ──
  // Captures the current frames as pinned geometry for locked spreads.
  // Spread-level frames pin with scope:'spread' (no pageIndex — their
  // geometry is already in spread coordinates).
  const capturePinnedFrames = (spread: EditorSpread): PinnedFrame[] => [
    ...spread.pages.flatMap((p, pi) =>
      p.frames.map((f) => {
        const { id: _id, ...rest } = f;
        return { ...rest, pageIndex: pi } as PinnedFrame;
      }),
    ),
    ...(spread.frames ?? []).map((f) => {
      const { id: _id, ...rest } = f;
      return { ...rest, scope: 'spread' } as PinnedFrame;
    }),
  ];

  // ── Toast — transient feedback (layout saved, save failures, etc.) ──
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // ── Dirty tracking + shared save path ──
  // lastSavedRef holds the serialized internal doc as of the last successful
  // save (initially the loaded document). Any internal edit that differs
  // reports dirty=true so the top-bar Save button can highlight; review
  // actions auto-save through saveDoc, which refreshes the snapshot.
  const lastSavedRef = useRef(JSON.stringify(editorDoc));
  useEffect(() => {
    onDirtyChange?.(JSON.stringify(state.doc) !== lastSavedRef.current);
  }, [state.doc, onDirtyChange]);

  const saveDoc = useCallback(
    async (newDoc: EditorDoc) => {
      await onSave(toAppDoc(newDoc, doc));
      lastSavedRef.current = JSON.stringify(newDoc);
      onDirtyChange?.(false);
    },
    [doc, onSave, onDirtyChange],
  );

  /**
   * Set (or clear, status=null) review metadata on a spread. Hashes are
   * computed async via WebCrypto; when crypto.subtle is unavailable
   * (non-secure context) the review still works — hash-based verification
   * just skips. Re-applying a status refreshes hashes and clears conflict.
   * Review actions auto-save to the project file (lightweight metadata);
   * photo/spread editing keeps the explicit top-bar Save.
   */
  const setReview = useCallback(
    async (index: number, status: SpreadReview['status'] | null, note?: string) => {
      const spread = state.doc.spreads[index];
      if (!spread || spread.type === 'cover') return;
      const existing = spread.review;
      if (!status) {
        const newSpreads = state.doc.spreads.map((s, i) => {
          if (i !== index) return s;
          const { review: _removed, ...rest } = s;
          return rest;
        });
        const newDoc = { ...state.doc, spreads: newSpreads };
        actions.setDocWithHistory(newDoc);
        void saveDoc(newDoc).catch(() => showToast('Review cleared in memory — file save failed'));
        return;
      }
      let gh: string | undefined;
      let bh: string | undefined;
      try {
        gh = await geometryHash(spread);
        bh = await buildHash(toAppDoc(state.doc, doc));
      } catch {
        // crypto.subtle unavailable — review metadata still works.
      }
      const review: SpreadReview = {
        status,
        reviewedAt: new Date().toISOString(),
        ...(note !== undefined ? { note } : existing?.note ? { note: existing.note } : {}),
        ...(gh ? { geometryHash: gh } : {}),
        ...(bh ? { buildHash: bh } : {}),
        ...(status === 'locked' ? { pinnedFrames: capturePinnedFrames(spread) } : {}),
      };
      const newDoc = {
        ...state.doc,
        spreads: state.doc.spreads.map((s, i) => (i === index ? { ...s, review } : s)),
      };
      actions.setDocWithHistory(newDoc);
      void saveDoc(newDoc).catch(() => showToast('Review applied in memory — file save failed'));
    },
    [state.doc, doc, actions, saveDoc, showToast],
  );

  // App-load verification (proposal #57): recompute geometryHash for every
  // reviewed spread once on mount; drift on approved/locked spreads raises
  // the conflict flag (orange badge + conflict list) instead of silent drift.
  // 'seen' and 'rework' are skipped — neither pins geometry ('rework'
  // explicitly anticipates change in the next rebuild).
  const verifiedRef = useRef(false);
  useEffect(() => {
    if (verifiedRef.current) return;
    verifiedRef.current = true;
    (async () => {
      const conflicted: number[] = [];
      for (let i = 0; i < state.doc.spreads.length; i++) {
        const s = state.doc.spreads[i];
        if (
          !s.review?.geometryHash ||
          s.review.conflict ||
          s.review.status === 'seen' ||
          s.review.status === 'rework'
        ) {
          continue;
        }
        try {
          const h = await geometryHash(s);
          if (h !== s.review.geometryHash) conflicted.push(i);
        } catch {
          // crypto.subtle unavailable — skip verification.
          return;
        }
      }
      if (conflicted.length === 0) return;
      const flaggedDoc = {
        ...state.doc,
        spreads: state.doc.spreads.map((s, i) =>
          conflicted.includes(i) && s.review
            ? { ...s, review: { ...s.review, conflict: true } }
            : s,
        ),
      };
      actions.setDoc(flaggedDoc);
      // Conflict flags are ephemeral (recomputed on every mount) — fold them
      // into the saved baseline so they don't light up the Save button.
      lastSavedRef.current = JSON.stringify(flaggedDoc);
    })();
    // Mount-only verification.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Review keyboard shortcuts (Alt+A approve toggle, Alt+L lock toggle,
  // Alt+S seen toggle, Alt+R rework toggle) on the current spread. e.code
  // (not e.key) because Alt+letter produces different characters on macOS.
  useEffect(() => {
    const handleReviewKeys = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const idx = state.currentSpreadIndex;
      const spread = state.doc.spreads[idx];
      if (!spread || spread.type === 'cover') return;
      const cur = spread.review?.status;
      if (e.code === 'KeyA') {
        e.preventDefault();
        void setReview(idx, cur === 'approved' ? null : 'approved');
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        void setReview(idx, cur === 'locked' ? null : 'locked');
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        void setReview(idx, cur === 'seen' ? null : 'seen');
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        void setReview(idx, cur === 'rework' ? null : 'rework');
      }
    };
    window.addEventListener('keydown', handleReviewKeys);
    return () => window.removeEventListener('keydown', handleReviewKeys);
  }, [state.currentSpreadIndex, state.doc.spreads, setReview]);

  // ── Save ──
  const handleSave = useCallback(() => saveDoc(state.doc), [state.doc, saveDoc]);

  // Register the save handler with the parent so the top-bar Save button
  // (next to the project title) saves the editor's current internal state
  // rather than the potentially stale app-level document.
  useEffect(() => {
    onRegisterSave?.(handleSave);
    return () => onRegisterSave?.(null);
  }, [handleSave, onRegisterSave]);

  // ── Save current page arrangement as a reusable layout ──
  // (window.prompt/confirm don't work in WKWebView — use an in-app dialog)
  const [layoutDialogOpen, setLayoutDialogOpen] = useState(false);
  const layoutSlotsRef = useRef<LayoutTemplate['slots'] | null>(null);

  const handleSaveLayout = useCallback(() => {
    const page = currentSpread?.pages[state.selectedPageIndex] ?? currentSpread?.pages[0];
    if (!page) return;
    const slots = page.frames
      .filter((f) => f.type === 'image')
      .map((f) => ({
        x: f.x / state.doc.pageWidth,
        y: f.y / state.doc.pageHeight,
        width: f.width / state.doc.pageWidth,
        height: f.height / state.doc.pageHeight,
      }));
    if (slots.length === 0) {
      showToast('No image frames on this page — nothing to save as a layout');
      return;
    }
    layoutSlotsRef.current = slots;
    setLayoutDialogOpen(true);
  }, [
    currentSpread,
    state.doc.pageWidth,
    state.doc.pageHeight,
    state.selectedPageIndex,
    showToast,
  ]);

  const submitLayoutSave = useCallback(
    (name: string) => {
      const slots = layoutSlotsRef.current;
      setLayoutDialogOpen(false);
      if (!slots || !name.trim()) return;
      const trimmed = name.trim();
      const dupe = getCustomLayouts().find((t) => t.name.toLowerCase() === trimmed.toLowerCase());
      if (dupe) {
        saveCustomLayout({
          ...dupe,
          slots,
          description: `Custom layout with ${slots.length} slots`,
        });
        showToast(`Layout "${dupe.name}" overwritten — now ${slots.length} slots`);
        return;
      }
      const template: LayoutTemplate = {
        id: `custom-${Date.now()}`,
        name: trimmed,
        category: 'collage',
        description: `Custom layout with ${slots.length} slots`,
        slots,
      };
      saveCustomLayout(template);
      showToast(
        `Layout "${trimmed}" saved — ${slots.length} slots, available in the Layouts picker`,
      );
    },
    [showToast],
  );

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

  // ── Jump to page (from photo panel click) ──
  const handleJumpToPage = useCallback(
    (pageNumber: number, photoId?: string) => {
      const spreadIndex = state.doc.spreads.findIndex((s) =>
        s.pages.some((p) => p.number === pageNumber),
      );
      if (spreadIndex >= 0) {
        actions.setCurrentSpread(spreadIndex);

        // Find and highlight the frame containing this photo
        if (photoId) {
          const spread = state.doc.spreads[spreadIndex];
          let found = false;
          for (const page of spread.pages) {
            if (page.number !== pageNumber) continue;
            const frame = page.frames.find((f) => {
              if (f.content.type !== 'image') return false;
              return (f.content as any).photoId === photoId;
            });
            if (frame) {
              setHighlightedFrameId(frame.id);
              actions.selectFrame(frame.id, spread.pages.indexOf(page));
              found = true;
              break;
            }
          }
          // The photo may live in a SPREAD-LEVEL frame (its placement cites
          // the spread's first page) — select it with the spread-scope
          // sentinel so the canvas highlights the cross-gutter frame.
          if (!found) {
            const sf = (spread.frames ?? []).find(
              (f) => f.content.type === 'image' && (f.content as any).photoId === photoId,
            );
            if (sf) {
              setHighlightedFrameId(sf.id);
              actions.selectFrame(sf.id, SPREAD_FRAME_PAGE_INDEX);
            }
          }
        }
      }
    },
    [state.doc.spreads, actions],
  );

  // ── Aspect ratio presets ──

  const totalPhotos = state.photos.length;
  const usedPhotos = state.photos.filter((p) => p.placements.length > 0).length;
  // Content pages only — cover panels (number <= 0) are not counted
  const totalPages = state.doc.spreads.reduce(
    (n, s) => n + s.pages.filter((p) => p.number > 0).length,
    0,
  );
  const currentSpreadIsCover = currentSpread?.type === 'cover';
  const currentSpreadLabel = currentSpreadIsCover
    ? 'Cover'
    : (currentSpread?.pages.map((p) => p.number).join('–') ?? '—');
  const contentSpreadCount = state.doc.spreads.filter((s) => s.type !== 'cover').length;
  // Spread numbering counts content spreads only — the cover is unnumbered.
  // Arrows still cycle through all spreads including the cover.
  const hasCoverSpread = state.doc.spreads[0]?.type === 'cover';
  const currentContentIndex = state.currentSpreadIndex - (hasCoverSpread ? 1 : 0) + 1;

  // Status-bar hint — ONE spot: two side-by-side hint texts made it
  // ambiguous what applied to what). Contextual when a frame/photo is selected
  // or keyboard-focused, general otherwise. Keys render as Kbd chips.
  // Arrows REPOSITION a selected frame (they only turn pages when nothing is
  // ambiguous what applied to what; wording uses domain terms (reposition).
  const deleteKeyLabel = IS_MAC ? 'delete' : 'Del';
  const statusHint: ReactNode = isCropMode ? (
    <>
      Crop mode — drag to reposition · scroll to zoom · <HintKey keys={['Esc']}>cancel</HintKey>
    </>
  ) : isSwapMode ? (
    <>
      Swap mode — drop on another photo to swap · <HintKey keys={['Esc']}>cancel</HintKey>
    </>
  ) : keyHint ? (
    keyHint.mode === 'card' ? (
      keyHint.source === 'frames' ? (
        <>
          {keyHint.label} · <HintKey keys={['Tab']}>next frame</HintKey> ·{' '}
          <HintKey keys={['Enter']}>actions</HintKey> ·{' '}
          <HintKey keys={ARROW_KEYS}>reposition</HintKey>
        </>
      ) : (
        <>
          {keyHint.label} · <HintKey keys={ARROW_KEYS}>browse</HintKey> ·{' '}
          <HintKey keys={['Enter']}>actions</HintKey> · <HintKey keys={['Tab']}>leave</HintKey>
        </>
      )
    ) : (
      <>
        {keyHint.label} · <HintKey keys={['Tab']}>next action</HintKey> ·{' '}
        <HintKey keys={['Esc']}>back</HintKey>
      </>
    )
  ) : selectedFrame ? (
    <>
      {selectedFrame.type === 'text' ? 'Text' : 'Image'} frame · {selectedFrame.width.toFixed(0)}×
      {selectedFrame.height.toFixed(0)}pt ·{' '}
      <HintKey keys={[deleteKeyLabel]}>clear photo (again deletes the frame)</HintKey> ·{' '}
      <HintKey keys={[ALT_KEY_LABEL]}>drag swaps photos</HintKey> ·{' '}
      <HintKey keys={ARROW_KEYS}>reposition</HintKey>
    </>
  ) : (
    <>
      <HintKey keys={ARROW_KEYS}>turn pages</HintKey> · drag photos from the panel onto pages ·
      click a page badge to jump to it
    </>
  );

  return (
    <div className="flex flex-col flex-1 overflow-hidden h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-1.5 px-3 py-2 bg-bg-secondary border-b border-border flex-shrink-0 flex-wrap">
        {/* Import / Undo / Redo */}
        <div className="flex items-center gap-1">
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
        <div className="flex items-center gap-1">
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
            onClick={() => setPendingDeleteSpreadIndex(state.currentSpreadIndex)}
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
        <div className="flex items-center gap-1">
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
        <div className="flex items-center gap-1">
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
        <div className="flex items-center gap-1">
          <TbButton
            onClick={() => actions.autoFillPage(0)}
            disabled
            title="Auto-fill temporarily disabled — smart layout is done by the agent via MCP; an improved UI version is planned"
          >
            <Wand2 size={16} />
            <span>Auto-fill</span>
          </TbButton>
          {/* Layouts + save-current-as-layout as one segmented group */}
          <div className="flex items-center">
            <TbButton
              onClick={() => setLayoutPickerOpen(true)}
              disabled={currentSpreadIsCover}
              title={
                currentSpreadIsCover
                  ? 'Layout templates apply to content pages, not the cover panels'
                  : 'Browse layout templates'
              }
              className="rounded-r-none border-r-0"
            >
              <LayoutGrid size={16} />
              <span>Layouts</span>
            </TbButton>
            <TbButton
              onClick={handleSaveLayout}
              title="Save current page arrangement as a reusable layout"
              className="rounded-l-none px-2"
            >
              <BookmarkPlus size={16} />
            </TbButton>
          </div>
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

      {/* Main area */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* Sidebar with view toggle — absolute to avoid flex height chain issues in WKWebView */}
        <div className="relative flex-shrink-0 h-full" style={{ width: sidebarWidth }}>
          {/* Panel toggle — both tabs from one shared definition */}
          <SidebarTabToggle value={sidebarView} onChange={setSidebarView} />

          {/* Panel content — absolute below toggle, offset by the shared
              tab-bar height constant so it cannot drift from the chrome */}
          <div
            className="absolute left-0 right-0 bottom-0"
            style={{ top: SIDEBAR_TAB_BAR_HEIGHT_PX }}
          >
            {sidebarView === 'photos' ? (
              <PhotoPanel
                photos={state.photos}
                onPhotoDragStart={handlePhotoDragStart}
                onJumpToPage={handleJumpToPage}
                currentPageNumbers={currentPageNumbers}
                printDpiByPhotoId={printDpiByPhotoId}
                selectedPhotoId={selectedPhotoId}
                onKeyHintChange={setKeyHint}
              />
            ) : (
              <PagesPanel
                state={state}
                actions={actions}
                onRequestDeleteSpread={setPendingDeleteSpreadIndex}
                onSetReview={setReview}
                resources={doc.resources}
              />
            )}
          </div>

          {/* Resize handle — drag to change sidebar width */}
          <div
            className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-accent/60 z-30"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = sidebarWidth;
              const onMove = (ev: MouseEvent) => {
                setSidebarWidth(Math.max(180, Math.min(520, startW + ev.clientX - startX)));
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
          />
        </div>

        <EditorCanvas
          state={state}
          actions={actions}
          currentSpread={currentSpread}
          resources={doc.resources}
          onDropPhoto={handleDropPhoto}
          highlightedFrameId={highlightedFrameId}
          onCropModeChange={setIsCropMode}
          onSwapModeChange={setIsSwapMode}
          onKeyHintChange={setKeyHint}
        />
      </div>

      {/* Status bar — ONE hint spot (centered): contextual when something is
          selected/focused, general otherwise · right: two key datapoints */}
      <div className="flex items-center gap-2 px-3 py-1.5 bg-bg-secondary border-t border-border text-[11px] text-text-muted flex-shrink-0">
        <span className="flex-1 text-center text-text-secondary truncate px-2">{statusHint}</span>
        <span className="flex items-center gap-3 flex-shrink-0">
          <span className="flex items-center gap-1" title="Placed / total photos">
            <ImageIcon size={11} /> {usedPhotos}/{totalPhotos}
          </span>
          <span className="flex items-center gap-1" title="Content pages">
            <FileText size={11} /> {totalPages}
          </span>
        </span>
      </div>

      {/* Layout Picker Modal */}
      <LayoutPicker
        isOpen={layoutPickerOpen}
        onClose={() => setLayoutPickerOpen(false)}
        pageCount={currentSpread?.pages.length ?? 1}
        initialPage={state.selectedPageIndex}
        onSelect={(template, pageIndex) => {
          const result = actions.applyLayoutTemplate(pageIndex, template);
          if (result.skippedLowDpi > 0) {
            showToast(`${result.skippedLowDpi} photo(s) skipped — below 300 dpi at this size`);
          }
        }}
      />

      {/* Transient toast feedback */}
      {toast && (
        <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[300] bg-bg-elevated border border-accent text-text-primary text-sm px-4 py-2 rounded-lg shadow-2xl pointer-events-none">
          {toast}
        </div>
      )}

      {/* Delete-spread confirmation (shared by toolbar and pages panel) */}
      {pendingDeleteSpreadIndex !== null &&
        (() => {
          const spread = state.doc.spreads[pendingDeleteSpreadIndex];
          if (!spread) return null;
          const label =
            spread.type === 'cover'
              ? 'the cover'
              : `page${spread.pages.length > 1 ? 's' : ''} ${spread.pages.map((p) => p.number).join('–')}`;
          return (
            <ConfirmDialog
              title="Delete spread?"
              message={`Delete the spread with ${label}? All frames and photo placements on it will be removed. You can undo this with Ctrl+Z.`}
              confirmLabel="Delete spread"
              danger
              onConfirm={() => {
                actions.removeSpread(pendingDeleteSpreadIndex);
                setPendingDeleteSpreadIndex(null);
              }}
              onCancel={() => setPendingDeleteSpreadIndex(null)}
            />
          );
        })()}

      {/* Save-layout dialog (with live duplicate-name warning) */}
      {layoutDialogOpen && (
        <PromptDialog
          title="Save page as layout"
          label={`Name for this ${layoutSlotsRef.current?.length ?? 0}-slot layout`}
          defaultValue={`My Layout (${layoutSlotsRef.current?.length ?? 0} photos)`}
          confirmLabel="Save Layout"
          getWarning={(v) => {
            const dupe = getCustomLayouts().find(
              (t) => t.name.toLowerCase() === v.trim().toLowerCase(),
            );
            return dupe
              ? `A layout named "${dupe.name}" already exists (${dupe.slots.length} slots) — saving will overwrite it.`
              : null;
          }}
          onSubmit={submitLayoutSave}
          onCancel={() => setLayoutDialogOpen(false)}
        />
      )}
    </div>
  );
}
