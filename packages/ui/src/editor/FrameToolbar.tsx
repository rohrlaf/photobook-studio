import { useRef } from 'react';
import {
  Crop,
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
  SlidersHorizontal,
} from 'lucide-react';
import { Button, Menu, MenuItem, Popover, Separator } from 'react-aria-components';
import { TooltipButton } from '../components/TooltipButton';
import {
  overlayBarChrome,
  overlayButtonChrome,
  overlayButtonDangerChrome,
  overlayButtonActiveChrome,
} from '../components/overlayChrome';
import type { EditorFrame, EditorActions, EditorPhoto } from './useEditorState';
import { getImageGeometry, getContentRotation } from './imageGeometry';

/** Optical glyph normalization for the frame-action icons. Lucide glyphs
 *  fill their 24-unit viewBox unevenly: rotate/settings ink spans 18 units
 *  vertically while crop/layers/trash/flip-horizontal span 20 — at one icon
 *  size the latter render ~10% taller (measured on the real rendered
 *  toolbar: 12.8px vs 11.7px ink height at size 14) and read as oversized
 *  and off-baseline next to their siblings. Scaling the over-filling glyphs
 *  by (18+2 stroke)/(20+2 stroke) inside their unchanged icon box equalizes
 *  ink height across all frame-action buttons without changing button
 *  geometry. Measured ink spans (units of the 24 viewBox, stroke excluded):
 *  sliders 18x18, crop 20x20, rotate-cw/ccw 18x18, flip-h 18x20,
 *  flip-v 20x18, layers 20x20, trash 18x20. */
const tallGlyphStyle = { transform: 'scale(0.909)' } as const;

/** Menu state shared by the frame toolbar and the text format bubble. */
export type OpenMenu = { frameId: string; kind: 'settings' | 'rotate' | 'layers' } | null;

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
export function FrameActionButtons({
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
        <Layers size={14} style={tallGlyphStyle} />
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
        <Trash2 size={14} style={tallGlyphStyle} />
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
          <div className="px-3 py-1 text-[11px] uppercase tracking-wide text-text-muted">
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
          <div className="px-3 py-1 text-[11px] uppercase tracking-wide text-text-muted">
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
          <div className="px-3 py-1 text-[11px] uppercase tracking-wide text-text-muted">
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
                icon: <FlipHorizontal size={13} style={tallGlyphStyle} />,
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

/** The image-frame hover toolbar bar — image settings, crop, layer order,
 *  delete. Extracted from EditorCanvas into its own component so the REAL
 *  bar can be mounted standalone (verification harnesses mount this
 *  component, never a markup replica — a replica hid a real integration
 *  breakage before). Rendered by FrameChrome for both page frames and
 *  spread frames; the text format bubble reuses FrameActionButtons. */
export function FrameToolbar({
  frame,
  pageIndex,
  photo,
  geo,
  flipLeft,
  visible,
  openMenu,
  setOpenMenu,
  actions,
  insideKey,
  onEditPhoto,
}: {
  frame: EditorFrame;
  pageIndex: number;
  photo: EditorPhoto | undefined;
  geo: ReturnType<typeof getImageGeometry>;
  flipLeft: boolean;
  visible: boolean;
  openMenu: OpenMenu;
  setOpenMenu: (m: OpenMenu) => void;
  actions: EditorActions;
  insideKey: string | null;
  onEditPhoto: (frame: EditorFrame, pageIndex: number) => void;
}) {
  const fk = `${pageIndex}:${frame.id}`;
  return (
    <div
      className={`absolute top-1 ${flipLeft ? 'left-1' : 'right-1'} z-[200] ${overlayBarChrome} transition-opacity ${
        visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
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
            <Crop size={14} style={tallGlyphStyle} />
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
  );
}
