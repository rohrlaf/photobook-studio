import { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import {
  ImageIcon,
  Crop,
  Check,
  X,
  AlertTriangle,
  Repeat,
  RotateCw,
  RotateCcw,
  FlipHorizontal,
  FlipVertical,
  Layers,
  ChevronsUp,
  ChevronUp,
  ChevronDown,
  ChevronsDown,
  Trash2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  SlidersHorizontal,
  Info,
  Type,
  ALargeSmall,
  MoveHorizontal,
} from 'lucide-react';
import type { KeyHint } from './keyHint';
import type {
  EditorState,
  EditorActions,
  EditorFrame,
  EditorPage,
  EditorPhoto,
  ResizeHandle,
} from './useEditorState';
import {
  SPREAD_FRAME_PAGE_INDEX,
  framesOfScope,
  intersectionMoveRange,
  spreadWidthOf,
  toolbarFlipsLeft,
} from './frameScope';
import { ARROW_DIRS, ARROW_HOLD_TICK_MS, arrowStepForHold } from './arrowNudge';
import { clampCropScale, cropZoomFactor, isCropAdjusted } from './cropZoom';
import {
  PhotoTooltip,
  OrientationIcon,
  formatRatio,
  type TooltipData,
} from '../components/PhotoTooltip';
import {
  getImageGeometry,
  getEffectiveAnchor,
  effectivePrintDpi,
  getContentRotation,
  rotatedImgStyle,
  COVER_OVERHANG_PT,
  SPINE_FOLD_PT,
} from './imageGeometry';
import { logFrontend } from '../lib/tauri';
import { dragPayload } from './dragPayload';
import { FONT_GROUPS } from './fonts';
import { resolveTextStyle } from '@photobook/core/text';
import type { DocumentResources } from '@photobook/types';
import {
  overlayBarChrome,
  overlayButtonChrome,
  overlayButtonDangerChrome,
  overlayButtonActiveChrome,
  overlayInfoPillChrome,
} from '../components/overlayChrome';
import { Button, Menu, MenuItem, Popover, Separator } from 'react-aria-components';
import { TooltipButton } from '../components/TooltipButton';
import { BubbleField } from '../components/TooltipSelect';

const PT_TO_PX = 1.333; // 1pt ≈ 1.333px at 96dpi

/** Clamp pan so the spread can never be dragged fully out of view — at least
 *  ~80px of it stays visible on each axis. */
function clampPan(p: number, spreadSize: number, viewSize: number): number {
  const limit = Math.max(0, viewSize / 2 + spreadSize / 2 - 80);
  return Math.max(-limit, Math.min(limit, p));
}

const RESIZE_HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

interface EditorCanvasProps {
  state: EditorState;
  actions: EditorActions;
  currentSpread:
    | { id: string; type?: 'cover' | 'content'; pages: EditorPage[]; frames?: EditorFrame[] }
    | undefined;
  onDropPhoto: (photoId: string, pageIndex: number, x: number, y: number) => void;
  highlightedFrameId?: string | null;
  /** Document style collection — the theme master. Text frames resolve
   *  paragraphStyleId/characterStyleId against it (inline props win). */
  resources?: DocumentResources;
  /** Notifies the parent when crop (photo reposition) mode activates/deactivates */
  onCropModeChange?: (active: boolean) => void;
  /** Notifies the parent when swap-drag mode activates/deactivates */
  onSwapModeChange?: (active: boolean) => void;
  /** Reports frame keyboard focus context for status-bar hints. */
  onKeyHintChange?: (hint: KeyHint | null) => void;
}

/** Menu state shared by the frame toolbar and the text format bubble. */
type OpenMenu = { frameId: string; kind: 'settings' | 'rotate' | 'layers' } | null;

/** Shared chrome for RAC menu popovers + items (frame menus). Visuals match
 * the previous hand-rolled dropdowns exactly; RAC adds arrow-key navigation,
 * Escape-to-close and focus management on top. Vertical padding lives on the
 * inner content wrapper (marked data-frame-menu) so the whole popover box is
 * inside the marker — the window capture listener uses it to tell menu
 * clicks from outside clicks. */
const menuPopoverChrome =
  'z-[250] bg-bg-elevated border border-border-light rounded-md shadow-xl text-xs text-text-primary';
const menuItemChrome =
  'w-full text-left px-3 py-1.5 hover:bg-bg-tertiary data-[focused]:bg-bg-tertiary cursor-pointer outline-none';

/**
 * Frame-level action buttons — rotate (text frames; image rotation lives in
 * the settings menu), layer order, delete. Defined ONCE and shared by the
 * in-frame hover toolbar and the text format bubble so a selected text frame
 * never shows two control bars (avoid duplicated controls) and
 * both chromes offer the same actions.
 */
function FrameActionButtons({
  frame,
  pageIndex,
  openMenu,
  setOpenMenu,
  actions,
  insideKey,
}: {
  frame: EditorFrame;
  pageIndex: number;
  openMenu: OpenMenu;
  setOpenMenu: (m: OpenMenu) => void;
  actions: EditorActions;
  /** Key of the frame whose chrome is stepped inside (roving tabindex). */
  insideKey: string | null;
}) {
  const chromeKey = `${pageIndex}:${frame.id}`;
  const chromeAction = {
    'data-frame-action': true,
    excludeFromTabOrder: insideKey !== chromeKey,
  } as const;
  const menuOpen = (kind: 'rotate' | 'layers') =>
    openMenu?.frameId === frame.id && openMenu.kind === kind;
  const rotateTriggerRef = useRef<HTMLButtonElement>(null);
  const layersTriggerRef = useRef<HTMLButtonElement>(null);
  const rotateMenuRef = useRef<HTMLDivElement>(null);
  const layersMenuRef = useRef<HTMLDivElement>(null);

  /**
   * Frame menus use a standalone RAC Popover + Menu rather than MenuTrigger:
   * MenuTrigger's trigger toggle races with its own outside-interaction
   * close on a non-modal popover (close immediately followed by reopen),
   * while a modal popover renders an underlay and marks the whole app inert
   * — both break the canvas interaction model. With a standalone Popover,
   * openMenu stays the single source of truth exactly like the previous
   * hand-rolled dropdowns: mouse toggles on mousedown, outside clicks close
   * via the canvas window-mousedown listener, and RAC contributes
   * positioning, Escape-to-close and arrow-key menu navigation. Focus moves
   * into the menu on open so Escape and the arrow keys work immediately.
   */
  const toggleMenu = (
    kind: 'rotate' | 'layers',
    menuRef: React.RefObject<HTMLDivElement | null>,
  ) => {
    const next = !menuOpen(kind);
    actions.selectFrame(frame.id, pageIndex);
    setOpenMenu(next ? { frameId: frame.id, kind } : null);
    if (next) requestAnimationFrame(() => menuRef.current?.focus());
  };
  const closeMenu = (triggerRef: React.RefObject<HTMLButtonElement | null>) => {
    setOpenMenu(null);
    triggerRef.current?.focus();
  };
  const triggerMouseDown =
    (kind: 'rotate' | 'layers', menuRef: React.RefObject<HTMLDivElement | null>) =>
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      toggleMenu(kind, menuRef);
    };
  const triggerPress =
    (kind: 'rotate' | 'layers', menuRef: React.RefObject<HTMLDivElement | null>) =>
    (e: { pointerType: string }) => {
      // Mouse presses already toggled on mousedown; keyboard presses
      // (Enter/Space on the focused trigger) toggle here.
      if (e.pointerType === 'keyboard') toggleMenu(kind, menuRef);
    };
  return (
    <>
      {/* Rotate menu — text frames only (rotates the frame).
          Image rotation lives in the settings menu. */}
      {frame.content.type === 'text' && (
        <>
          <TooltipButton
            ref={rotateTriggerRef}
            data-frame-menu-trigger
            {...chromeAction}
            className={`${overlayButtonChrome} ${menuOpen('rotate') ? overlayButtonActiveChrome : ''}`}
            onMouseDown={triggerMouseDown('rotate', rotateMenuRef)}
            onPress={triggerPress('rotate', rotateMenuRef)}
            aria-label="Rotate"
            aria-haspopup="menu"
            aria-expanded={menuOpen('rotate')}
            title="Rotate frame"
          >
            <RotateCw size={14} />
          </TooltipButton>
          <Popover
            isOpen={menuOpen('rotate')}
            triggerRef={rotateTriggerRef}
            onOpenChange={(open) => {
              if (!open) closeMenu(rotateTriggerRef);
            }}
            isNonModal
            placement="bottom end"
            offset={4}
            className={`${menuPopoverChrome} w-44`}
          >
            {/* data-frame-menu marks the popover content so the window
                capture-phase close listener can tell menu clicks from
                outside clicks; py-1 lives here so the whole popover box is
                inside the marker */}
            <div
              data-frame-menu
              className="py-1"
              onMouseDown={(e) => {
                e.stopPropagation();
                e.preventDefault(); // keep focus in the menu (arrow keys/Escape keep working)
              }}
            >
              <Menu
                ref={rotateMenuRef}
                aria-label="Rotate"
                className="outline-none"
                onAction={(key) => {
                  actions.updateFrame(pageIndex, frame.id, { rotation: Number(key) });
                  closeMenu(rotateTriggerRef);
                }}
              >
                {[
                  { label: '0°', deg: 0 },
                  { label: '90° clockwise', deg: 90 },
                  { label: '180°', deg: 180 },
                  { label: '90° counter-clockwise', deg: 270 },
                ].map((opt) => {
                  const current = (((frame.rotation ?? 0) % 360) + 360) % 360;
                  const active = current === opt.deg;
                  return (
                    <MenuItem
                      key={opt.deg}
                      id={opt.deg}
                      className={`${menuItemChrome} ${active ? 'text-accent font-medium' : ''}`}
                    >
                      {opt.label}
                      {active ? ' ✓' : ''}
                    </MenuItem>
                  );
                })}
              </Menu>
            </div>
          </Popover>
        </>
      )}
      {/* Layers menu — natural order with icons and a divider:
          front-most actions first, then a divider, then back-most. */}
      <TooltipButton
        ref={layersTriggerRef}
        data-frame-menu-trigger
        {...chromeAction}
        className={`${overlayButtonChrome} ${menuOpen('layers') ? overlayButtonActiveChrome : ''}`}
        onMouseDown={triggerMouseDown('layers', layersMenuRef)}
        onPress={triggerPress('layers', layersMenuRef)}
        aria-label="Layer order"
        aria-haspopup="menu"
        aria-expanded={menuOpen('layers')}
        title="Layer order"
      >
        <Layers size={14} />
      </TooltipButton>
      <Popover
        isOpen={menuOpen('layers')}
        triggerRef={layersTriggerRef}
        onOpenChange={(open) => {
          if (!open) closeMenu(layersTriggerRef);
        }}
        isNonModal
        placement="bottom end"
        offset={4}
        className={`${menuPopoverChrome} w-48`}
      >
        <div
          data-frame-menu
          className="py-1"
          onMouseDown={(e) => {
            e.stopPropagation();
            e.preventDefault(); // keep focus in the menu (arrow keys/Escape keep working)
          }}
        >
          <Menu
            ref={layersMenuRef}
            aria-label="Layer order"
            className="outline-none"
            onAction={(key) => {
              const fns: Record<string, () => void> = {
                front: () => actions.bringToFront(pageIndex, frame.id),
                forward: () => actions.bringForward(pageIndex, frame.id),
                backward: () => actions.sendBackward(pageIndex, frame.id),
                back: () => actions.sendToBack(pageIndex, frame.id),
              };
              fns[key as string]?.();
              closeMenu(layersTriggerRef);
            }}
          >
            <MenuItem id="front" className={`${menuItemChrome} flex items-center gap-2`}>
              <ChevronsUp size={13} />
              Bring to front
            </MenuItem>
            <MenuItem id="forward" className={`${menuItemChrome} flex items-center gap-2`}>
              <ChevronUp size={13} />
              Bring forward
            </MenuItem>
            <Separator className="mx-2 my-1 border-t border-border-light" />
            <MenuItem id="backward" className={`${menuItemChrome} flex items-center gap-2`}>
              <ChevronDown size={13} />
              Send backward
            </MenuItem>
            <MenuItem id="back" className={`${menuItemChrome} flex items-center gap-2`}>
              <ChevronsDown size={13} />
              Send to back
            </MenuItem>
          </Menu>
        </div>
      </Popover>
      {/* Two-stage delete: first clears the photo, second removes the frame */}
      <TooltipButton
        {...chromeAction}
        className={overlayButtonDangerChrome}
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
        onPress={() => {
          if (frame.content.type === 'image' && (frame.content as any).photoId) {
            actions.clearFramePhoto(pageIndex, frame.id);
          } else {
            actions.removeFrame(pageIndex, frame.id);
          }
        }}
        aria-label="Delete — first clears the photo, press again to delete the frame"
        title={
          frame.content.type === 'image' && (frame.content as any).photoId
            ? 'Clear photo — press again to delete the frame'
            : 'Delete frame'
        }
      >
        <Trash2 size={14} />
      </TooltipButton>
    </>
  );
}

/**
 * Image settings menu (aspect ratio + image fit + rotate/mirror) — extracted
 * per-frame so each frame's trigger/popover pair owns its refs (popover
 * positioning needs the OPEN menu's trigger). Same standalone-Popover
 * pattern as FrameActionButtons: openMenu is the source of truth, mouse
 * toggles on mousedown, outside clicks close via the canvas window-mousedown
 * listener, RAC contributes positioning, Escape and focus management.
 * The panel keeps its section headers and icon grid, so its content is
 * plain RAC Buttons inside the popover rather than a Menu collection.
 */
function ImageSettingsMenu({
  frame,
  pageIndex,
  photo,
  openMenu,
  setOpenMenu,
  actions,
  insideKey,
}: {
  frame: EditorFrame;
  pageIndex: number;
  photo: { aspectRatio: number };
  openMenu: OpenMenu;
  setOpenMenu: (m: OpenMenu) => void;
  actions: EditorActions;
  insideKey: string | null;
}) {
  const open = openMenu?.frameId === frame.id && openMenu.kind === 'settings';
  const chromeAction = {
    'data-frame-action': true,
    excludeFromTabOrder: insideKey !== `${pageIndex}:${frame.id}`,
  } as const;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const next = !open;
    actions.selectFrame(frame.id, pageIndex);
    setOpenMenu(next ? { frameId: frame.id, kind: 'settings' } : null);
    if (next) requestAnimationFrame(() => panelRef.current?.focus());
  };
  const close = () => {
    setOpenMenu(null);
    triggerRef.current?.focus();
  };
  const optionChrome = (active: boolean) =>
    `w-full text-left px-3 py-1.5 hover:bg-bg-tertiary cursor-pointer ${active ? 'text-accent font-medium' : ''}`;
  return (
    <>
      {/* Blue only while the menu is open — blue is the active/toggled
          color, and this button opens a menu rather than toggling a state
          (the locked aspect ratio is shown by the ✓ inside the menu) */}
      <TooltipButton
        ref={triggerRef}
        data-frame-menu-trigger
        {...chromeAction}
        className={`${overlayButtonChrome} ${open ? overlayButtonActiveChrome : ''}`}
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          toggle();
        }}
        onPress={(e) => {
          if (e.pointerType === 'keyboard') toggle();
        }}
        aria-label="Image settings — aspect ratio and fit"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Image settings — aspect ratio and fit"
      >
        <SlidersHorizontal size={14} />
      </TooltipButton>
      <Popover
        isOpen={open}
        triggerRef={triggerRef}
        onOpenChange={(o) => {
          if (!o) close();
        }}
        isNonModal
        placement="bottom end"
        offset={4}
        className={`${menuPopoverChrome} w-44`}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          data-frame-menu
          className="outline-none py-1"
          onMouseDown={(e) => {
            e.stopPropagation();
            e.preventDefault(); // keep focus in the panel
          }}
        >
          <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-text-muted">
            Aspect ratio
          </div>
          {[
            {
              label: 'Native (photo)',
              ratio: photo.aspectRatio,
              preset: 'native',
            },
            { label: '1:1', ratio: 1, preset: '1:1' },
            { label: '3:2', ratio: 3 / 2, preset: '3:2' },
            { label: '4:3', ratio: 4 / 3, preset: '4:3' },
            { label: '16:9', ratio: 16 / 9, preset: '16:9' },
            {
              label: 'Free (unlock)',
              ratio: null as number | null,
              preset: '',
            },
          ].map((opt) => {
            const active =
              opt.preset === ''
                ? !frame.constraints?.aspectRatio
                : frame.constraints?.aspectRatioPreset === opt.preset;
            return (
              <Button
                key={opt.label}
                className={optionChrome(active)}
                onPress={() => {
                  actions.applyAspectRatio(pageIndex, frame.id, opt.ratio, opt.preset || undefined);
                  close();
                }}
              >
                {opt.label}
                {active ? ' ✓' : ''}
              </Button>
            );
          })}
          <div className="my-1 border-t border-border-light" />
          <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-text-muted">
            Image fit
          </div>
          {(['fill', 'fit'] as const).map((fitMode) => (
            <Button
              key={fitMode}
              className={optionChrome(((frame.content as any).fit || 'fill') === fitMode)}
              onPress={() => {
                actions.updateFrame(pageIndex, frame.id, {
                  content: {
                    ...frame.content,
                    fit: fitMode,
                  } as any,
                });
                close();
              }}
            >
              {fitMode === 'fill' ? 'Fill (Crop)' : 'Fit (Full)'}
              {((frame.content as any).fit || 'fill') === fitMode ? ' ✓' : ''}
            </Button>
          ))}
          <div className="my-1 border-t border-border-light" />
          <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-text-muted">
            Rotate & mirror
          </div>
          <div className="flex items-center gap-1 px-3 pb-1.5">
            {[
              {
                icon: <RotateCcw size={13} />,
                label: 'Rotate 90° counter-clockwise',
                action: () => {
                  const cur = getContentRotation(frame);
                  actions.updateFrame(pageIndex, frame.id, {
                    content: {
                      ...frame.content,
                      rotation: (cur + 270) % 360,
                    } as any,
                  });
                },
              },
              {
                icon: <RotateCw size={13} />,
                label: 'Rotate 90° clockwise',
                action: () => {
                  const cur = getContentRotation(frame);
                  actions.updateFrame(pageIndex, frame.id, {
                    content: {
                      ...frame.content,
                      rotation: (cur + 90) % 360,
                    } as any,
                  });
                },
              },
              {
                icon: <FlipHorizontal size={13} />,
                label: 'Mirror horizontally',
                active: !!(frame.content as any).mirrorX,
                action: () => {
                  actions.updateFrame(pageIndex, frame.id, {
                    content: {
                      ...frame.content,
                      mirrorX: !(frame.content as any).mirrorX,
                    } as any,
                  });
                },
              },
              {
                icon: <FlipVertical size={13} />,
                label: 'Mirror vertically',
                active: !!(frame.content as any).mirrorY,
                action: () => {
                  actions.updateFrame(pageIndex, frame.id, {
                    content: {
                      ...frame.content,
                      mirrorY: !(frame.content as any).mirrorY,
                    } as any,
                  });
                },
              },
            ].map((cmd) => (
              // RAC Button does not forward the title attribute, so the
              // hover tooltip lives on a wrapping span.
              <span key={cmd.label} title={cmd.label} className="flex">
                <Button
                  aria-label={cmd.label}
                  className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer ${
                    cmd.active
                      ? 'bg-accent text-white'
                      : 'bg-bg-tertiary text-text-primary hover:bg-border-light'
                  }`}
                  onPress={() => {
                    cmd.action();
                    close();
                  }}
                >
                  {cmd.icon}
                </Button>
              </span>
            ))}
          </div>
        </div>
      </Popover>
    </>
  );
}

/** Shared chrome for IMAGE frames — the hover toolbar (top-right, flipping
 *  to top-left only when the frame's right edge is past the viewport's
 *  right edge; see toolbarFlipsLeft in frameScope.ts) and the photo info
 *  pill (bottom-left). Used by BOTH the page-frame path and the
 *  spread-frame path so the chrome can never diverge between scopes; the
 *  scope reaches every action through pageIndex (the spread sentinel -1
 *  for spread-level frames). PHOTO FRAMES ONLY: text frames never get a
 *  hover toolbar — it would overlay the readable text; they use the format
 *  bubble when selected/edited instead. The toolbar counter-rotates on
 *  rotated frames so controls stay upright. No native title attributes:
 *  they collide with the photo tooltip. */
function FrameChrome({
  frame,
  pageIndex,
  photo,
  geo,
  printDpi,
  flipLeft,
  isSelected,
  isEditing,
  isMulti,
  menuOpenHere,
  hoveredFrameId,
  openMenu,
  setOpenMenu,
  actions,
  insideKey,
  onEditPhoto,
  onToggleTooltip,
  onKeyboardOpen,
}: {
  frame: EditorFrame;
  pageIndex: number;
  photo: EditorPhoto | undefined;
  geo: ReturnType<typeof getImageGeometry>;
  printDpi: number | null;
  flipLeft: boolean;
  isSelected: boolean;
  isEditing: boolean;
  isMulti: boolean;
  menuOpenHere: boolean;
  hoveredFrameId: string | null;
  openMenu: OpenMenu;
  setOpenMenu: (m: OpenMenu) => void;
  actions: EditorActions;
  insideKey: string | null;
  onEditPhoto: (frame: EditorFrame, pageIndex: number) => void;
  onToggleTooltip: (frameId: string, pageIndex: number, data: TooltipData) => void;
  onKeyboardOpen: () => void;
}) {
  if (frame.content.type !== 'image') return null;
  // Chrome yields while cropping or multi-selecting (the union bbox
  // represents the selection then).
  if (isEditing || isMulti) return null;
  const fk = `${pageIndex}:${frame.id}`;
  // One chrome at a time: a selected frame's persistent toolbar yields to
  // a hovered frame's toolbar, unless a menu is open here.
  const toolbarVisible =
    menuOpenHere || hoveredFrameId === frame.id || (isSelected && hoveredFrameId === null);
  const lowDpi = printDpi !== null && printDpi < 300;
  return (
    <>
      {/* Hover toolbar: image settings, crop, layers, delete. Visible on
          hover or selected; focus-within keeps it up for keyboard users. */}
      <div
        className={`absolute top-1 ${flipLeft ? 'left-1' : 'right-1'} z-[200] ${overlayBarChrome} transition-opacity ${
          toolbarVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        } focus-within:opacity-100 focus-within:pointer-events-auto`}
        style={frame.rotation ? { transform: `rotate(${-frame.rotation}deg)` } : undefined}
      >
        {(frame.content as any).photoId && geo && photo && (
          <>
            <ImageSettingsMenu
              frame={frame}
              pageIndex={pageIndex}
              photo={photo}
              openMenu={openMenu}
              setOpenMenu={setOpenMenu}
              actions={actions}
              insideKey={insideKey}
            />
            <TooltipButton
              data-frame-action
              excludeFromTabOrder={insideKey !== fk}
              className={overlayButtonChrome}
              onMouseDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
              }}
              onPress={() => onEditPhoto(frame, pageIndex)}
              aria-label="Edit photo — drag to reposition, scroll to zoom"
              title="Edit photo — drag to reposition, scroll to zoom"
            >
              <Crop size={14} />
            </TooltipButton>
          </>
        )}
        <FrameActionButtons
          frame={frame}
          pageIndex={pageIndex}
          openMenu={openMenu}
          setOpenMenu={setOpenMenu}
          actions={actions}
          insideKey={insideKey}
        />
      </div>
      {/* Info pill — info icon first, then orientation, ratio and effective
          print dpi (low dpi folds in as an orange warning). Bottom-left,
          hover-only overlay (group-hover, zero reserved space) or visible
          when selected. CLICKING pins the shared photo tooltip (click
          again to close); hovering never opens anything. */}
      {photo && (
        <div
          data-photo-tooltip-trigger
          data-frame-action
          role="button"
          tabIndex={insideKey === fk ? 0 : -1}
          aria-label="Photo info — open details and copy filename"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.click();
              // Keyboard open: move focus into the tooltip once it renders
              // (mouse opens leave focus).
              onKeyboardOpen();
            }
          }}
          className={`absolute bottom-1 left-1 z-[140] ${overlayInfoPillChrome} transition-opacity ${
            isSelected
              ? 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
          }`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            // Clicking the badge also focuses the frame.
            if (!isSelected) actions.selectFrame(frame.id, pageIndex);
            // The tooltip opens immediately next to the badge
            // (bottom-aligned with it), overlaying the photo — predictable
            // now that it is clicked on demand.
            const badgeRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            onToggleTooltip(frame.id, pageIndex, {
              photo,
              anchor: {
                left: badgeRect.left,
                top: badgeRect.top,
                right: badgeRect.right,
                bottom: badgeRect.bottom,
              },
              printDpi,
            });
          }}
        >
          <Info size={11} className="opacity-60" />
          <span className="text-white/80 flex items-center">
            <OrientationIcon photo={photo} size={12} />
          </span>
          <span className="text-white/80">{formatRatio(photo.aspectRatio)}</span>
          {printDpi !== null && (
            <span
              className={`flex items-center gap-0.5 ${lowDpi ? 'text-orange-300' : 'text-white/80'}`}
            >
              {lowDpi && <AlertTriangle size={9} />}
              {Math.round(printDpi)}dpi
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** Crop-mode pill — ONE component for the page-frame and spread-frame
 *  paths (same shared-chrome rule as FrameChrome), so the accept/cancel
 *  controls and the Fill restore can never diverge between scopes. Accept =
 *  solid white primary; Cancel and Fill = bright white ghost (the old
 *  shared button chrome was near-invisible on the accent pill). Fill appears
 *  only while the crop is zoomed or panned away from the default cover fit
 *  (isCropAdjusted) and restores scale 1 / zero offset / default anchor as
 *  one undo step via onFill. */
function CropModePill({
  frame,
  onAccept,
  onCancel,
  onFill,
}: {
  frame: EditorFrame;
  onAccept: () => void;
  onCancel: () => void;
  onFill: () => void;
}) {
  const adjusted = frame.content.type === 'image' && isCropAdjusted(frame.content);
  return (
    <div className="absolute top-1 left-1/2 -translate-x-1/2 z-[130] flex items-center gap-1.5 bg-accent rounded-full pl-3 pr-1.5 py-1 shadow-lg">
      <span className="text-[10px] font-bold text-white uppercase tracking-wider select-none">
        Crop
      </span>
      {adjusted && (
        <Button
          className="px-1.5 py-1 rounded-full text-white/90 hover:text-white hover:bg-white/20 text-[10px] font-bold uppercase tracking-wider flex items-center justify-center cursor-pointer transition-colors"
          onMouseDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
          onPress={onFill}
          aria-label="Restore fill position (cover fit)"
        >
          Fill
        </Button>
      )}
      <Button
        className="p-1 rounded-full bg-white text-accent hover:bg-white/85 flex items-center justify-center cursor-pointer transition-colors"
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
        onPress={onAccept}
        aria-label="Accept changes"
      >
        <Check size={14} />
      </Button>
      <Button
        className="p-1 rounded-full text-white/90 hover:text-white hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
        onPress={onCancel}
        aria-label="Cancel changes (revert)"
      >
        <X size={14} />
      </Button>
    </div>
  );
}

export function EditorCanvas({
  state,
  actions,
  currentSpread,
  resources,
  onDropPhoto,
  highlightedFrameId,
  onCropModeChange,
  onSwapModeChange,
  onKeyHintChange,
}: EditorCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  // Theme master: style refs resolve against the document's style collection.
  const styleDoc = useMemo(() => ({ resources }), [resources]);

  // ── Keyboard navigation for frames (roving tabindex — same composite
  // pattern as the photo grid): Tab enters the canvas at one frame, arrow
  // keys move spatially between the visible frames of the current spread,
  // Home/End jump to first/last, Enter/Space steps inside the frame's
  // chrome actions, Escape (or Tab past the last action) steps back out.
  const [activeFrameKey, setActiveFrameKey] = useState<string | null>(null);
  const [insideFrameKey, setInsideFrameKey] = useState<string | null>(null);
  const [keyHint, setKeyHint] = useState<KeyHint | null>(null);
  const frameRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const fkey = (pageIndex: number, frameId: string) => `${pageIndex}:${frameId}`;

  const visibleFrameKeys = useMemo(() => {
    if (!currentSpread) return [];
    return [
      ...currentSpread.pages.flatMap((pg, pi) => pg.frames.map((f) => fkey(pi, f.id))),
      // Spread-level frames cycle last (they render after the pages in DOM
      // order, so native Tab order matches).
      ...(currentSpread.frames ?? []).map((f) => fkey(SPREAD_FRAME_PAGE_INDEX, f.id)),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpread]);

  const insideKey =
    insideFrameKey && visibleFrameKeys.includes(insideFrameKey) ? insideFrameKey : null;

  const frameLabel = (pageIndex: number, frame: EditorFrame) => {
    // Spread-level frames belong to the spread, not a page.
    const scope =
      pageIndex === SPREAD_FRAME_PAGE_INDEX
        ? 'spread'
        : `page ${currentSpread?.pages[pageIndex]?.number ?? pageIndex + 1}`;
    return frame.content.type === 'text' ? `Text frame · ${scope}` : `Image frame · ${scope}`;
  };

  const [pendingStepInside, setPendingStepInside] = useState<string | null>(null);
  // Pinned photo-info tooltip (canvas level) + keyboard-open focus request.
  // Declared early: the frame keyboard handlers below reference them.
  const [canvasTooltip, setCanvasTooltip] = useState<{
    frameId: string;
    pageIndex: number;
    spreadIndex: number;
    data: TooltipData;
  } | null>(null);
  const [pendingTooltipFocus, setPendingTooltipFocus] = useState(false);
  const stepInsideFrame = useCallback((key: string) => {
    setActiveFrameKey(key);
    setInsideFrameKey(key);
    setPendingStepInside(key);
  }, []);
  // Focus the first chrome action AFTER the re-render: image-frame chrome
  // lives inside the frame element; a selected text frame's format bubble
  // renders at panel level and only stays visible once insideKey is set
  // (the hover yield is lifted for the keyboard-stepped-inside frame).
  useEffect(() => {
    if (!pendingStepInside) return;
    const within = frameRefs.current
      .get(pendingStepInside)
      ?.querySelector<HTMLElement>('[data-frame-action]');
    const inBubble = document.querySelector<HTMLElement>(
      '[data-format-bubble] [data-frame-action]',
    );
    (within ?? inBubble)?.focus();
    setPendingStepInside(null);
  }, [pendingStepInside, insideKey]);

  const stepOutFrame = useCallback((key: string) => {
    setInsideFrameKey(null);
    frameRefs.current.get(key)?.focus({ preventScroll: true });
  }, []);

  // Escape while stepped inside is caught at window CAPTURE phase: an open
  // RAC tooltip registers a document-capture listener that swallows Escape,
  // so bubble-phase handlers never see it. Only act while focus is actually
  // within the inside frame's chrome (frame element or format bubble).
  useEffect(() => {
    if (!insideKey || canvasTooltip) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const ae = document.activeElement as HTMLElement | null;
      const frameEl = frameRefs.current.get(insideKey);
      const inFrame = !!frameEl && !!ae && frameEl.contains(ae);
      const inBubble = !!ae?.closest?.('[data-format-bubble]');
      if (!inFrame && !inBubble) return;
      e.preventDefault();
      e.stopPropagation();
      stepOutFrame(insideKey);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [insideKey, canvasTooltip, stepOutFrame]);

  // Report the keyboard focus context for the status bar; clear on unmount.
  useEffect(() => {
    onKeyHintChange?.(keyHint);
  }, [keyHint, onKeyHintChange]);
  useEffect(() => () => onKeyHintChange?.(null), [onKeyHintChange]);
  const [isDragging, setIsDragging] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isResizing, setIsResizing] = useState<ResizeHandle | null>(null);
  const [isPanningContent, setIsPanningContent] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [dragOverPage, setDragOverPage] = useState<number | null>(null);
  const [fitScale, setFitScale] = useState(1);

  // Keyboard-opened photo tooltip: focus its first action (copy button)
  // once rendered — dialog-style, so the copy button is immediately
  // reachable (keyboard accessibility).
  useEffect(() => {
    if (!pendingTooltipFocus) return;
    if (!canvasTooltip) {
      // Toggled closed again before the tooltip rendered — drop the request
      // so a later MOUSE open does not steal focus into the tooltip.
      setPendingTooltipFocus(false);
      return;
    }
    document.querySelector<HTMLElement>('[data-photo-tooltip] [data-tooltip-action]')?.focus();
    setPendingTooltipFocus(false);
  }, [pendingTooltipFocus, canvasTooltip]);

  // Escape while focus is inside the pinned photo tooltip closes it and
  // returns focus to the triggering pill. Window CAPTURE phase: an open
  // RAC button tooltip would otherwise swallow Escape at document capture.
  useEffect(() => {
    if (!canvasTooltip) return;
    const tip = canvasTooltip;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const ae = document.activeElement as HTMLElement | null;
      const frameEl = frameRefs.current.get(fkey(tip.pageIndex, tip.frameId));
      const inTooltip = !!ae?.closest?.('[data-photo-tooltip]');
      const inFrame = !!frameEl && !!ae && frameEl.contains(ae);
      if (!inTooltip && !inFrame) return;
      e.preventDefault();
      e.stopPropagation();
      setCanvasTooltip(null);
      frameRefs.current
        .get(fkey(tip.pageIndex, tip.frameId))
        ?.querySelector<HTMLElement>('[data-photo-tooltip-trigger]')
        ?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [canvasTooltip]);
  // Images that failed to load — shown with a visible badge instead of
  // failing silently, and logged to the Rust terminal for diagnosis.
  const [failedImageFrames, setFailedImageFrames] = useState<Set<string>>(new Set());
  const handleImgError = useCallback((frameId: string, src: string) => {
    logFrontend('error', `image load failed (frame ${frameId}): ${src}`);
    setFailedImageFrames((prev) => {
      if (prev.has(frameId)) return prev;
      const next = new Set(prev);
      next.add(frameId);
      return next;
    });
  }, []);
  // Option+drag photo swap: drag an image frame with Option/Alt held onto
  // another image frame to swap their photos (within the current spread).
  const [swapDrag, setSwapDrag] = useState<{
    frameId: string;
    pageIndex: number;
    targetFrameId: string | null;
    targetPageIndex: number | null;
    x: number;
    y: number;
  } | null>(null);

  // Photo edit mode: drag pans the photo inside the frame, wheel zooms it.
  // Entered ONLY via the crop button on frame hover — so dragging a selected
  // frame always moves the frame itself.
  const [editingFrameId, setEditingFrameId] = useState<string | null>(null);
  // Frame-attached menus + inline text editing state (declared early: used by
  // handleFrameMouseDown below)
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  // Frame under the cursor — drives the "one chrome at a time" rule so a
  // selected frame's persistent toolbar and a hovered frame's toolbar never
  // show together (avoid duplicated controls).
  const [hoveredFrameId, setHoveredFrameId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  // Snapshot of the photo transform when edit mode was entered (for Cancel)
  const editSnapshotRef = useRef<{
    frameId: string;
    pageIndex: number;
    content: Record<string, unknown>;
  } | null>(null);
  // Snap guides while panning photo content (page coords, pt)
  const [contentGuides, setContentGuides] = useState<{
    pageIndex: number;
    x?: number;
    y?: number;
  } | null>(null);

  // Mirror mode state to the parent for context-aware status bar hints
  useEffect(() => {
    onCropModeChange?.(!!editingFrameId);
  }, [editingFrameId, onCropModeChange]);
  useEffect(() => {
    onSwapModeChange?.(!!swapDrag);
  }, [swapDrag, onSwapModeChange]);
  // Wheel-zoom transaction (debounced so a zoom gesture = one undo step)
  const wheelTxActive = useRef(false);
  const wheelTxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Arrow-key nudge transaction (debounced so a key burst = one undo step)
  const nudgeTxActiveRef = useRef(false);
  const nudgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  // Active arrow-key hold (hold-to-accelerate repositioning). Steps are
  // driven by our own timer — OS key-repeat events are ignored — and every
  // step routes through dragSelection, so keyboard moves share drag's
  // snapping and guide lines. cumDx/cumDy are the cumulative delta from the
  // origin snapshot, pre-clamped to the intersection of every selected
  // frame's allowed range (captured at hold start) so a hold pinned against
  // an edge cannot wind up delta the frames cannot use.
  const arrowHoldRef = useRef<{
    key: string;
    shift: boolean;
    startTime: number;
    origin: {
      frameId: string;
      pageIndex: number;
      x: number;
      y: number;
      width: number;
      height: number;
    }[];
    cumDx: number;
    cumDy: number;
    minDx: number;
    maxDx: number;
    minDy: number;
    maxDy: number;
    timer: ReturnType<typeof setInterval>;
  } | null>(null);
  // Absolute drag origin: frame position + mouse position at drag start
  const dragOriginRef = useRef<{
    frameX: number;
    frameY: number;
    mouseX: number;
    mouseY: number;
    contentOffsetX: number;
    contentOffsetY: number;
    // Multi-selection drag: origin snapshot of every selected frame (the
    // whole selection moves by one delta; snapping uses the union bbox)
    frames?: {
      frameId: string;
      pageIndex: number;
      x: number;
      y: number;
      width: number;
      height: number;
    }[];
    // content-pan snapshot (valid because geometry is linear in offsets)
    baseLeft?: number;
    baseTop?: number;
    contentW?: number;
    contentH?: number;
    frameW?: number;
    frameH?: number;
    // Last cumulative delta sent to dragSelection — the per-event movement
    // (delta since the previous event) feeds the directional snap rule.
    lastTotalDx?: number;
    lastTotalDy?: number;
  } | null>(null);
  // Absolute resize origin: frame geometry + mouse position at resize start
  const resizeOriginRef = useRef<{
    frameX: number;
    frameY: number;
    frameW: number;
    frameH: number;
    mouseX: number;
    mouseY: number;
    handle: ResizeHandle;
  } | null>(null);

  const {
    doc,
    selectedFrameId,
    selectedPageIndex,
    selectedFrames,
    zoom,
    panX,
    panY,
    showGuides,
    snapToGrid,
    gridSize,
    snapLines,
  } = state;
  const scale = fitScale * zoom;

  // Actual spread width in pt — the cover's spine panel is spineWidth wide,
  // not a full page (counting it as a full page made fit-to-view too small
  // and broke drop coordinates on the cover)
  const panelWidthPt = useCallback(
    (pageNumber: number) => (pageNumber === -1 ? doc.spineWidth || 20 : doc.pageWidth),
    [doc.spineWidth, doc.pageWidth],
  );
  const spreadWidthPt = useCallback(() => {
    if (!currentSpread) return doc.pageWidth * 2;
    return currentSpread.pages.reduce((n, p) => n + panelWidthPt(p.number), 0);
  }, [currentSpread, panelWidthPt, doc.pageWidth]);

  // ── Fit to viewport ──
  // zoom (state) is a multiplier on fitScale: 100% = fit to view
  const calculateFit = useCallback(() => {
    if (!viewportRef.current || !currentSpread) return 1;
    const vw = viewportRef.current.clientWidth;
    const vh = viewportRef.current.clientHeight;
    const padding = 80;
    const naturalW = spreadWidthPt() * PT_TO_PX;
    const naturalH =
      (doc.pageHeight + (currentSpread.type === 'cover' ? 2 * COVER_OVERHANG_PT : 0)) * PT_TO_PX;
    const scaleX = (vw - padding) / naturalW;
    const scaleY = (vh - padding) / naturalH;
    return Math.min(scaleX, scaleY, 4);
  }, [currentSpread, doc.pageHeight, spreadWidthPt]);

  useEffect(() => {
    setFitScale(calculateFit());
    const viewport = viewportRef.current;
    if (!viewport) return;
    // Recompute fit on ANY container size change — window resizes and sidebar
    // drags alike (ResizeObserver) — so 100% (fit-to-view) never overflows
    // the visible area when the sidebar width changes.
    const observer = new ResizeObserver(() => setFitScale(calculateFit()));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [calculateFit]);

  // ── Coordinate conversion ──
  const screenToPage = useCallback(
    (screenX: number, screenY: number, pageIndex: number) => {
      if (!viewportRef.current) return { x: 0, y: 0 };
      const rect = viewportRef.current.getBoundingClientRect();
      const spreadW = spreadWidthPt() * PT_TO_PX * scale;
      const coverOhPt = currentSpread?.type === 'cover' ? COVER_OVERHANG_PT : 0;
      const spreadH = (doc.pageHeight + 2 * coverOhPt) * PT_TO_PX * scale;
      const baseX = (rect.width - spreadW) / 2 + clampPan(panX, spreadW, rect.width);
      const baseY = (rect.height - spreadH) / 2 + clampPan(panY, spreadH, rect.height);

      // Panel offsets are not uniform on the cover (narrow spine panel)
      const pageOffsetPt = currentSpread!.pages
        .slice(0, pageIndex)
        .reduce((n, p) => n + panelWidthPt(p.number), 0);
      const pageOffsetX = pageOffsetPt * PT_TO_PX * scale;
      const px = (screenX - rect.left - baseX - pageOffsetX) / (PT_TO_PX * scale);
      // Cover panels extend above the page area by the board overhang
      const py = (screenY - rect.top - baseY) / (PT_TO_PX * scale) - coverOhPt;
      return { x: px, y: py };
    },
    [currentSpread, doc.pageHeight, scale, panX, panY, spreadWidthPt, panelWidthPt],
  );

  // ── Persist the effective anchor so the smart default stops applying ──
  // (call inside a transaction, before the first manual pan/zoom)
  const bakeAnchor = useCallback(
    (frame: EditorFrame, pageIndex: number) => {
      if (frame.content.type !== 'image') return;
      const c = frame.content;
      if (c.anchorX !== undefined && c.anchorY !== undefined) return;
      const photo = state.photos.find((p) => p.id === c.photoId);
      if (!photo) return;
      const a = getEffectiveAnchor(frame, photo);
      actions.setContentAnchor(pageIndex, frame.id, a.x, a.y);
    },
    [actions, state.photos],
  );

  // Shared by every frame's info pill (page and spread scope alike):
  // toggle the pinned canvas photo tooltip for this frame.
  const toggleCanvasTooltip = useCallback(
    (frameId: string, pageIndex: number, data: TooltipData) => {
      setCanvasTooltip((cur) =>
        cur?.frameId === frameId
          ? null
          : { frameId, pageIndex, spreadIndex: state.currentSpreadIndex, data },
      );
    },
    [state.currentSpreadIndex],
  );

  // ── Photo edit mode: enter (crop button) / exit (accept) / cancel (revert) ──
  const enterEditMode = useCallback(
    (frame: EditorFrame, pageIndex: number) => {
      if (frame.content.type !== 'image') return;
      const c = frame.content;
      editSnapshotRef.current = {
        frameId: frame.id,
        pageIndex,
        content: {
          offsetX: c.offsetX ?? 0,
          offsetY: c.offsetY ?? 0,
          contentScale: c.contentScale ?? 1,
          anchorX: c.anchorX,
          anchorY: c.anchorY,
        },
      };
      actions.selectFrame(frame.id, pageIndex);
      setEditingFrameId(frame.id);
    },
    [actions],
  );

  // Accept: keep the changes, leave edit mode
  const exitEditMode = useCallback(() => {
    editSnapshotRef.current = null;
    setEditingFrameId(null);
  }, []);

  // Cancel: restore the transform from when edit mode was entered
  const cancelEditMode = useCallback(() => {
    const snap = editSnapshotRef.current;
    if (snap) {
      const frame = framesOfScope(
        state.doc.spreads[state.currentSpreadIndex],
        snap.pageIndex,
      )?.find((f) => f.id === snap.frameId);
      if (frame && frame.content.type === 'image') {
        actions.updateFrame(snap.pageIndex, snap.frameId, {
          content: { ...frame.content, ...snap.content } as typeof frame.content,
        });
      }
    }
    editSnapshotRef.current = null;
    setEditingFrameId(null);
  }, [state.doc, state.currentSpreadIndex, actions]);

  // ── Fill restore: back to the default cover crop as ONE undo step ──
  const restoreFill = useCallback(
    (frame: EditorFrame, pageIndex: number) => {
      if (frame.content.type !== 'image') return;
      // Flush any in-flight crop transaction (wheel zoom / arrow-key pan)
      // first, so the restore lands as its own single history entry instead
      // of merging into — or being duplicated by — the pending one.
      // endTransaction is a no-op when no transaction is open.
      if (wheelTxTimer.current) {
        clearTimeout(wheelTxTimer.current);
        wheelTxTimer.current = null;
      }
      if (nudgeTimerRef.current) {
        clearTimeout(nudgeTimerRef.current);
        nudgeTimerRef.current = null;
      }
      wheelTxActive.current = false;
      nudgeTxActiveRef.current = false;
      actionsRef.current.endTransaction();
      // Read the live doc (the render's frame can be one edit stale) and
      // reset scale/offset/anchor overrides in one updateFrame — one
      // history push, so undo steps back over the whole restore at once.
      const live = framesOfScope(state.doc.spreads[state.currentSpreadIndex], pageIndex)?.find(
        (f) => f.id === frame.id,
      );
      if (!live || live.content.type !== 'image') return;
      actions.updateFrame(pageIndex, frame.id, {
        content: {
          ...live.content,
          contentScale: 1,
          offsetX: 0,
          offsetY: 0,
          anchorX: undefined,
          anchorY: undefined,
        } as typeof live.content,
      });
    },
    [actions, state.doc, state.currentSpreadIndex],
  );

  // ── Aspect ratio lock toggle (frame hover button, next to crop) ──
  // ── Frame mouse down (select + start move; pan photo only in edit mode) ──
  const handleFrameMouseDown = useCallback(
    (e: React.MouseEvent, frame: EditorFrame, pageIndex: number) => {
      // While inline text editing is active on this frame: clicks in the
      // center go to the textarea natively (cursor placement, selection),
      // but grabbing the frame's edge zone (outer 10px) exits edit mode and
      // drags the frame — so the frame stays movable while editing.
      if (editingTextId === frame.id) {
        // Use the FRAME's rect (not currentTarget — the move-ring bands and
        // the textarea are currentTarget and have different rects)
        const frameEl =
          (e.currentTarget as HTMLElement).closest?.('[data-frame-id]') ?? e.currentTarget;
        const rect = (frameEl as HTMLElement).getBoundingClientRect();
        const EDGE = 12;
        const nearEdge =
          e.clientX - rect.left < EDGE ||
          rect.right - e.clientX < EDGE ||
          e.clientY - rect.top < EDGE ||
          rect.bottom - e.clientY < EDGE;
        if (!nearEdge) return;
        e.preventDefault(); // stop the textarea's caret placement for edge grabs
        actions.endTransaction();
        setEditingTextId(null);
      }
      e.stopPropagation();
      e.preventDefault();

      // Cmd/Ctrl+click or Shift+click toggles the frame in the multi-
      // selection without starting a drag (standard design-tool behavior).
      const additive = e.metaKey || e.ctrlKey || e.shiftKey;
      if (additive) {
        if (editingFrameId && editingFrameId !== frame.id) exitEditMode();
        actions.selectFrame(frame.id, pageIndex, true);
        return;
      }

      const isEditingThis = editingFrameId === frame.id;
      if (editingFrameId && !isEditingThis) exitEditMode();

      // Clicking a frame that is already part of a multi-selection keeps the
      // selection (the drag then moves all selected frames); clicking any
      // other frame replaces the selection with just that frame.
      const inSelection = selectedFrames.some(
        (f) => f.frameId === frame.id && f.pageIndex === pageIndex,
      );
      // Pano halves (a spread-spanning photo stored as two offset frames, one
      // per page) select as ONE unit so they always move together — clicking
      // either half selects both (full-spread designs read as one unit).
      // Spread-level frames are already one continuous frame — never pano
      // halves, even when they carry a crop offset.
      const c0 = frame.content as any;
      const isPanoHalf =
        pageIndex !== SPREAD_FRAME_PAGE_INDEX &&
        frame.content.type === 'image' &&
        (c0.offsetX !== undefined || c0.contentScale !== undefined);
      let panoSibling: { frameId: string; pageIndex: number } | null = null;
      if (isPanoHalf && currentSpread) {
        const pid = c0.photoId;
        // for-loop (not forEach): TS control-flow analysis tracks assignments
        // in same-scope loops but not inside callbacks
        for (let pi = 0; pi < currentSpread.pages.length; pi++) {
          if (pi === pageIndex || panoSibling) continue;
          const sib = currentSpread.pages[pi].frames.find(
            (fr) =>
              fr.id !== frame.id &&
              fr.content.type === 'image' &&
              (fr.content as any).photoId === pid &&
              ((fr.content as any).offsetX !== undefined ||
                (fr.content as any).contentScale !== undefined),
          );
          if (sib) {
            panoSibling = { frameId: sib.id, pageIndex: pi };
            break;
          }
        }
      }
      const effectiveSelection = inSelection
        ? selectedFrames
        : [{ frameId: frame.id, pageIndex }, ...(panoSibling ? [panoSibling] : [])];
      if (!inSelection) {
        actions.selectFrame(frame.id, pageIndex);
        if (panoSibling) actions.selectFrame(panoSibling.frameId, panoSibling.pageIndex, true);
      }

      const content = frame.content;
      // Option/Alt+drag on an image frame starts a photo swap drag instead of
      // moving the frame — drop it on another image frame to swap photos.
      // Single-selection only: swapping makes no sense for a multi-drag.
      // Page frames only: swapFramePhotos is page-threaded (spread-level
      // frames have no page to swap with).
      if (
        e.altKey &&
        pageIndex !== SPREAD_FRAME_PAGE_INDEX &&
        content.type === 'image' &&
        (content as any).photoId &&
        !isEditingThis &&
        effectiveSelection.length === 1
      ) {
        setSwapDrag({
          frameId: frame.id,
          pageIndex,
          targetFrameId: null,
          targetPageIndex: null,
          x: e.clientX,
          y: e.clientY,
        });
        setDragStart({ x: e.clientX, y: e.clientY });
        return;
      }

      actions.beginTransaction();

      const photo =
        content.type === 'image' ? state.photos.find((p) => p.id === content.photoId) : undefined;
      // Photo repositioning happens ONLY in explicit edit mode (crop button),
      // so dragging a selected frame always moves the frame itself
      const wantsContentPan =
        content.type === 'image' && !!photo && isEditingThis && effectiveSelection.length === 1;

      if (wantsContentPan && content.type === 'image' && photo) {
        // Pan the photo inside the frame (absolute offsets + edge snapping)
        bakeAnchor(frame, pageIndex);
        const geo = getImageGeometry(frame, photo);
        const offsetX = content.offsetX ?? 0;
        const offsetY = content.offsetY ?? 0;
        dragOriginRef.current = {
          frameX: frame.x,
          frameY: frame.y,
          mouseX: e.clientX,
          mouseY: e.clientY,
          contentOffsetX: offsetX,
          contentOffsetY: offsetY,
          baseLeft: geo ? geo.left - offsetX : 0,
          baseTop: geo ? geo.top - offsetY : 0,
          contentW: geo?.width ?? 0,
          contentH: geo?.height ?? 0,
          frameW: frame.width,
          frameH: frame.height,
        };
        setIsPanningContent(true);
      } else {
        // Frame move: snapshot every selected frame's origin so the whole
        // selection can move by one delta (union-bbox snapping in
        // dragSelection). Read positions from the live doc, not the event
        // target, so all selected frames are captured. Spread-scope refs
        // (pageIndex -1) resolve in spread.frames.
        const spread = state.doc.spreads[state.currentSpreadIndex];
        const frames = effectiveSelection.map((r) => {
          const f = framesOfScope(spread, r.pageIndex)?.find((fr) => fr.id === r.frameId);
          return {
            frameId: r.frameId,
            pageIndex: r.pageIndex,
            x: f?.x ?? 0,
            y: f?.y ?? 0,
            width: f?.width ?? 0,
            height: f?.height ?? 0,
          };
        });
        dragOriginRef.current = {
          frameX: frame.x,
          frameY: frame.y,
          mouseX: e.clientX,
          mouseY: e.clientY,
          contentOffsetX: 0,
          contentOffsetY: 0,
          frames,
        };
        setIsDragging(true);
      }
      setDragStart({ x: e.clientX, y: e.clientY });
    },
    [
      actions,
      editingFrameId,
      state.photos,
      state.doc,
      state.currentSpreadIndex,
      currentSpread,
      bakeAnchor,
      exitEditMode,
      selectedFrameId,
      selectedPageIndex,
      selectedFrames,
      editingTextId,
    ],
  );

  // ── Resize handle mouse down ──
  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent, handle: ResizeHandle, pageIndex: number) => {
      e.stopPropagation();
      e.preventDefault();
      actions.beginTransaction();

      // Capture frame geometry at resize start (spread-scope refs resolve in
      // spread.frames; their geometry is already in spread coordinates)
      const spread = state.doc.spreads[state.currentSpreadIndex];
      const frame = framesOfScope(spread, pageIndex)?.find((f) => f.id === state.selectedFrameId);
      if (frame) {
        resizeOriginRef.current = {
          frameX: frame.x,
          frameY: frame.y,
          frameW: frame.width,
          frameH: frame.height,
          mouseX: e.clientX,
          mouseY: e.clientY,
          handle,
        };
      }

      setIsResizing(handle);
      setDragStart({ x: e.clientX, y: e.clientY });
    },
    [actions, state.doc, state.currentSpreadIndex, state.selectedFrameId],
  );

  // ── Canvas mouse down (pan or deselect) ──
  const handleCanvasMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        setIsPanning(true);
        setPanStart({ x: e.clientX - panX, y: e.clientY - panY });
        e.preventDefault();
      } else if (
        e.target === e.currentTarget ||
        (e.target as HTMLElement).classList.contains('page-bg')
      ) {
        actions.selectFrame(null);
      }
    },
    [panX, panY, actions],
  );

  // ── Global mouse move ──
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (swapDrag) {
        // Hit-test via elementFromPoint — robust against zoom/pan/overflow.
        // elementsFromPoint (plural) lets us skip the source frame, whose
        // overflow ghost may cover the target while selected.
        const stack = document.elementsFromPoint(e.clientX, e.clientY);
        let hit: { frameId: string; pageIndex: number } | null = null;
        for (const el of stack) {
          const frameEl = el.closest?.('[data-frame-id]');
          if (!frameEl) continue;
          const fid = frameEl.getAttribute('data-frame-id');
          if (!fid || fid === swapDrag.frameId) continue;
          const pi = Number(frameEl.getAttribute('data-page-index'));
          // Only image frames are valid swap targets
          const f = state.doc.spreads[state.currentSpreadIndex]?.pages[pi]?.frames.find(
            (fr) => fr.id === fid,
          );
          if (f?.content.type !== 'image') continue;
          hit = { frameId: fid, pageIndex: pi };
          break;
        }
        setSwapDrag((prev) =>
          prev
            ? {
                ...prev,
                x: e.clientX,
                y: e.clientY,
                targetFrameId: hit?.frameId ?? null,
                targetPageIndex: hit?.pageIndex ?? null,
              }
            : prev,
        );
        return;
      }
      if (isDragging && selectedFrameId && dragOriginRef.current) {
        // Absolute positioning: calculate target from drag origin + total mouse offset.
        // Multi-selection: the whole selection moves by one delta with
        // union-bbox snapping across both pages (dragSelection).
        const origin = dragOriginRef.current;
        const totalDx = (e.clientX - origin.mouseX) / (PT_TO_PX * scale);
        const totalDy = (e.clientY - origin.mouseY) / (PT_TO_PX * scale);
        if (origin.frames && origin.frames.length) {
          // All frame moves (single + multi) go through dragSelection so
          // spread-wide targets and equal-gap snapping apply everywhere.
          // The per-event movement (delta since the last event) drives the
          // shared directional snap rule: dragging away from a snapped guide
          // releases on the first away-pixel instead of sticking for the
          // whole 8pt threshold.
          const stepX = totalDx - (origin.lastTotalDx ?? 0);
          const stepY = totalDy - (origin.lastTotalDy ?? 0);
          origin.lastTotalDx = totalDx;
          origin.lastTotalDy = totalDy;
          actions.dragSelection(origin.frames, totalDx, totalDy, { stepX, stepY });
        } else {
          actions.setFramePosition(
            selectedPageIndex,
            selectedFrameId,
            origin.frameX + totalDx,
            origin.frameY + totalDy,
          );
        }
      } else if (isPanningContent && selectedFrameId && dragOriginRef.current) {
        // Pan image content inside frame — absolute offsets with edge/center snapping
        const origin = dragOriginRef.current;
        const u = PT_TO_PX * scale;
        const totalDx = (e.clientX - origin.mouseX) / u;
        const totalDy = (e.clientY - origin.mouseY) / u;
        let newTx = origin.contentOffsetX + totalDx;
        let newTy = origin.contentOffsetY + totalDy;
        const thr = 6 / u; // 6 screen px, in pt
        let guideX: number | undefined;
        let guideY: number | undefined;

        // X: snap photo left/right edge or center to frame left/right/center
        if (
          origin.baseLeft !== undefined &&
          origin.contentW !== undefined &&
          origin.frameW !== undefined
        ) {
          const left = origin.baseLeft + newTx;
          const cands = [
            { target: 0, guide: 0 },
            { target: origin.frameW - origin.contentW, guide: origin.frameW },
            { target: (origin.frameW - origin.contentW) / 2, guide: origin.frameW / 2 },
          ];
          let best: { d: number; target: number; guide: number } | null = null;
          for (const c of cands) {
            const d = Math.abs(left - c.target);
            if (d <= thr && (!best || d < best.d)) best = { d, target: c.target, guide: c.guide };
          }
          if (best) {
            newTx = best.target - origin.baseLeft;
            guideX = origin.frameX + best.guide;
          }
        }

        // Y: snap photo top/bottom edge or center to frame top/bottom/center
        if (
          origin.baseTop !== undefined &&
          origin.contentH !== undefined &&
          origin.frameH !== undefined
        ) {
          const top = origin.baseTop + newTy;
          const cands = [
            { target: 0, guide: 0 },
            { target: origin.frameH - origin.contentH, guide: origin.frameH },
            { target: (origin.frameH - origin.contentH) / 2, guide: origin.frameH / 2 },
          ];
          let best: { d: number; target: number; guide: number } | null = null;
          for (const c of cands) {
            const d = Math.abs(top - c.target);
            if (d <= thr && (!best || d < best.d)) best = { d, target: c.target, guide: c.guide };
          }
          if (best) {
            newTy = best.target - origin.baseTop;
            guideY = origin.frameY + best.guide;
          }
        }

        actions.setContentOffset(selectedPageIndex, selectedFrameId, newTx, newTy);
        setContentGuides(
          guideX !== undefined || guideY !== undefined
            ? { pageIndex: selectedPageIndex, x: guideX, y: guideY }
            : null,
        );
      } else if (isResizing && selectedFrameId && resizeOriginRef.current) {
        // Absolute resize: pass handle + origin geometry + total delta
        // All logic (aspect ratio, position, snapping) handled in resizeFrameAbsolute
        const origin = resizeOriginRef.current;
        const totalDx = (e.clientX - origin.mouseX) / (PT_TO_PX * scale);
        const totalDy = (e.clientY - origin.mouseY) / (PT_TO_PX * scale);

        actions.resizeFrameAbsolute(
          selectedPageIndex,
          selectedFrameId,
          origin.handle,
          origin.frameX,
          origin.frameY,
          origin.frameW,
          origin.frameH,
          totalDx,
          totalDy,
        );
      } else if (isPanning) {
        actions.setPan(e.clientX - panStart.x, e.clientY - panStart.y);
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (swapDrag) {
        if (swapDrag.targetFrameId && swapDrag.targetPageIndex !== null) {
          actions.swapFramePhotos(
            swapDrag.pageIndex,
            swapDrag.frameId,
            swapDrag.targetPageIndex,
            swapDrag.targetFrameId,
          );
        }
        setSwapDrag(null);
      }
      // Clamp frames into their pages after a move drag (during the drag a
      // frame may transiently overhang the gutter while crossing pages).
      // flushSync so endTransaction (via docRef) sees the clamped doc in the
      // same handler — otherwise the history entry would miss the clamp.
      if (isDragging) flushSync(() => actions.finalizeDrag());
      if (isDragging || isResizing || isPanningContent) {
        actions.endTransaction();
      }
      // Click (no drag) on a text frame enters inline editing with cursor —
      // one click is enough; dragging still moves the frame. Single
      // selection only: with a multi-selection a click just keeps it.
      if (
        isDragging &&
        dragStart &&
        selectedFrameId &&
        editingTextId !== selectedFrameId &&
        selectedFrames.length <= 1
      ) {
        const moved = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
        if (moved < 3) {
          // Inline text editing is page-frames only for now (spread-level
          // text frames stay display-only) — the page-scoped lookup below
          // deliberately never resolves a spread-scope selection.
          const frame = state.doc.spreads[state.currentSpreadIndex]?.pages[
            selectedPageIndex
          ]?.frames.find((f) => f.id === selectedFrameId);
          if (frame?.content.type === 'text') {
            actions.beginTransaction();
            setEditingTextId(frame.id);
          }
        }
      }
      setIsDragging(false);
      setIsResizing(null);
      setIsPanning(false);
      setIsPanningContent(false);
      setContentGuides(null);
      dragOriginRef.current = null;
      resizeOriginRef.current = null;
    };

    if (isDragging || isResizing || isPanning || isPanningContent || swapDrag) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [
    isDragging,
    isResizing,
    isPanning,
    isPanningContent,
    swapDrag,
    selectedFrameId,
    selectedPageIndex,
    selectedFrames,
    dragStart,
    panStart,
    scale,
    actions,
    state.doc,
    state.currentSpreadIndex,
    screenToPage,
    editingTextId,
  ]);

  // ── Drag and drop from photo panel ──
  // Frame under the drag cursor — highlighted so "drop to replace/fill" is
  // visible before the drop happens.
  const [dragOverFrameId, setDragOverFrameId] = useState<string | null>(null);
  // Brief accent flash on a frame after a successful drop (feedback)
  const [flashFrameId, setFlashFrameId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Close the frame menu when clicking anywhere outside it. Capture phase is
  // required: the canvas frame/page mousedown handlers stopPropagation (drag
  // logic), so a bubble-phase window listener never sees outside clicks on
  // frames and the menu stayed open. Clicks inside a menu popover (portaled
  // to body) or on a menu trigger button are ignored via data markers — the
  // trigger's own toggle handler owns those clicks (letting the capture
  // listener close first would race the toggle into a close-then-reopen).
  useEffect(() => {
    if (!openMenu) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (
        t &&
        typeof t.closest === 'function' &&
        t.closest('[data-frame-menu], [data-frame-menu-trigger]')
      ) {
        return;
      }
      setOpenMenu(null);
    };
    window.addEventListener('mousedown', close, true);
    return () => window.removeEventListener('mousedown', close, true);
  }, [openMenu]);

  const hitTestFrame = useCallback(
    (clientX: number, clientY: number, pageIndex: number) => {
      const page = currentSpread?.pages[pageIndex];
      if (!page) return null;
      const { x, y } = screenToPage(clientX, clientY, pageIndex);
      return (
        page.frames
          .slice()
          .sort((a, b) => b.zIndex - a.zIndex) // topmost first
          .find((f) => {
            if (f.content.type !== 'image') return false;
            return x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height;
          }) ?? null
      );
    },
    [currentSpread, screenToPage],
  );

  const flashFrame = useCallback((frameId: string) => {
    setFlashFrameId(frameId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashFrameId(null), 1500);
  }, []);

  const handleDragOver = useCallback(
    (e: React.DragEvent, pageIndex: number) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDragOverPage(pageIndex);
      const hit = hitTestFrame(e.clientX, e.clientY, pageIndex);
      setDragOverFrameId(hit ? hit.id : null);
    },
    [hitTestFrame],
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    // Only clear when the pointer leaves the page entirely — moving between
    // child frames must not flicker the highlight off.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOverPage(null);
    setDragOverFrameId(null);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent, pageIndex: number) => {
      e.preventDefault();
      setDragOverPage(null);
      setDragOverFrameId(null);
      // Custom MIME types can come back empty in WKWebView — fall back to the
      // module-level drag payload set by the photo panel on dragstart.
      const photoId =
        e.dataTransfer.getData('application/photobook-photo-id') || dragPayload.photoId;
      dragPayload.photoId = null;
      if (!photoId) return;
      const { x, y } = screenToPage(e.clientX, e.clientY, pageIndex);

      // Dropping on an image frame fills it (empty) or replaces/swaps its photo
      const hitFrame = hitTestFrame(e.clientX, e.clientY, pageIndex);
      if (hitFrame) {
        const existingPhotoId = (hitFrame.content as any).photoId;
        if (!existingPhotoId) {
          // Empty image frame — fill it with the dropped photo
          actions.updateFrame(pageIndex, hitFrame.id, {
            content: { type: 'image', photoId, fit: 'fill' },
          });
          actions.selectFrame(hitFrame.id, pageIndex);
          flashFrame(hitFrame.id);
          return;
        }
        if (existingPhotoId !== photoId) {
          // Find if the dropped photo is already placed in this spread — swap
          const sourceFrame = state.doc.spreads[state.currentSpreadIndex]?.pages
            .flatMap((p, pi) => p.frames.map((f) => ({ frame: f, pageIndex: pi })))
            .find(
              ({ frame }) =>
                frame.content.type === 'image' && (frame.content as any).photoId === photoId,
            );

          if (sourceFrame) {
            actions.swapFramePhotos(
              sourceFrame.pageIndex,
              sourceFrame.frame.id,
              pageIndex,
              hitFrame.id,
            );
          } else {
            // Photo not placed in this spread — replace, resetting the crop
            // transform for the new image
            actions.updateFrame(pageIndex, hitFrame.id, {
              content: { type: 'image', photoId, fit: 'fill' },
            });
          }
          actions.selectFrame(hitFrame.id, pageIndex);
          flashFrame(hitFrame.id);
          return;
        }
        // Same photo dropped on its own frame — no-op, but acknowledge
        flashFrame(hitFrame.id);
        return;
      }

      onDropPhoto(photoId, pageIndex, x, y);
    },
    [
      screenToPage,
      onDropPhoto,
      state.doc,
      state.currentSpreadIndex,
      actions,
      hitTestFrame,
      flashFrame,
    ],
  );

  // Refresh the debounced end of the arrow-key undo transaction: one undo
  // step per continuous hold/burst, ending 600ms after the last step.
  const refreshNudgeTimer = useCallback(() => {
    if (nudgeTimerRef.current) clearTimeout(nudgeTimerRef.current);
    nudgeTimerRef.current = setTimeout(() => {
      // actionsRef (not the captured actions): the timer fires after
      // re-renders, and endTransaction must see the latest doc
      actionsRef.current.endTransaction();
      nudgeTxActiveRef.current = false;
      nudgeTimerRef.current = null;
    }, 600);
  }, []);

  // One ramp step of an arrow-key hold: grow the cumulative delta by the
  // hold-duration step (pre-clamped to the range captured at hold start),
  // move through dragSelection (shared snap + guide lines, grid fallback
  // off), and keep the undo transaction alive. Reads everything through
  // refs — the interval callback outlives the render that created it.
  const applyArrowStep = useCallback(
    (hold: NonNullable<typeof arrowHoldRef.current>) => {
      refreshNudgeTimer();
      const step = arrowStepForHold(performance.now() - hold.startTime, hold.shift);
      const dir = ARROW_DIRS[hold.key];
      const nextDx = Math.max(hold.minDx, Math.min(hold.maxDx, hold.cumDx + dir.x * step));
      const nextDy = Math.max(hold.minDy, Math.min(hold.maxDy, hold.cumDy + dir.y * step));
      if (nextDx === hold.cumDx && nextDy === hold.cumDy) return; // pinned at an edge
      // This tick's intended movement per axis drives the shared directional
      // snap rule: steps toward a guide may snap, steps away never re-snap —
      // a 1pt fine step escapes a snapped position immediately.
      const stepX = nextDx - hold.cumDx;
      const stepY = nextDy - hold.cumDy;
      hold.cumDx = nextDx;
      hold.cumDy = nextDy;
      actionsRef.current.dragSelection(hold.origin, hold.cumDx, hold.cumDy, {
        grid: false,
        stepX,
        stepY,
      });
    },
    [refreshNudgeTimer],
  );

  // End an arrow-key hold: stop the ramp timer, clamp/re-home any frame that
  // overhung its page during the hold (same cleanup as drag mouse-up), and
  // clear the guide lines. The undo transaction ends via its debounce
  // shortly after keyup, so a quick re-press stays one undo step.
  const stopArrowHold = useCallback(() => {
    const hold = arrowHoldRef.current;
    if (!hold) return;
    clearInterval(hold.timer);
    arrowHoldRef.current = null;
    actionsRef.current.finalizeDrag();
    actionsRef.current.clearSnapLines();
  }, []);

  // ── Keyboard ──
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      // Modal dialogs own the keyboard while open (RAC traps focus inside
      // them) — never nudge/delete frames behind a dialog.
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;

      // An open frame menu owns the keyboard: arrows navigate its items
      // (handled by RAC while focus is inside the menu) — never nudge/delete
      // frames or drop the selection while a menu is open. Escape closes the
      // menu here as a fallback for when focus has left the popover (e.g.
      // after clicking its padding), where RAC's own handler can't see it.
      if (openMenu) {
        if (e.key === 'Escape') setOpenMenu(null);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedFrames.length > 1) {
          // Multi-selection delete: remove all selected frames as one action
          actions.removeFrames(selectedFrames);
          e.preventDefault();
        } else if (selectedFrameId) {
          const frame = framesOfScope(
            state.doc.spreads[state.currentSpreadIndex],
            selectedPageIndex,
          )?.find((f) => f.id === selectedFrameId);
          if (frame?.content.type === 'image' && (frame.content as any).photoId) {
            // First delete clears the photo but keeps the (now empty) frame;
            // a second delete removes the empty frame entirely.
            actions.updateFrame(selectedPageIndex, selectedFrameId, {
              content: { type: 'image', fit: 'fill' } as any,
              constraints: undefined,
            });
          } else {
            actions.removeFrame(selectedPageIndex, selectedFrameId);
          }
          e.preventDefault();
        }
      } else if (e.key.startsWith('Arrow') && selectedFrames.length && !insideKey) {
        // Keyboard positioning. While crop mode is active on the selected
        // frame, arrows pan the photo content inside the frame (same document
        // writes as drag-to-pan: bakeAnchor + offsetX/Y; OS key-repeat drives
        // those steps, unchanged). Otherwise arrows move the frame selection
        // with a hold-to-accelerate ramp (arrowNudge.ts): steps are driven by
        // our own hold timer and OS repeat events (e.repeat) are ignored so
        // the two mechanisms never double-count. Every step routes through
        // dragSelection, so keyboard moves share drag's snapping and guide
        // lines; the grid fallback is off to keep free 1pt steps. One undo
        // entry per continuous hold (transaction ends 600ms after the last
        // step).
        e.preventDefault();
        const cropId = editingFrameId && editingFrameId === selectedFrameId ? editingFrameId : null;
        const cropFrame = cropId
          ? framesOfScope(state.doc.spreads[state.currentSpreadIndex], selectedPageIndex)?.find(
              (f) => f.id === cropId,
            )
          : undefined;
        if (cropId && cropFrame && cropFrame.content.type === 'image') {
          const step = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          if (!dx && !dy) return;
          if (!nudgeTxActiveRef.current) {
            actions.beginTransaction();
            nudgeTxActiveRef.current = true;
          }
          bakeAnchor(cropFrame, selectedPageIndex);
          actions.panContent(selectedPageIndex, cropId, dx, dy);
          refreshNudgeTimer();
          return;
        }
        const dir = ARROW_DIRS[e.key];
        if (!dir) return;
        if (e.repeat) {
          // OS repeat: our hold timer drives the steps — only track Shift
          // state changes so pressing/releasing Shift mid-hold still works.
          const hold = arrowHoldRef.current;
          if (hold && hold.key === e.key) hold.shift = e.shiftKey;
          return;
        }
        const held = arrowHoldRef.current;
        if (held && held.key === e.key) return; // already held — timer drives
        if (held) {
          // Arrow key changed mid-hold: switch direction and restart the ramp
          // (fine steps again); origin, cumulative delta and the single undo
          // transaction continue.
          held.key = e.key;
          held.shift = e.shiftKey;
          held.startTime = performance.now();
          applyArrowStep(held);
          return;
        }
        // Fresh hold: snapshot origins and the intersection clamp range (the
        // selection keeps its shape at borders and frames never cross the
        // gutter under the keyboard), begin the undo transaction, step once
        // now (a quick tap = exactly one base step), then run the ramp timer.
        const spread = state.doc.spreads[state.currentSpreadIndex];
        if (!spread) return;
        const origin = selectedFrames.flatMap((r) => {
          const f = framesOfScope(spread, r.pageIndex)?.find((fr) => fr.id === r.frameId);
          return f
            ? [
                {
                  frameId: r.frameId,
                  pageIndex: r.pageIndex,
                  x: f.x,
                  y: f.y,
                  width: f.width,
                  height: f.height,
                },
              ]
            : [];
        });
        if (!origin.length) return;
        const range = intersectionMoveRange(
          origin.map((o) => ({
            x: o.x,
            y: o.y,
            width: o.width,
            height: o.height,
            scopeWidth:
              o.pageIndex === SPREAD_FRAME_PAGE_INDEX
                ? spreadWidthOf(spread, state.doc.pageWidth, state.doc.spineWidth)
                : panelWidthPt(spread.pages[o.pageIndex].number),
          })),
          state.doc.pageHeight,
        );
        const hold = {
          key: e.key,
          shift: e.shiftKey,
          startTime: performance.now(),
          origin,
          cumDx: 0,
          cumDy: 0,
          minDx: range.minDx,
          maxDx: range.maxDx,
          minDy: range.minDy,
          maxDy: range.maxDy,
          timer: 0 as ReturnType<typeof setInterval>,
        };
        arrowHoldRef.current = hold;
        if (!nudgeTxActiveRef.current) {
          actions.beginTransaction();
          nudgeTxActiveRef.current = true;
        }
        applyArrowStep(hold);
        hold.timer = setInterval(() => applyArrowStep(hold), ARROW_HOLD_TICK_MS);
      } else if (e.key === 'Escape') {
        stopArrowHold();
        if (swapDrag) setSwapDrag(null);
        else if (editingFrameId) cancelEditMode();
        else actions.selectFrame(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        if (e.shiftKey) actions.redo();
        else actions.undo();
      }
    };
    // Keyup ends the hold only for the key that owns it; window blur and any
    // mousedown also end it (a lost keyup must never leave the ramp timer
    // running). Capture phase for mousedown: canvas/panel handlers stop
    // propagation and would swallow a bubble listener.
    const handleKeyUp = (e: KeyboardEvent) => {
      const hold = arrowHoldRef.current;
      if (hold && e.key === hold.key) stopArrowHold();
    };
    const handleHoldCancel = () => stopArrowHold();
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleHoldCancel);
    window.addEventListener('mousedown', handleHoldCancel, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleHoldCancel);
      window.removeEventListener('mousedown', handleHoldCancel, true);
    };
  }, [
    selectedFrameId,
    selectedPageIndex,
    selectedFrames,
    insideKey,
    actions,
    editingFrameId,
    cancelEditMode,
    swapDrag,
    openMenu,
    bakeAnchor,
    state.doc,
    state.currentSpreadIndex,
    panelWidthPt,
    applyArrowStep,
    stopArrowHold,
    refreshNudgeTimer,
  ]);

  // The keyboard effect above re-subscribes on every doc change (each ramp
  // step mutates the doc), so its cleanup must not kill an in-flight hold —
  // the hold timer is cleared here on unmount instead.
  useEffect(() => {
    return () => {
      if (arrowHoldRef.current) clearInterval(arrowHoldRef.current.timer);
      arrowHoldRef.current = null;
    };
  }, []);

  // Exit photo edit mode (accepting changes) when the selection moves elsewhere
  useEffect(() => {
    if (editingFrameId && selectedFrameId !== editingFrameId) exitEditMode();
  }, [selectedFrameId, editingFrameId, exitEditMode]);

  // A pinned canvas tooltip belongs to its frame — close it when the
  // selection or spread moves elsewhere (jump-to-page, arrow keys, …).
  // Clicking the badge itself selects its frame, which must NOT close it.
  useEffect(() => {
    setCanvasTooltip((cur) => {
      if (!cur) return cur;
      return cur.frameId === selectedFrameId &&
        cur.pageIndex === selectedPageIndex &&
        cur.spreadIndex === state.currentSpreadIndex
        ? cur
        : null;
    });
  }, [selectedFrameId, selectedPageIndex, state.currentSpreadIndex]);

  // ── Wheel zoom on photo while in edit mode (debounced transaction) ──
  const handlePhotoWheel = useCallback(
    (e: React.WheelEvent, frame: EditorFrame, pageIndex: number) => {
      if (editingFrameId !== frame.id || frame.content.type !== 'image') return;
      const content = frame.content;
      if (!content.photoId) return;
      e.stopPropagation();
      // Gesture-proportional zoom: the per-event factor derives from the
      // wheel delta magnitude (cropZoomFactor), so a trackpad gesture zooms
      // continuously instead of jumping in fixed 1.08x steps. Deliberately
      // NO magnetic snap to the fill position — scale 1 is the natural
      // clamp floor, and snapping made fine zooming around fill impossible.
      const cur = content.contentScale ?? 1;
      const k = clampCropScale(cur * cropZoomFactor(e.deltaY, e.deltaMode));
      if (k === cur) return;
      if (!wheelTxActive.current) {
        actions.beginTransaction();
        wheelTxActive.current = true;
      }
      bakeAnchor(frame, pageIndex);
      actions.setContentZoom(pageIndex, frame.id, k);
      if (wheelTxTimer.current) clearTimeout(wheelTxTimer.current);
      wheelTxTimer.current = setTimeout(() => {
        wheelTxActive.current = false;
        wheelTxTimer.current = null;
        actionsRef.current.endTransaction();
      }, 300);
    },
    [editingFrameId, actions, bakeAnchor],
  );

  // ── Wheel zoom ──
  // ── Wheel: pinch/Ctrl+wheel zooms at the cursor, plain wheel pans ──
  // Zoom keeps the content point under the cursor fixed (without a cursor,
  // the viewport center stays fixed). Derived from the spread transform:
  //   viewport = center - spreadSize/2 + pan + contentPoint*scale
  const zoomAtPoint = useCallback(
    (targetZoom: number, clientX?: number, clientY?: number) => {
      const clamped = Math.max(0.1, Math.min(10, targetZoom));
      const r = clamped / zoom;
      if (r === 1) return;
      const viewport = viewportRef.current;
      if (!viewport) {
        actions.setZoom(clamped);
        return;
      }
      const rect = viewport.getBoundingClientRect();
      const cx = clientX !== undefined ? clientX - rect.left - rect.width / 2 : 0;
      const cy = clientY !== undefined ? clientY - rect.top - rect.height / 2 : 0;
      actions.setZoom(clamped);
      actions.setPan(r * panX + (1 - r) * cx, r * panY + (1 - r) * cy);
    },
    [zoom, panX, panY, actions],
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      // Normalize delta units (0 = px, 1 = lines, 2 = pages)
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch or Ctrl/Cmd+wheel — zoom anchored at the cursor
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        zoomAtPoint(zoom * factor, e.clientX, e.clientY);
      } else {
        // Native scrolling — wheel/trackpad pans the canvas
        e.preventDefault();
        const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit;
        const dy = (e.shiftKey ? 0 : e.deltaY) * unit;
        actions.setPan(panX - dx, panY - dy);
      }
    },
    [zoom, panX, panY, actions, zoomAtPoint],
  );

  if (!currentSpread) {
    return (
      <div className="flex-1 flex items-center justify-center text-text-muted">
        No spread selected
      </div>
    );
  }

  const isCover = currentSpread.type === 'cover';
  const spineW = isCover ? (doc.spineWidth || 20) * PT_TO_PX * scale : 0;
  const pageW = doc.pageWidth * PT_TO_PX * scale;
  const pageH = doc.pageHeight * PT_TO_PX * scale;
  // Cover panels extend above/below the page area by the board overhang
  const ohPx = isCover ? COVER_OVERHANG_PT * PT_TO_PX * scale : 0;

  // Cover spreads: back cover + spine + front cover
  // Content spreads: 2 pages side by side
  const spreadW = isCover ? pageW * 2 + spineW : currentSpread.pages.length * pageW;
  const spreadH = pageH + 2 * ohPx;

  // Clamped pan — the spread can never leave the viewport entirely
  const viewW = viewportRef.current?.clientWidth ?? 0;
  const viewH = viewportRef.current?.clientHeight ?? 0;
  const effPanX = clampPan(panX, spreadW, viewW);
  const effPanY = clampPan(panY, spreadH, viewH);

  // Panel widths for rendering
  const getPanelWidth = (pageIndex: number): number => {
    if (!isCover) return pageW;
    if (pageIndex === 1) return spineW; // spine is the middle panel
    return pageW; // back and front covers are full page width
  };

  // Panel labels for cover spreads
  const getPanelLabel = (page: EditorPage, pageIndex: number): string => {
    if (!isCover) return `Page ${page.number}`;
    if (pageIndex === 0) return 'Backside';
    if (pageIndex === 1) return ''; // spine has no label (vertical text instead)
    return 'Cover';
  };

  // Union bbox of the multi-selection, in spread-container px. Drawn as an
  // overlay around the OUTER edges of all selected frames (possibly spanning
  // the gutter) so it is visually clear that the outer edges are what
  // snapping/anchoring uses. Visual only (pointer-events none) — dragging
  // still works by grabbing any selected frame.
  const unionBox = (() => {
    if (selectedFrames.length < 2 || !currentSpread) return null;
    const offs: number[] = [];
    let acc = 0;
    currentSpread.pages.forEach((_p, i) => {
      offs.push(acc);
      acc += getPanelWidth(i);
    });
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const r of selectedFrames) {
      // Spread-scope refs resolve in spread.frames with offset 0 (their
      // geometry is already in spread coordinates).
      const f = framesOfScope(currentSpread, r.pageIndex)?.find((fr) => fr.id === r.frameId);
      if (!f) continue;
      const sx =
        (r.pageIndex === SPREAD_FRAME_PAGE_INDEX ? 0 : offs[r.pageIndex]) + f.x * PT_TO_PX * scale;
      const sy = ohPx + f.y * PT_TO_PX * scale;
      minX = Math.min(minX, sx);
      maxX = Math.max(maxX, sx + f.width * PT_TO_PX * scale);
      minY = Math.min(minY, sy);
      maxY = Math.max(maxY, sy + f.height * PT_TO_PX * scale);
    }
    if (!isFinite(minX)) return null;
    const pad = 5;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
  })();

  // Frame border as { color, width, dashed } — drawn as an overlay CHILD (an
  // inset box-shadow paints below the <img> and is invisible on filled photo
  // frames), which also allows per-side control for the cover overhang
  // extension. Null = no visible border (unselected, idle frame).
  // Selected idle = dashed accent outline; actively manipulating (move-drag,
  // resize, crop-mode pan/zoom) = thick solid accent outline.
  const frameBorderState = (
    frame: EditorFrame,
    pageIndex: number,
  ): { color: string; width: number; dashed?: boolean } | null => {
    if (swapDrag?.targetFrameId === frame.id) return { color: 'var(--color-accent)', width: 3 };
    if (swapDrag?.frameId === frame.id) return { color: 'var(--color-accent-strong)', width: 2 };
    if (frame.id === highlightedFrameId) return { color: 'var(--color-accent)', width: 3 };
    if (dragOverFrameId === frame.id) return { color: 'var(--color-accent)', width: 2 };
    if (flashFrameId === frame.id) return { color: 'var(--color-accent-strong)', width: 2 };
    if (frame.id === selectedFrameId && pageIndex === selectedPageIndex) {
      const manipulating =
        (isDragging && !!dragOriginRef.current?.frames?.some((f) => f.frameId === frame.id)) ||
        !!isResizing ||
        isPanningContent ||
        editingFrameId === frame.id;
      return manipulating
        ? { color: 'var(--color-accent-strong)', width: 3 }
        : { color: 'var(--color-accent-strong)', width: 2, dashed: true };
    }
    return null;
  };

  // Cover board overhang: edge-touching image frames extend through it at
  // export. The border overlay omits those sides; panel-level segments
  // complete the outline out to the board edges.
  const coverExtension = (frame: EditorFrame): { top: boolean; bottom: boolean } => {
    if (!isCover || ohPx <= 0 || frame.content.type !== 'image')
      return { top: false, bottom: false };
    return { top: frame.y <= 0.5, bottom: frame.y + frame.height >= doc.pageHeight - 0.5 };
  };

  // Spine fold guides (editor-only, nothing prints): the calculated spine
  // width already INCLUDES the folded strips at each side of the spine
  // panel — the flat, readable spine area is what remains between the two
  // fold lines. Strip width depends on the binding (hard cover ~8mm, soft
  // cover ~3mm); spiral/saddle have no spine folds. Each fold strip is
  // delimited by its panel edge + its fold line — the double-line look
  // Saal Digital's cover templates show.
  const spineIdx = isCover ? currentSpread.pages.findIndex((p) => p.number === -1) : -1;
  const foldPt = isCover ? (SPINE_FOLD_PT[doc.binding ?? 'layflat'] ?? 0) : 0;
  const foldPx = foldPt * PT_TO_PX * scale;
  const spineX =
    spineIdx > 0
      ? currentSpread.pages.slice(0, spineIdx).reduce((n, _p, i) => n + getPanelWidth(i), 0)
      : 0;
  const showFoldGuides =
    showGuides && !openMenu && spineIdx >= 0 && foldPx > 0 && spineW > 2 * foldPx + 2;

  // Move-drag lift: while a frame is being move-dragged it may overhang the
  // gutter; the page unclips (see page overflow above) and the frame is
  // lifted above the sibling page so it glides across instead of jumping.
  const moveDragActive = isDragging && !!dragOriginRef.current?.frames?.length;
  const draggedFrameIds = new Set<string>();
  if (moveDragActive) {
    for (const f of dragOriginRef.current?.frames ?? []) draggedFrameIds.add(f.frameId);
  }

  return (
    <div
      ref={viewportRef}
      className="flex-1 overflow-hidden relative bg-canvas-bg select-none"
      style={{
        backgroundImage: 'radial-gradient(circle, var(--color-canvas-dot) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
        touchAction: 'none',
        cursor: swapDrag ? 'copy' : undefined,
      }}
      onMouseDown={handleCanvasMouseDown}
      onWheel={handleWheel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Spread-level print guides — outer edges only (layflat binding).
          Hidden while a menu is open: this SVG stacks above the pages
          container and would draw over open dropdowns. */}
      {showGuides && doc.bleed > 0 && !openMenu && (
        <svg
          className="absolute top-0 left-0 pointer-events-none z-[2]"
          width={spreadW}
          height={spreadH}
          style={{
            transform: `translate(${viewW / 2 - spreadW / 2 + effPanX}px, ${viewH / 2 - spreadH / 2 + effPanY}px)`,
          }}
        >
          {/* Bleed line — outer edge of entire spread */}
          <rect
            x={doc.bleed * PT_TO_PX * scale}
            y={doc.bleed * PT_TO_PX * scale}
            width={spreadW - 2 * doc.bleed * PT_TO_PX * scale}
            height={spreadH - 2 * doc.bleed * PT_TO_PX * scale}
            fill="none"
            stroke="rgba(230, 57, 70, 0.5)"
            strokeWidth={1}
            strokeDasharray="6 4"
          />
          {/* Safe zone — inside entire spread */}
          <rect
            x={(doc.bleed + 28.35) * PT_TO_PX * scale}
            y={(doc.bleed + 28.35) * PT_TO_PX * scale}
            width={spreadW - 2 * (doc.bleed + 28.35) * PT_TO_PX * scale}
            height={spreadH - 2 * (doc.bleed + 28.35) * PT_TO_PX * scale}
            fill="none"
            stroke="rgba(91, 141, 239, 0.4)"
            strokeWidth={1}
            strokeDasharray="4 4"
          />
        </svg>
      )}

      {/* Spine fold guides — dashed lines inside the spine panel delimiting
          the flat readable spine area (editor-only, nothing prints) */}
      {showFoldGuides && (
        <svg
          className="absolute top-0 left-0 pointer-events-none z-[2]"
          width={spreadW}
          height={spreadH}
          style={{
            transform: `translate(${viewW / 2 - spreadW / 2 + effPanX}px, ${viewH / 2 - spreadH / 2 + effPanY}px)`,
          }}
        >
          <line
            x1={spineX + foldPx}
            y1={0}
            x2={spineX + foldPx}
            y2={spreadH}
            stroke="rgba(224, 162, 60, 0.8)"
            strokeWidth={1}
            strokeDasharray="5 4"
          />
          <line
            x1={spineX + spineW - foldPx}
            y1={0}
            x2={spineX + spineW - foldPx}
            y2={spreadH}
            stroke="rgba(224, 162, 60, 0.8)"
            strokeWidth={1}
            strokeDasharray="5 4"
          />
        </svg>
      )}

      <div
        className="absolute top-0 left-0 flex"
        style={{
          width: spreadW,
          height: spreadH,
          filter: 'drop-shadow(0 4px 32px rgba(0,0,0,0.6))',
          transform: `translate(${viewW / 2 - spreadW / 2 + effPanX}px, ${viewH / 2 - spreadH / 2 + effPanY}px)`,
        }}
      >
        {currentSpread.pages.map((page, pageIndex) => {
          const panelW = getPanelWidth(pageIndex);
          const panelLabel = getPanelLabel(page, pageIndex);
          // While a menu is open on this page, let it escape the page clip
          const pageMenuOpen =
            openMenu !== null && page.frames.some((f) => f.id === openMenu.frameId);
          return (
            <div
              key={page.id}
              className="relative flex-shrink-0 bg-white"
              style={{ width: panelW, height: pageH + 2 * ohPx }}
            >
              {/* Page content (clipped) — offset down by the cover overhang */}
              <div
                className="page-bg bg-white relative w-full"
                style={{
                  // While a frame is being move-dragged, unclip the pages so
                  // it glides across the gutter instead of being cut in half
                  // (re-homing happens once on mouse-up, in finalizeDrag).
                  overflow: pageMenuOpen || moveDragActive ? 'visible' : 'hidden',
                  height: pageH,
                  marginTop: ohPx,
                  outline:
                    dragOverPage === pageIndex ? '2px dashed var(--color-accent)' : undefined,
                  outlineOffset: dragOverPage === pageIndex ? '4px' : undefined,
                }}
                onDragOver={(e) => handleDragOver(e, pageIndex)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, pageIndex)}
              >
                {/* Grid guides */}
                {showGuides && snapToGrid && (
                  <svg
                    className="absolute top-0 left-0 pointer-events-none z-[1]"
                    width={pageW}
                    height={pageH}
                  >
                    {Array.from({ length: Math.floor(doc.pageWidth / gridSize) + 1 }, (_, i) => (
                      <line
                        key={`v${i}`}
                        x1={i * gridSize * PT_TO_PX * scale}
                        y1={0}
                        x2={i * gridSize * PT_TO_PX * scale}
                        y2={pageH}
                        stroke="rgba(0,0,0,0.06)"
                        strokeWidth={0.5}
                      />
                    ))}
                    {Array.from({ length: Math.floor(doc.pageHeight / gridSize) + 1 }, (_, i) => (
                      <line
                        key={`h${i}`}
                        x1={0}
                        y1={i * gridSize * PT_TO_PX * scale}
                        x2={pageW}
                        y2={i * gridSize * PT_TO_PX * scale}
                        stroke="rgba(0,0,0,0.06)"
                        strokeWidth={0.5}
                      />
                    ))}
                  </svg>
                )}

                {/* Frames */}
                {page.frames
                  .slice()
                  .sort((a, b) => a.zIndex - b.zIndex)
                  .map((frame) => {
                    const isSelected =
                      (frame.id === selectedFrameId && pageIndex === selectedPageIndex) ||
                      selectedFrames.some(
                        (f) => f.frameId === frame.id && f.pageIndex === pageIndex,
                      );
                    // Multi-selection: individual chrome (handles, toolbars,
                    // badges) is hidden and a union bbox around the outer
                    // edges is drawn instead — it makes clear that the OUTER
                    // edges are what snapping/anchoring uses. Membership stays visible via frame borders.
                    const isMulti = selectedFrames.length > 1;
                    const isEditing = frame.id === editingFrameId;
                    // While this frame's menu is open, let the menu escape the
                    // frame's clip and lift the whole frame above siblings so
                    // the dropdown is never cut off or painted over.
                    const menuOpenHere = openMenu?.frameId === frame.id;
                    const photo =
                      frame.content.type === 'image'
                        ? state.photos.find((p) => p.id === (frame.content as any).photoId)
                        : undefined;
                    const geo = photo ? getImageGeometry(frame, photo) : null;
                    // Effective print resolution — warn below 300 dpi (Saal target)
                    const printDpi =
                      photo && frame.content.type === 'image'
                        ? effectivePrintDpi(frame, photo)
                        : null;
                    // WYSIWYG overflow: selected/editing image frames show the photo
                    // extending beyond the frame (dimmed), without changing the view
                    const showOverflow = (isSelected || isEditing) && !!geo && !!photo;
                    const isSwapTarget = swapDrag?.targetFrameId === frame.id;
                    const border = frameBorderState(frame, pageIndex);
                    const ext = coverExtension(frame);
                    // Viewport-aware toolbar placement — the shared rule
                    // (toolbarFlipsLeft, frameScope.ts): the right-anchored
                    // toolbar extends leftward inside the frame, so it flips
                    // left only when the frame's right edge is past the
                    // viewport's right edge.
                    const pageOffsetPx = currentSpread.pages
                      .slice(0, pageIndex)
                      .reduce((n, _p, i) => n + getPanelWidth(i), 0);
                    const spreadOffsetX = viewW / 2 - spreadW / 2 + effPanX;
                    const frameRightViewport =
                      spreadOffsetX + pageOffsetPx + (frame.x + frame.width) * PT_TO_PX * scale;
                    const flipToolbarLeft = toolbarFlipsLeft(frameRightViewport, viewW);
                    return (
                      <div
                        key={frame.id}
                        data-frame-id={frame.id}
                        data-page-index={pageIndex}
                        ref={(el) => {
                          const key = fkey(pageIndex, frame.id);
                          if (el) frameRefs.current.set(key, el);
                          else frameRefs.current.delete(key);
                        }}
                        role="group"
                        aria-label={frameLabel(pageIndex, frame)}
                        tabIndex={0}
                        onFocus={(e) => {
                          const key = fkey(pageIndex, frame.id);
                          setActiveFrameKey(key);
                          // Selection follows keyboard focus — tabbing
                          // through a frame's actions must activate the frame.
                          actions.selectFrame(frame.id, pageIndex);
                          const t = e.target as HTMLElement;
                          // Inline text editing (textarea) has its own
                          // context — clear the hint. Bubble selects/buttons
                          // count as stepped-inside chrome.
                          if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') {
                            setKeyHint(null);
                          } else {
                            setKeyHint(
                              e.target === e.currentTarget
                                ? {
                                    mode: 'card',
                                    label: frameLabel(pageIndex, frame),
                                    source: 'frames',
                                  }
                                : {
                                    mode: 'inside',
                                    label: frameLabel(pageIndex, frame),
                                    source: 'frames',
                                  },
                            );
                          }
                        }}
                        onBlur={(e) => {
                          const rt = e.relatedTarget as HTMLElement | null;
                          // The text format bubble renders at panel level
                          // (outside the frame element) — focus moving there
                          // is still "inside" the frame's chrome.
                          const leftFrame =
                            !e.currentTarget.contains(rt) && !rt?.closest?.('[data-format-bubble]');
                          if (leftFrame) {
                            setInsideFrameKey((cur) =>
                              cur === fkey(pageIndex, frame.id) ? null : cur,
                            );
                            setKeyHint(null);
                          }
                        }}
                        onKeyDown={(e) => {
                          const key = fkey(pageIndex, frame.id);
                          if (e.target !== e.currentTarget) {
                            // Keys from chrome actions: Escape steps out; Tab
                            // past the last action steps out too (photo grid
                            // parity). Everything else stays with the actions.
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              stepOutFrame(key);
                            } else if (e.key === 'Tab' && !e.shiftKey) {
                              const acts = e.currentTarget.querySelectorAll('[data-frame-action]');
                              const last = acts[acts.length - 1];
                              if (last && e.target === last) {
                                e.preventDefault();
                                e.stopPropagation();
                                // Pinned photo tooltip open (e.g. mouse-opened):
                                // Tab enters it instead of stepping out, so
                                // keyboard can continue from a mouse open.
                                const tipAction = canvasTooltip
                                  ? document.querySelector<HTMLElement>(
                                      '[data-photo-tooltip] [data-tooltip-action]',
                                    )
                                  : null;
                                if (tipAction) tipAction.focus();
                                else stepOutFrame(key);
                              }
                            }
                            return;
                          }
                          // Arrows are deliberately NOT handled here: they
                          // nudge the selected frame via the window handler
                          // (PowerPoint model). Tab/Shift+Tab cycle frames
                          // natively (every frame is tabbable, DOM order).
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            stepInsideFrame(key);
                          }
                        }}
                        onMouseDownCapture={(e) => {
                          // Mouse and keyboard must not work independently:
                          // clicking a frame gives it DOM focus so arrows
                          // nudge it and Enter/Tab continue from it.
                          const t = e.target as HTMLElement;
                          if (
                            t.closest(
                              'button, select, textarea, input, [data-frame-action], [data-frame-menu-trigger], [data-format-bubble]',
                            )
                          )
                            return;
                          const key = fkey(pageIndex, frame.id);
                          setActiveFrameKey(key);
                          frameRefs.current.get(key)?.focus({ preventScroll: true });
                        }}
                        onMouseEnter={() => setHoveredFrameId(frame.id)}
                        onMouseLeave={() =>
                          setHoveredFrameId((cur) => (cur === frame.id ? null : cur))
                        }
                        className={`absolute box-border group`}
                        style={{
                          left: frame.x * PT_TO_PX * scale,
                          top: frame.y * PT_TO_PX * scale,
                          width: frame.width * PT_TO_PX * scale,
                          height: frame.height * PT_TO_PX * scale,
                          zIndex: menuOpenHere
                            ? 999
                            : draggedFrameIds.has(frame.id)
                              ? 300
                              : showOverflow
                                ? 100 + frame.zIndex
                                : frame.zIndex,
                          // Selected text frames also need visible overflow: the
                          // resize handles sit half outside the frame and were
                          // clipped by overflow:hidden (showOverflow is image-only).
                          // Text itself still clips via the content div's own overflow.
                          // Chrome (toolbar/info pill) may extend past small
                          // frames — the frame stays unclipped whenever chrome
                          // can show; the photo itself is clipped by the
                          // content wrapper below (except the intentional
                          // showOverflow ghost on selection/editing).
                          overflow:
                            showOverflow ||
                            menuOpenHere ||
                            draggedFrameIds.has(frame.id) ||
                            (isSelected && frame.content.type === 'text') ||
                            hoveredFrameId === frame.id ||
                            activeFrameKey === fkey(pageIndex, frame.id)
                              ? 'visible'
                              : 'hidden',
                          // Frame rotation (e.g. 90° vertical spine text) — rotates
                          // about the frame center like the PDF export does
                          transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
                          cursor: isSwapTarget
                            ? 'copy'
                            : isPanningContent
                              ? 'grabbing'
                              : isEditing
                                ? 'grab'
                                : frame.content.type === 'text'
                                  ? 'text'
                                  : 'move',
                        }}
                        onMouseDown={(e) => handleFrameMouseDown(e, frame, pageIndex)}
                        onWheel={(e) => handlePhotoWheel(e, frame, pageIndex)}
                      >
                        {frame.content.type === 'image' && (
                          <div
                            className="absolute inset-0"
                            style={{ overflow: showOverflow ? 'visible' : 'hidden' }}
                          >
                            {(() => {
                              const content = frame.content;
                              const src = content.src ?? photo?.thumbnailUrl;

                              if (!src) {
                                return (
                                  <div className="w-full h-full flex items-center justify-center bg-[#f0f0f0]">
                                    <ImageIcon size={24} className="text-text-muted" />
                                  </div>
                                );
                              }

                              if (geo) {
                                // Explicit geometry — pixel-identical to object-fit rendering,
                                // but the photo can overflow the frame when selected/editing.
                                // Content rotation rotates the photo inside the frame.
                                const u = PT_TO_PX * scale;
                                const imgStyle: React.CSSProperties = rotatedImgStyle(
                                  geo,
                                  u,
                                  getContentRotation(frame),
                                  !!(frame.content as any).mirrorX,
                                  !!(frame.content as any).mirrorY,
                                );
                                return (
                                  <>
                                    {/* Ghost: the full photo — strong while repositioning
                                (edit mode), a subtle hint on plain selection.
                                Outline marks the actual photo circumference. */}
                                    <img
                                      src={src}
                                      className="absolute pointer-events-none select-none"
                                      style={{
                                        ...imgStyle,
                                        opacity: showOverflow ? (isEditing ? 0.85 : 0.3) : 1,
                                        outline: showOverflow
                                          ? '1px solid rgba(255,255,255,0.55)'
                                          : undefined,
                                      }}
                                      draggable={false}
                                      onError={() => handleImgError(frame.id, src)}
                                    />
                                    {showOverflow && (
                                      <>
                                        {/* Full-opacity copy clipped to the frame (the viewbox) */}
                                        <div
                                          className="absolute inset-0 overflow-hidden pointer-events-none"
                                          style={{ zIndex: 5 }}
                                        >
                                          <img
                                            src={src}
                                            className="absolute select-none"
                                            style={imgStyle}
                                            draggable={false}
                                            onError={() => handleImgError(frame.id, src)}
                                          />
                                        </div>
                                        {/* Frame boundary — the crop region */}
                                        <div
                                          className="absolute inset-0 pointer-events-none"
                                          style={{
                                            zIndex: 6,
                                            outline: isEditing
                                              ? '1.5px dashed rgba(255,255,255,0.95)'
                                              : '1px dashed rgba(255,255,255,0.75)',
                                            outlineOffset: -1,
                                          }}
                                        />
                                      </>
                                    )}
                                  </>
                                );
                              }

                              // Fallback (stretch fit / unknown dimensions): classic object-fit
                              return (
                                <img
                                  src={src}
                                  className="absolute inset-0 w-full h-full pointer-events-none"
                                  style={{
                                    objectFit:
                                      content.fit === 'fill'
                                        ? 'cover'
                                        : content.fit === 'fit'
                                          ? 'contain'
                                          : 'fill',
                                    objectPosition: 'center center',
                                  }}
                                  draggable={false}
                                  onError={() => handleImgError(frame.id, src)}
                                />
                              );
                            })()}
                          </div>
                        )}
                        {frame.content.type === 'text' &&
                          (() => {
                            // Text layout mirrors the PDF export math exactly
                            // (renderTextFrame in core/export/pdf.ts): 3pt padding,
                            // baseline pad + 0.9em, line-height 1.3 — all scaled
                            // with zoom so the view is WYSIWYG at every zoom level.
                            // Theme master: style refs resolve against the document's
                            // style collection, inline props win. Display only —
                            // content updates spread `raw`, never the resolved copy,
                            // so style props are not baked into inline content.
                            const raw = frame.content as any;
                            const c = { ...raw, ...resolveTextStyle(styleDoc, frame.content) };
                            const fontSizePt = c.fontSize ?? 14;
                            const padPt = 3;
                            const lineHeightPt = fontSizePt * (c.lineHeight ?? 1.3);
                            const u = PT_TO_PX * scale;
                            const align = (c.textAlign ?? 'left') as 'left' | 'center' | 'right';
                            const rawText = String(c.text ?? '');
                            const lines = (
                              c.textTransform === 'uppercase' ? rawText.toUpperCase() : rawText
                            ).split('\n');
                            return (
                              <div
                                className="overflow-hidden w-full h-full relative"
                                style={{ cursor: 'text', color: c.color ?? '#1a1a1a' }}
                                // Inline text editing starts on a single click (see handleMouseUp
                                // click detection) — no double-click handler needed.
                              >
                                {editingTextId === frame.id ? (
                                  // Inline editor — matches the frame's text style
                                  <textarea
                                    autoFocus
                                    ref={(el) => {
                                      // Default the cursor to the END of the text
                                      // when editing starts (last position is the
                                      // common case; first position is rare).
                                      if (el)
                                        setTimeout(() => {
                                          const len = el.value.length;
                                          el.setSelectionRange(len, len);
                                        }, 0);
                                    }}
                                    value={String(c.text ?? '')}
                                    onChange={(e) =>
                                      actions.updateFrameLive(pageIndex, frame.id, {
                                        content: { ...raw, text: e.target.value },
                                      })
                                    }
                                    onBlur={() => {
                                      actions.endTransaction();
                                      setEditingTextId(null);
                                    }}
                                    onKeyDown={(e) => {
                                      e.stopPropagation();
                                      if (e.key === 'Escape') e.currentTarget.blur();
                                    }}
                                    onMouseDown={(e) => {
                                      // While editing, the textarea covers the
                                      // whole frame. The move-ring bands sit
                                      // above it and handle edge grabs; this
                                      // bubbling is a fallback for any edge
                                      // point the bands miss. Interior clicks
                                      // keep native text behavior.
                                      const frameEl =
                                        (e.currentTarget as HTMLElement).closest?.(
                                          '[data-frame-id]',
                                        ) ?? e.currentTarget;
                                      const rect = (frameEl as HTMLElement).getBoundingClientRect();
                                      const EDGE = 12;
                                      const nearEdge =
                                        e.clientX - rect.left < EDGE ||
                                        rect.right - e.clientX < EDGE ||
                                        e.clientY - rect.top < EDGE ||
                                        rect.bottom - e.clientY < EDGE;
                                      if (!nearEdge) e.stopPropagation();
                                    }}
                                    onDoubleClick={(e) => e.stopPropagation()}
                                    // overflow-hidden: the box model (3pt padding
                                    // + 1.3x line-height) slightly exceeds tightly
                                    // sized frames, which made WebKit render a dark
                                    // scrollbar bar at the frame's right edge while
                                    // editing. Clipping matches the non-editing
                                    // WYSIWYG view; the caret still scrolls into
                                    // view while typing.
                                    className="absolute inset-0 w-full h-full resize-none outline-none bg-white/85 overflow-hidden"
                                    style={{
                                      fontSize: fontSizePt * u,
                                      lineHeight: `${lineHeightPt * u}px`,
                                      fontFamily: c.fontFamily ?? 'Inter',
                                      fontWeight: c.fontWeight ?? 'normal',
                                      fontStyle: c.fontStyle ?? 'normal',
                                      textAlign: align,
                                      color: c.color ?? '#1a1a1a',
                                      // Letter-spacing shows while editing; text-transform
                                      // does not (the textarea edits the raw text).
                                      letterSpacing: c.letterSpacing
                                        ? `${c.letterSpacing}em`
                                        : undefined,
                                      padding: padPt * u,
                                    }}
                                  />
                                ) : !c.text ? (
                                  <span
                                    style={{
                                      color: '#999',
                                      fontStyle: 'italic',
                                      fontSize: fontSizePt * u,
                                      position: 'absolute',
                                      top: padPt * u,
                                      left: padPt * u,
                                    }}
                                  >
                                    Text
                                  </span>
                                ) : (
                                  lines.map((line, i) => (
                                    <div
                                      key={i}
                                      style={{
                                        position: 'absolute',
                                        top: (padPt + i * lineHeightPt) * u,
                                        left: padPt * u,
                                        right: padPt * u,
                                        textAlign: align,
                                        fontSize: fontSizePt * u,
                                        lineHeight: `${lineHeightPt * u}px`,
                                        fontFamily: c.fontFamily ?? 'Inter',
                                        fontWeight: c.fontWeight ?? 'normal',
                                        fontStyle: c.fontStyle ?? 'normal',
                                        letterSpacing: c.letterSpacing
                                          ? `${c.letterSpacing}em`
                                          : undefined,
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                      }}
                                    >
                                      {line}
                                    </div>
                                  ))
                                )}
                              </div>
                            );
                          })()}

                        {/* Broken image indicator — silent empty frames are
                        confusing; make load failures visible. */}
                        {frame.content.type === 'image' &&
                          !isEditing &&
                          failedImageFrames.has(frame.id) && (
                            <div
                              className="absolute top-1 left-1 z-[140] flex items-center gap-1 bg-red-500/90 text-white text-[10px] font-medium px-1.5 py-0.5 rounded pointer-events-none"
                              title="Image failed to load — check the file path"
                            >
                              <AlertTriangle size={10} />
                              image failed to load
                            </div>
                          )}

                        {/* Shared frame chrome (hover toolbar + photo info
                            pill) — ONE component for page frames and spread
                            frames, so the chrome cannot diverge between
                            scopes. */}
                        <FrameChrome
                          frame={frame}
                          pageIndex={pageIndex}
                          photo={photo}
                          geo={geo}
                          printDpi={printDpi}
                          flipLeft={flipToolbarLeft}
                          isSelected={isSelected}
                          isEditing={isEditing}
                          isMulti={isMulti}
                          menuOpenHere={menuOpenHere}
                          hoveredFrameId={hoveredFrameId}
                          openMenu={openMenu}
                          setOpenMenu={setOpenMenu}
                          actions={actions}
                          insideKey={insideKey}
                          onEditPhoto={enterEditMode}
                          onToggleTooltip={toggleCanvasTooltip}
                          onKeyboardOpen={() => setPendingTooltipFocus(true)}
                        />

                        {isEditing && (
                          // Crop mode pill — the shared CropModePill (same
                          // component the spread-frame path uses): top-center
                          // accent pill with a label, so the mode is obvious
                          // vs. the regular frame controls. Context hints
                          // live in the bottom status bar.
                          <CropModePill
                            frame={frame}
                            onAccept={() => exitEditMode()}
                            onCancel={() => cancelEditMode()}
                            onFill={() => restoreFill(frame, pageIndex)}
                          />
                        )}

                        {/* Frame border — overlay child (an inset box-shadow
                        paints below the <img> and is invisible on filled
                        photo frames). Per-side widths: sides that extend
                        through the cover overhang are omitted here and
                        completed by the panel-level overhang segments, so
                        the outline is one clean rectangle out to the board
                        edges (no double lines at the content boundary). */}
                        {border && (
                          <div
                            className="absolute inset-0 pointer-events-none z-[90]"
                            style={{
                              borderStyle: border.dashed ? 'dashed' : 'solid',
                              borderColor: border.color,
                              borderWidth: border.width,
                              borderTopWidth: ext.top ? 0 : border.width,
                              borderBottomWidth: ext.bottom ? 0 : border.width,
                              boxSizing: 'border-box',
                              transition: 'border-color 0.8s',
                            }}
                          />
                        )}

                        {/* Move ring for text frames — four edge bands (6px
                            out / 10px in) with a stable move cursor and their
                            own mousedown. Reliable edge grabbing independent
                            of the textarea and of re-renders — edge moving
                            was unreliable after typing or resizing. Sits
                            below the resize handles (z-100)
                            so corners still resize. */}
                        {frame.content.type === 'text' &&
                          [
                            { left: -6, right: -6, top: -6, height: 16 },
                            { left: -6, right: -6, bottom: -6, height: 16 },
                            { top: -6, bottom: -6, left: -6, width: 16 },
                            { top: -6, bottom: -6, right: -6, width: 16 },
                          ].map((band, bi) => (
                            <div
                              key={`moveband-${bi}`}
                              className="absolute z-[95]"
                              style={{ ...band, cursor: 'move' }}
                              onMouseDown={(e) => handleFrameMouseDown(e, frame, pageIndex)}
                            />
                          ))}

                        {/* Resize handles — 20px hit area around a 10px visual
                        dot so the handles are reliably hittable even at
                        10px visual size. Hidden during
                        multi-select: the union bbox represents the selection. */}
                        {isSelected &&
                          !isMulti &&
                          RESIZE_HANDLES.map((handle) => (
                            <div
                              key={handle}
                              className="absolute z-[100] flex items-center justify-center"
                              style={{
                                ...getHandleHitArea(handle),
                                cursor: HANDLE_CURSORS[handle],
                              }}
                              onMouseDown={(e) => handleResizeMouseDown(e, handle, pageIndex)}
                            >
                              <div
                                className="w-2.5 h-2.5 bg-white border-2 rounded-sm pointer-events-none"
                                style={{ borderColor: 'var(--color-accent-strong)' }}
                              />
                            </div>
                          ))}
                      </div>
                    );
                  })}

                {/* Snap guide lines */}
                {snapLines
                  .filter((line) => line.pageIndex === pageIndex)
                  .map((line, i) =>
                    line.orientation === 'vertical' ? (
                      <div
                        key={`snap-v-${i}`}
                        className="absolute top-0 bottom-0 w-px pointer-events-none z-[200]"
                        style={{
                          left: line.position * PT_TO_PX * scale,
                          backgroundColor: 'var(--color-snap-guide)',
                          boxShadow: '0 0 4px var(--color-snap-guide)',
                        }}
                      />
                    ) : (
                      <div
                        key={`snap-h-${i}`}
                        className="absolute left-0 right-0 h-px pointer-events-none z-[200]"
                        style={{
                          top: line.position * PT_TO_PX * scale,
                          backgroundColor: 'var(--color-snap-guide)',
                          boxShadow: '0 0 4px var(--color-snap-guide)',
                        }}
                      />
                    ),
                  )}

                {/* Photo content snap guides (while panning a photo in edit mode) */}
                {contentGuides && contentGuides.pageIndex === pageIndex && (
                  <>
                    {contentGuides.x !== undefined && (
                      <div
                        className="absolute top-0 bottom-0 w-px pointer-events-none z-[200]"
                        style={{
                          left: contentGuides.x * PT_TO_PX * scale,
                          backgroundColor: 'var(--color-snap-guide)',
                          boxShadow: '0 0 4px var(--color-snap-guide)',
                        }}
                      />
                    )}
                    {contentGuides.y !== undefined && (
                      <div
                        className="absolute left-0 right-0 h-px pointer-events-none z-[200]"
                        style={{
                          top: contentGuides.y * PT_TO_PX * scale,
                          backgroundColor: 'var(--color-snap-guide)',
                          boxShadow: '0 0 4px var(--color-snap-guide)',
                        }}
                      />
                    )}
                  </>
                )}
              </div>

              {/* Cover overhang strips — edge-touching photos visibly extend
                through the board overhang, exactly like the PDF export
                extends them (no white slivers on the wrapped edges). */}
              {isCover &&
                ohPx > 0 &&
                page.frames.map((frame) => {
                  if (frame.content.type !== 'image') return null;
                  const content = frame.content as any;
                  const photo = state.photos.find((p) => p.id === content.photoId);
                  const src = content.src ?? photo?.thumbnailUrl;
                  if (!src || !photo) return null;
                  if (!getImageGeometry(frame, photo)) return null;
                  const u = PT_TO_PX * scale;
                  const rot = getContentRotation(frame);
                  const touchTop = frame.y <= 0.5;
                  const touchBottom = frame.y + frame.height >= doc.pageHeight - 0.5;
                  if (!touchTop && !touchBottom) return null;
                  const strips = [];
                  if (touchTop) {
                    // Extended frame origin sits exactly at the panel top edge
                    const ext = {
                      ...frame,
                      y: -COVER_OVERHANG_PT,
                      height: frame.height + COVER_OVERHANG_PT,
                    };
                    const geoExt = getImageGeometry(ext, photo);
                    if (geoExt)
                      strips.push(
                        <div
                          key={`${frame.id}-oh-top`}
                          className="absolute overflow-hidden pointer-events-none"
                          style={{
                            left: frame.x * u,
                            top: 0,
                            width: frame.width * u,
                            height: ohPx,
                          }}
                        >
                          <img
                            src={src}
                            className="absolute select-none"
                            style={rotatedImgStyle(
                              geoExt,
                              u,
                              rot,
                              !!(frame.content as any).mirrorX,
                              !!(frame.content as any).mirrorY,
                            )}
                            draggable={false}
                          />
                        </div>,
                      );
                  }
                  if (touchBottom) {
                    const ext = { ...frame, height: frame.height + COVER_OVERHANG_PT };
                    const geoExt = getImageGeometry(ext, photo);
                    if (geoExt) {
                      const s = rotatedImgStyle(
                        geoExt,
                        u,
                        rot,
                        !!(frame.content as any).mirrorX,
                        !!(frame.content as any).mirrorY,
                      );
                      strips.push(
                        <div
                          key={`${frame.id}-oh-bottom`}
                          className="absolute overflow-hidden pointer-events-none"
                          style={{
                            left: frame.x * u,
                            top: ohPx + pageH,
                            width: frame.width * u,
                            height: ohPx,
                          }}
                        >
                          <img
                            src={src}
                            className="absolute select-none"
                            style={{ ...s, top: (s.top as number) + frame.y * u - pageH }}
                            draggable={false}
                          />
                        </div>,
                      );
                    }
                  }
                  return strips;
                })}

              {/* Cover overhang border segments — for edge-touching image
                frames the border overlay omits the top/bottom sides (they
                extend through the board overhang at export); these segments
                complete the outline out to the panel (board) edges, so the
                frame border reaches the page edges exactly like the photo
                does — one clean rectangle, no double lines. */}
              {isCover &&
                ohPx > 0 &&
                page.frames.map((frame) => {
                  const border = frameBorderState(frame, pageIndex);
                  if (!border) return null;
                  const ext = coverExtension(frame);
                  if (!ext.top && !ext.bottom) return null;
                  const u = PT_TO_PX * scale;
                  const t = border.width;
                  // Dashed borders need a dash pattern on the overhang strips
                  // too (they are solid background fills, not CSS borders).
                  // Horizontal strips dash along x, vertical strips along y.
                  const seg = (key: string, style: React.CSSProperties) => {
                    const horizontal = (style.width ?? 0) > (style.height ?? 0);
                    const background = border.dashed
                      ? `repeating-linear-gradient(${horizontal ? '90deg' : '180deg'}, ${border.color} 0 6px, transparent 6px 12px)`
                      : border.color;
                    return (
                      <div
                        key={key}
                        className="absolute pointer-events-none"
                        style={{ ...style, background }}
                      />
                    );
                  };
                  return (
                    <>
                      {ext.top && (
                        <>
                          {seg(`${frame.id}-oh-b-top`, {
                            left: frame.x * u,
                            top: 0,
                            width: frame.width * u,
                            height: t,
                          })}
                          {seg(`${frame.id}-oh-b-tl`, {
                            left: frame.x * u,
                            top: 0,
                            width: t,
                            height: ohPx,
                          })}
                          {seg(`${frame.id}-oh-b-tr`, {
                            left: (frame.x + frame.width) * u - t,
                            top: 0,
                            width: t,
                            height: ohPx,
                          })}
                        </>
                      )}
                      {ext.bottom && (
                        <>
                          {seg(`${frame.id}-oh-b-bottom`, {
                            left: frame.x * u,
                            top: ohPx + pageH + ohPx - t,
                            width: frame.width * u,
                            height: t,
                          })}
                          {seg(`${frame.id}-oh-b-bl`, {
                            left: frame.x * u,
                            top: ohPx + pageH,
                            width: t,
                            height: ohPx,
                          })}
                          {seg(`${frame.id}-oh-b-br`, {
                            left: (frame.x + frame.width) * u - t,
                            top: ohPx + pageH,
                            width: t,
                            height: ohPx,
                          })}
                        </>
                      )}
                    </>
                  );
                })}

              {/* Text format bubble — floats above the selected text frame
                (replaces the font controls from the removed right panel).
                Rendered at panel level so the page's overflow clip doesn't
                cut it off. */}
              {(() => {
                const sel = page.frames.find(
                  (f) =>
                    f.id === selectedFrameId &&
                    pageIndex === selectedPageIndex &&
                    f.content.type === 'text',
                );
                if (!sel) return null;
                // One chrome at a time (same rule as the in-frame toolbar):
                // the bubble yields while another frame is hovered — unless
                // keyboard navigation stepped inside it (insideKey), where
                // the hover yield would make Enter a no-op.
                const menuHere = openMenu?.frameId === sel.id;
                const keyboardInside = insideKey === fkey(pageIndex, sel.id);
                if (
                  !menuHere &&
                  !keyboardInside &&
                  hoveredFrameId !== null &&
                  hoveredFrameId !== sel.id
                ) {
                  return null;
                }
                // Theme master: toolbar displays RESOLVED values (style refs
                // merged with inline overrides) so style-only frames show their
                // true appearance. Writes spread `raw`, never the resolved copy,
                // so editing a control stores an inline override (inline wins)
                // without baking style props into the content.
                const raw = sel.content as any;
                const c = { ...raw, ...resolveTextStyle(styleDoc, sel.content) };
                const u = PT_TO_PX * scale;
                const btn = `${overlayButtonChrome} text-[11px]`;
                const bubbleKey = fkey(pageIndex, sel.id);
                const bubbleAction = {
                  'data-frame-action': true,
                  excludeFromTabOrder: insideKey !== bubbleKey,
                } as const;
                const bubbleTabIndex = insideKey === bubbleKey ? 0 : -1;
                // Above the frame when there is room, otherwise below it —
                // never clamped over the frame itself (overlapping chrome
                // read as duplicated controls).
                const above = sel.y * u - 38;
                const top = (above >= 2 ? above : sel.y * u + sel.height * u + 6) + ohPx;
                // Keep the bubble inside the visible viewport horizontally:
                // left-anchored at the frame it can overflow the viewport's
                // right edge when zoomed/panned and get clipped there.
                const pageOffsetPx = currentSpread.pages
                  .slice(0, pageIndex)
                  .reduce((n, _p, i) => n + getPanelWidth(i), 0);
                const spreadOffsetX = viewW / 2 - spreadW / 2 + effPanX;
                const BUBBLE_W = 560; // approx rendered width of the full bubble
                const rawViewportLeft = spreadOffsetX + pageOffsetPx + sel.x * u;
                const clampedViewportLeft =
                  viewW > 0
                    ? Math.max(8, Math.min(rawViewportLeft, viewW - 8 - BUBBLE_W))
                    : rawViewportLeft;
                const bubbleLeft = clampedViewportLeft - spreadOffsetX - pageOffsetPx;
                return (
                  <div
                    data-format-bubble
                    className={`absolute z-[140] items-center ${overlayBarChrome}`}
                    style={{ left: bubbleLeft, top }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onFocus={() => {
                      // The bubble renders outside the frame element, so the
                      // frame's focus handler never sees bubble focus.
                      setKeyHint({
                        mode: 'inside',
                        label: frameLabel(pageIndex, sel),
                        source: 'frames',
                      });
                    }}
                    onBlur={(e) => {
                      const rt = e.relatedTarget as HTMLElement | null;
                      const frameEl = frameRefs.current.get(bubbleKey);
                      const leftAll =
                        !e.currentTarget.contains(rt) && !(frameEl && rt && frameEl.contains(rt));
                      if (leftAll) {
                        setInsideFrameKey((cur) => (cur === bubbleKey ? null : cur));
                        setKeyHint(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      // Escape / Tab-past-last step back out to the frame
                      // (the bubble renders outside the frame element, so the
                      // frame's own handler never sees these keys).
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        stepOutFrame(bubbleKey);
                      } else if (e.key === 'Tab' && !e.shiftKey) {
                        const acts = e.currentTarget.querySelectorAll('[data-frame-action]');
                        const last = acts[acts.length - 1];
                        if (last && e.target === last) {
                          e.preventDefault();
                          e.stopPropagation();
                          stepOutFrame(bubbleKey);
                        }
                      }
                    }}
                  >
                    <BubbleField title="Font family" icon={<Type size={12} />}>
                      <select
                        value={c.fontFamily || 'Inter, sans-serif'}
                        onChange={(e) =>
                          actions.updateFrame(pageIndex, sel.id, {
                            content: { ...raw, fontFamily: e.target.value },
                          })
                        }
                        data-frame-action
                        tabIndex={bubbleTabIndex}
                        className="bg-bg-tertiary border border-border rounded pl-1 pr-1 py-0.5 text-[11px] text-text-primary max-w-[128px] cursor-pointer"
                        aria-label="Font family"
                      >
                        {(() => {
                          const current = c.fontFamily || 'Inter, sans-serif';
                          const known = FONT_GROUPS.some((g) =>
                            g.fonts.some((f) => f.value === current),
                          );
                          return (
                            <>
                              {!known && <option value={current}>{current} (current)</option>}
                              {FONT_GROUPS.map((g) => (
                                <optgroup key={g.label} label={g.label}>
                                  {g.fonts.map((f) => (
                                    <option key={f.value} value={f.value}>
                                      {f.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </>
                          );
                        })()}
                      </select>
                    </BubbleField>
                    <BubbleField title="Font size (pt)" icon={<ALargeSmall size={12} />}>
                      <select
                        value={Math.round(c.fontSize ?? 14)}
                        onChange={(e) =>
                          actions.updateFrame(pageIndex, sel.id, {
                            content: { ...raw, fontSize: Number(e.target.value) },
                          })
                        }
                        data-frame-action
                        tabIndex={bubbleTabIndex}
                        className="w-[76px] bg-bg-tertiary border border-border rounded pl-1 pr-1 py-0.5 text-[11px] text-text-primary cursor-pointer"
                        aria-label="Font size (pt)"
                      >
                        {(() => {
                          const cur = Math.round(c.fontSize ?? 14);
                          const sizes = [
                            8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 48, 54, 60, 72,
                            96,
                          ];
                          return (
                            <>
                              {!sizes.includes(cur) && <option value={cur}>{cur} pt</option>}
                              {sizes.map((sz) => (
                                <option key={sz} value={sz}>
                                  {sz} pt
                                </option>
                              ))}
                            </>
                          );
                        })()}
                      </select>
                    </BubbleField>
                    <TooltipButton
                      {...bubbleAction}
                      className={`${btn} font-bold ${c.fontWeight === 'bold' ? overlayButtonActiveChrome : ''}`}
                      onPress={() =>
                        actions.updateFrame(pageIndex, sel.id, {
                          content: {
                            ...raw,
                            fontWeight: c.fontWeight === 'bold' ? 'normal' : 'bold',
                          },
                        })
                      }
                      aria-label="Bold"
                      title="Bold"
                    >
                      B
                    </TooltipButton>
                    <TooltipButton
                      {...bubbleAction}
                      className={`${btn} italic ${c.fontStyle === 'italic' ? overlayButtonActiveChrome : ''}`}
                      onPress={() =>
                        actions.updateFrame(pageIndex, sel.id, {
                          content: {
                            ...raw,
                            fontStyle: c.fontStyle === 'italic' ? 'normal' : 'italic',
                          },
                        })
                      }
                      aria-label="Italic"
                      title="Italic"
                    >
                      I
                    </TooltipButton>
                    {[
                      { a: 'left' as const, Icon: AlignLeft },
                      { a: 'center' as const, Icon: AlignCenter },
                      { a: 'right' as const, Icon: AlignRight },
                    ].map(({ a, Icon }) => (
                      <TooltipButton
                        key={a}
                        {...bubbleAction}
                        className={`${btn} ${(c.textAlign ?? 'left') === a ? overlayButtonActiveChrome : ''}`}
                        onPress={() =>
                          actions.updateFrame(pageIndex, sel.id, {
                            content: { ...raw, textAlign: a },
                          })
                        }
                        aria-label={`Align ${a}`}
                        title={`Align ${a}`}
                      >
                        <Icon size={12} />
                      </TooltipButton>
                    ))}
                    {/* Text case toggle — writes an inline textTransform
                        override (inline wins over the paragraph style). The
                        label sits in a fixed 12px box at 9px so the button
                        matches the icon buttons' size (a plain 11px "AA"
                        renders wider and taller than its neighbors). */}
                    <TooltipButton
                      {...bubbleAction}
                      className={`${btn} ${c.textTransform === 'uppercase' ? overlayButtonActiveChrome : ''}`}
                      onPress={() =>
                        actions.updateFrame(pageIndex, sel.id, {
                          content: {
                            ...raw,
                            textTransform: c.textTransform === 'uppercase' ? 'none' : 'uppercase',
                          },
                        })
                      }
                      aria-label="Uppercase"
                      title="Uppercase (AA)"
                    >
                      <span className="flex h-3 items-center text-[9px] font-bold leading-none">
                        AA
                      </span>
                    </TooltipButton>
                    {/* Letter spacing (em) — select mirroring the font-size
                        control: same chrome, unit shown in every option
                        label, value maps 1:1 to the stored em fraction.
                        Inline override (inline wins over the style). */}
                    <BubbleField title="Letter spacing (em)" icon={<MoveHorizontal size={12} />}>
                      <select
                        value={c.letterSpacing ?? 0}
                        onChange={(e) =>
                          actions.updateFrame(pageIndex, sel.id, {
                            content: { ...raw, letterSpacing: Number(e.target.value) },
                          })
                        }
                        data-frame-action
                        tabIndex={bubbleTabIndex}
                        className="w-[96px] bg-bg-tertiary border border-border rounded pl-1 pr-1 py-0.5 text-[11px] text-text-primary cursor-pointer"
                        aria-label="Letter spacing (em)"
                      >
                        {(() => {
                          const cur = c.letterSpacing ?? 0;
                          const spacings = [
                            -0.05, 0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5,
                          ];
                          return (
                            <>
                              {!spacings.includes(cur) && <option value={cur}>{cur} em</option>}
                              {spacings.map((s) => (
                                <option key={s} value={s}>
                                  {s} em
                                </option>
                              ))}
                            </>
                          );
                        })()}
                      </select>
                    </BubbleField>
                    {/* Same frame actions as the in-frame toolbar — the bubble
                        is the single chrome for a selected text frame. */}
                    <div className="mx-1 self-stretch border-l border-border-light" />
                    <FrameActionButtons
                      frame={sel}
                      pageIndex={pageIndex}
                      openMenu={openMenu}
                      setOpenMenu={setOpenMenu}
                      actions={actions}
                      insideKey={insideKey}
                    />
                  </div>
                );
              })()}

              {/* Panel label — outside clipped area */}
              {panelLabel && (
                <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-[11px] text-text-muted whitespace-nowrap pointer-events-none">
                  {panelLabel}
                </div>
              )}

              {/* Gutter shadow — on the inner edge of each page in a spread */}
              {!isCover && currentSpread.pages.length > 1 && pageIndex === 0 && (
                <div
                  className="absolute top-0 bottom-0 pointer-events-none z-[5]"
                  style={{
                    right: 0,
                    width: 24,
                    background: 'linear-gradient(to left, rgba(0,0,0,0.15), transparent)',
                  }}
                />
              )}
              {!isCover &&
                currentSpread.pages.length > 1 &&
                pageIndex === currentSpread.pages.length - 1 && (
                  <div
                    className="absolute top-0 bottom-0 pointer-events-none z-[5]"
                    style={{
                      left: 0,
                      width: 24,
                      background: 'linear-gradient(to right, rgba(0,0,0,0.15), transparent)',
                    }}
                  />
                )}
              {/* Cover fold shadows — on the spine panel's fold strips, between
                  the spine border and the fold guide lines: the curved strips
                  catch the shadow, the flat covers and readable spine stay lit.
                  Width matches the fold strip (fallback 16px when the binding
                  has no fold width, e.g. spiral/saddle). */}
              {isCover && spineIdx >= 0 && pageIndex === spineIdx && (
                <>
                  <div
                    className="absolute top-0 bottom-0 pointer-events-none z-[5]"
                    style={{
                      left: 0,
                      width: foldPx > 0 ? foldPx : 16,
                      background: 'linear-gradient(to right, rgba(0,0,0,0.2), transparent)',
                    }}
                  />
                  <div
                    className="absolute top-0 bottom-0 pointer-events-none z-[5]"
                    style={{
                      right: 0,
                      width: foldPx > 0 ? foldPx : 16,
                      background: 'linear-gradient(to left, rgba(0,0,0,0.2), transparent)',
                    }}
                  />
                </>
              )}
            </div>
          );
        })}

        {/* Spread-level frames (Spread.frames) — ONE frame spanning both
            pages across the gutter, rendered as a single continuous image
            above the page frames (same paint order as the PDF export).
            Fully interactive: click selects (one outline across both
            pages), drag moves, handles resize, the hover toolbar offers
            the same crop/settings/layers/delete controls as page frames —
            all through the shared actions with the spread-scope sentinel
            (pageIndex -1, see frameScope.ts). Geometry is in spread
            coordinates (x from the spread's left edge).
            zIndex 4: above idle page frames (z 0-2), below the gutter
            shadow (z 5) and all frame chrome (z 90+). The container stays
            pointer-events-none so clicks between frames reach the pages. */}
        {currentSpread.frames && currentSpread.frames.length > 0 && (
          <div
            className="absolute pointer-events-none"
            style={{ left: 0, top: 0, width: spreadW, height: spreadH, zIndex: 4 }}
          >
            {currentSpread.frames
              .slice()
              .sort((a, b) => a.zIndex - b.zIndex)
              .map((frame) => {
                const u = PT_TO_PX * scale;
                const pageIndex = SPREAD_FRAME_PAGE_INDEX;
                const fk = fkey(pageIndex, frame.id);
                const isSelected =
                  (frame.id === selectedFrameId && selectedPageIndex === pageIndex) ||
                  selectedFrames.some((f) => f.frameId === frame.id && f.pageIndex === pageIndex);
                const isMulti = selectedFrames.length > 1;
                const isEditing = frame.id === editingFrameId;
                const menuOpenHere = openMenu?.frameId === frame.id;
                const photo =
                  frame.content.type === 'image'
                    ? state.photos.find((p) => p.id === (frame.content as any).photoId)
                    : undefined;
                const geo = photo ? getImageGeometry(frame, photo) : null;
                // Effective print resolution against the spread frame's own
                // rendered size — same call as page frames (frame width/height
                // are the frame's size in pt in either scope).
                const printDpi =
                  photo && frame.content.type === 'image' ? effectivePrintDpi(frame, photo) : null;
                // WYSIWYG overflow: selected/editing image frames show the
                // photo extending beyond the frame (dimmed), like page frames
                const showOverflow = (isSelected || isEditing) && !!geo && !!photo;
                const border = frameBorderState(frame, pageIndex);
                // Viewport-aware toolbar placement — the same shared rule
                // as page frames (toolbarFlipsLeft, frameScope.ts); spread
                // coordinates start at the spread's left edge, so no page
                // offset is added.
                const spreadOffsetX = viewW / 2 - spreadW / 2 + effPanX;
                const frameRightViewport = spreadOffsetX + (frame.x + frame.width) * u;
                const flipToolbarLeft = toolbarFlipsLeft(frameRightViewport, viewW);
                return (
                  <div
                    key={frame.id}
                    data-frame-id={frame.id}
                    data-page-index={pageIndex}
                    ref={(el) => {
                      if (el) frameRefs.current.set(fk, el);
                      else frameRefs.current.delete(fk);
                    }}
                    role="group"
                    aria-label={frameLabel(pageIndex, frame)}
                    tabIndex={0}
                    onFocus={(e) => {
                      setActiveFrameKey(fk);
                      // Selection follows keyboard focus (same rule as page
                      // frames: tabbing through chrome activates the frame).
                      actions.selectFrame(frame.id, pageIndex);
                      setKeyHint(
                        e.target === e.currentTarget
                          ? {
                              mode: 'card',
                              label: frameLabel(pageIndex, frame),
                              source: 'frames',
                            }
                          : {
                              mode: 'inside',
                              label: frameLabel(pageIndex, frame),
                              source: 'frames',
                            },
                      );
                    }}
                    onBlur={(e) => {
                      const rt = e.relatedTarget as HTMLElement | null;
                      if (!e.currentTarget.contains(rt)) {
                        setInsideFrameKey((cur) => (cur === fk ? null : cur));
                        setKeyHint(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) {
                        // Keys from chrome actions: Escape steps out; Tab
                        // past the last action steps out too (same composite
                        // pattern as page frames).
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          stepOutFrame(fk);
                        } else if (e.key === 'Tab' && !e.shiftKey) {
                          const acts = e.currentTarget.querySelectorAll('[data-frame-action]');
                          const last = acts[acts.length - 1];
                          if (last && e.target === last) {
                            e.preventDefault();
                            e.stopPropagation();
                            stepOutFrame(fk);
                          }
                        }
                        return;
                      }
                      // Arrows nudge via the window handler (PowerPoint
                      // model); Tab/Shift+Tab cycle frames natively.
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        stepInsideFrame(fk);
                      }
                    }}
                    onMouseDownCapture={(e) => {
                      // Clicking a frame gives it DOM focus so arrows nudge
                      // it and Enter/Tab continue from it (page-frame rule).
                      const t = e.target as HTMLElement;
                      if (
                        t.closest(
                          'button, select, textarea, input, [data-frame-action], [data-frame-menu-trigger], [data-format-bubble]',
                        )
                      )
                        return;
                      setActiveFrameKey(fk);
                      frameRefs.current.get(fk)?.focus({ preventScroll: true });
                    }}
                    onMouseEnter={() => setHoveredFrameId(frame.id)}
                    onMouseLeave={() => setHoveredFrameId((cur) => (cur === frame.id ? null : cur))}
                    className="absolute box-border group pointer-events-auto"
                    style={{
                      left: frame.x * u,
                      top: ohPx + frame.y * u,
                      width: frame.width * u,
                      height: frame.height * u,
                      zIndex: menuOpenHere ? 999 : showOverflow ? 100 + frame.zIndex : frame.zIndex,
                      // Unclipped whenever chrome (handles, toolbar) can
                      // show; the photo itself clips in its content wrapper
                      overflow:
                        showOverflow ||
                        menuOpenHere ||
                        isSelected ||
                        hoveredFrameId === frame.id ||
                        activeFrameKey === fk
                          ? 'visible'
                          : 'hidden',
                      transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
                      cursor: isPanningContent ? 'grabbing' : isEditing ? 'grab' : 'move',
                    }}
                    onMouseDown={(e) => handleFrameMouseDown(e, frame, pageIndex)}
                    onWheel={(e) => handlePhotoWheel(e, frame, pageIndex)}
                  >
                    {frame.content.type === 'image' && (
                      <div
                        className="absolute inset-0"
                        style={{ overflow: showOverflow ? 'visible' : 'hidden' }}
                      >
                        {(() => {
                          const content = frame.content;
                          const src = content.src ?? photo?.thumbnailUrl;
                          if (!src) {
                            return (
                              <div className="w-full h-full flex items-center justify-center bg-[#f0f0f0]">
                                <ImageIcon size={24} className="text-text-muted" />
                              </div>
                            );
                          }
                          if (geo) {
                            // Same shared geometry math as page frames, PDF
                            // export and spread cards — one continuous crop.
                            // Selected/editing frames show the full photo as
                            // a dimmed ghost overflowing the frame (the
                            // page-frame WYSIWYG pattern).
                            const imgStyle = rotatedImgStyle(
                              geo,
                              u,
                              getContentRotation(frame),
                              !!(frame.content as any).mirrorX,
                              !!(frame.content as any).mirrorY,
                            );
                            return (
                              <>
                                <img
                                  src={src}
                                  className="absolute pointer-events-none select-none"
                                  style={{
                                    ...imgStyle,
                                    opacity: showOverflow ? (isEditing ? 0.85 : 0.3) : 1,
                                    outline: showOverflow
                                      ? '1px solid rgba(255,255,255,0.55)'
                                      : undefined,
                                  }}
                                  draggable={false}
                                  onError={() => handleImgError(frame.id, src)}
                                />
                                {showOverflow && (
                                  <>
                                    {/* Full-opacity copy clipped to the frame */}
                                    <div
                                      className="absolute inset-0 overflow-hidden pointer-events-none"
                                      style={{ zIndex: 5 }}
                                    >
                                      <img
                                        src={src}
                                        className="absolute select-none"
                                        style={imgStyle}
                                        draggable={false}
                                        onError={() => handleImgError(frame.id, src)}
                                      />
                                    </div>
                                    {/* Frame boundary — the crop region */}
                                    <div
                                      className="absolute inset-0 pointer-events-none"
                                      style={{
                                        zIndex: 6,
                                        outline: isEditing
                                          ? '1.5px dashed rgba(255,255,255,0.95)'
                                          : '1px dashed rgba(255,255,255,0.75)',
                                        outlineOffset: -1,
                                      }}
                                    />
                                  </>
                                )}
                              </>
                            );
                          }
                          // Fallback (stretch / invalid dims): classic object-fit
                          return (
                            <img
                              src={src}
                              className="absolute inset-0 w-full h-full pointer-events-none"
                              style={{
                                objectFit:
                                  content.fit === 'fill'
                                    ? 'cover'
                                    : content.fit === 'fit'
                                      ? 'contain'
                                      : 'fill',
                                objectPosition: 'center center',
                              }}
                              draggable={false}
                              onError={() => handleImgError(frame.id, src)}
                            />
                          );
                        })()}
                      </div>
                    )}
                    {frame.content.type === 'text' &&
                      (() => {
                        // Same layout math as page-frame text and the PDF
                        // export: 3pt padding, baseline pad + 0.9em,
                        // line-height 1.3 — scaled with zoom. Display-only:
                        // inline text editing is page-frames only for now.
                        // Theme master: style refs resolve against the
                        // document's style collection, inline props win.
                        const c = {
                          ...(frame.content as any),
                          ...resolveTextStyle(styleDoc, frame.content),
                        };
                        const fontSizePt = c.fontSize ?? 14;
                        const padPt = 3;
                        const lineHeightPt = fontSizePt * (c.lineHeight ?? 1.3);
                        const align = (c.textAlign ?? 'left') as 'left' | 'center' | 'right';
                        const rawText = String(c.text ?? '');
                        const lines = (
                          c.textTransform === 'uppercase' ? rawText.toUpperCase() : rawText
                        ).split('\n');
                        return (
                          <div
                            className="overflow-hidden w-full h-full relative"
                            style={{ color: c.color ?? '#1a1a1a' }}
                          >
                            {lines.map((line, i) => (
                              <div
                                key={i}
                                style={{
                                  position: 'absolute',
                                  top: (padPt + i * lineHeightPt) * u,
                                  left: padPt * u,
                                  right: padPt * u,
                                  textAlign: align,
                                  fontSize: fontSizePt * u,
                                  lineHeight: `${lineHeightPt * u}px`,
                                  fontFamily: c.fontFamily ?? 'Inter',
                                  fontWeight: c.fontWeight ?? 'normal',
                                  fontStyle: c.fontStyle ?? 'normal',
                                  letterSpacing: c.letterSpacing
                                    ? `${c.letterSpacing}em`
                                    : undefined,
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {line}
                              </div>
                            ))}
                          </div>
                        );
                      })()}

                    {/* Shared frame chrome (hover toolbar + photo info
                        pill) — the same FrameChrome component the page-frame
                        path uses, threaded with the spread-scope sentinel. */}
                    <FrameChrome
                      frame={frame}
                      pageIndex={pageIndex}
                      photo={photo}
                      geo={geo}
                      printDpi={printDpi}
                      flipLeft={flipToolbarLeft}
                      isSelected={isSelected}
                      isEditing={isEditing}
                      isMulti={isMulti}
                      menuOpenHere={menuOpenHere}
                      hoveredFrameId={hoveredFrameId}
                      openMenu={openMenu}
                      setOpenMenu={setOpenMenu}
                      actions={actions}
                      insideKey={insideKey}
                      onEditPhoto={enterEditMode}
                      onToggleTooltip={toggleCanvasTooltip}
                      onKeyboardOpen={() => setPendingTooltipFocus(true)}
                    />

                    {/* Crop mode pill — the same shared CropModePill the page-frame
                        path uses, threaded with the spread-scope sentinel. */}
                    {isEditing && (
                      <CropModePill
                        frame={frame}
                        onAccept={() => exitEditMode()}
                        onCancel={() => cancelEditMode()}
                        onFill={() => restoreFill(frame, pageIndex)}
                      />
                    )}

                    {/* Selection border — overlay child, like page frames */}
                    {border && (
                      <div
                        className="absolute inset-0 pointer-events-none z-[90]"
                        style={{
                          borderStyle: border.dashed ? 'dashed' : 'solid',
                          borderColor: border.color,
                          borderWidth: border.width,
                          boxSizing: 'border-box',
                          transition: 'border-color 0.8s',
                        }}
                      />
                    )}

                    {/* Resize handles — same hit areas as page frames */}
                    {isSelected &&
                      !isMulti &&
                      RESIZE_HANDLES.map((handle) => (
                        <div
                          key={handle}
                          className="absolute z-[100] flex items-center justify-center"
                          style={{
                            ...getHandleHitArea(handle),
                            cursor: HANDLE_CURSORS[handle],
                          }}
                          onMouseDown={(e) => handleResizeMouseDown(e, handle, pageIndex)}
                        >
                          <div
                            className="w-2.5 h-2.5 bg-white border-2 rounded-sm pointer-events-none"
                            style={{ borderColor: 'var(--color-accent-strong)' }}
                          />
                        </div>
                      ))}
                  </div>
                );
              })}

            {/* Photo content snap guides while panning a spread frame's
                photo in crop mode (spread coordinates) */}
            {contentGuides && contentGuides.pageIndex === SPREAD_FRAME_PAGE_INDEX && (
              <>
                {contentGuides.x !== undefined && (
                  <div
                    className="absolute top-0 bottom-0 w-px pointer-events-none z-[200]"
                    style={{
                      left: contentGuides.x * PT_TO_PX * scale,
                      backgroundColor: 'var(--color-snap-guide)',
                      boxShadow: '0 0 4px var(--color-snap-guide)',
                    }}
                  />
                )}
                {contentGuides.y !== undefined && (
                  <div
                    className="absolute left-0 right-0 h-px pointer-events-none z-[200]"
                    style={{
                      top: ohPx + contentGuides.y * PT_TO_PX * scale,
                      backgroundColor: 'var(--color-snap-guide)',
                      boxShadow: '0 0 4px var(--color-snap-guide)',
                    }}
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* Union bbox of a multi-selection — outline around the OUTER edges
            of all selected frames (may span the gutter). Visual only: it
            shows which edges snapping/anchoring uses; dragging still works
            by grabbing any selected frame. */}
        {unionBox && (
          <div
            className="absolute pointer-events-none z-[150]"
            style={{
              left: unionBox.x,
              top: unionBox.y,
              width: unionBox.w,
              height: unionBox.h,
              border: '1.5px solid var(--color-accent-strong)',
              borderRadius: 3,
              background: 'rgba(91, 141, 239, 0.05)',
              boxShadow: '0 0 0 1px rgba(255,255,255,0.5)',
            }}
          />
        )}
      </div>

      {/* Canvas photo tooltip — pinned by clicking the frame badge */}
      {canvasTooltip &&
        !openMenu &&
        (() => {
          const tip = canvasTooltip;
          return (
            <PhotoTooltip
              data={tip.data}
              onClose={() => setCanvasTooltip(null)}
              onTabOut={() => {
                // Tab past the tooltip's close button returns to the pill.
                frameRefs.current
                  .get(fkey(tip.pageIndex, tip.frameId))
                  ?.querySelector<HTMLElement>('[data-photo-tooltip-trigger]')
                  ?.focus({ preventScroll: true });
              }}
            />
          );
        })()}

      {/* Swap mode feedback — banner + drag ghost following the cursor */}
      {swapDrag &&
        (() => {
          const spread = state.doc.spreads[state.currentSpreadIndex];
          const srcFrame = spread?.pages[swapDrag.pageIndex]?.frames.find(
            (f) => f.id === swapDrag.frameId,
          );
          const srcPhoto =
            srcFrame?.content.type === 'image'
              ? state.photos.find((p) => p.id === (srcFrame.content as any).photoId)
              : undefined;
          return (
            <>
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[300] bg-accent text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg pointer-events-none flex items-center gap-2">
                <Repeat size={12} />
                Swap mode — drop on another photo · Esc to cancel
              </div>
              {srcPhoto?.thumbnailUrl && (
                <div
                  className="fixed z-[300] pointer-events-none opacity-90 rounded-md overflow-hidden border-2 border-accent shadow-2xl"
                  style={{ left: swapDrag.x + 14, top: swapDrag.y + 14, width: 84, height: 63 }}
                >
                  <img
                    src={srcPhoto.thumbnailUrl}
                    className="w-full h-full object-cover"
                    draggable={false}
                    alt=""
                  />
                </div>
              )}
            </>
          );
        })()}
    </div>
  );
}

/** Hit area for resize handles: a 20px box centered on the same edge point
 *  as the 10px visual dot, so the grab target is twice
 *  as large in every direction without changing the visuals. */
function getHandleHitArea(handle: ResizeHandle): React.CSSProperties {
  const size = 20;
  const offset = -size / 2;
  switch (handle) {
    case 'nw':
      return { left: offset, top: offset, width: size, height: size };
    case 'n':
      return { left: '50%', top: offset, marginLeft: offset, width: size, height: size };
    case 'ne':
      return { right: offset, top: offset, width: size, height: size };
    case 'e':
      return { right: offset, top: '50%', marginTop: offset, width: size, height: size };
    case 'se':
      return { right: offset, bottom: offset, width: size, height: size };
    case 's':
      return { left: '50%', bottom: offset, marginLeft: offset, width: size, height: size };
    case 'sw':
      return { left: offset, bottom: offset, width: size, height: size };
    case 'w':
      return { left: offset, top: '50%', marginTop: offset, width: size, height: size };
  }
}
