---
name: photobook-ui-ux
description: Load when working on the Photobook Studio desktop UI (React editor canvas, Photos/Pages panels, tooltips, badges, buttons). Encodes the interaction models, visual language, and chrome-density patterns established through extensive user feedback — follow these instead of inventing new patterns.
---

# Photobook Studio UI/UX Conventions

These patterns were established through direct user feedback. When the user
corrects a UI behavior, it usually violates one of these — check here first.

## Interaction model: click-to-pin, not hover

- Info tooltips open on **click** of their trigger, never on hover. Hovering
  through a list (photo sidebar, pages) must never open or close anything —
  hover-open tooltips block browsing by overlaying neighboring items.
- Close via: clicking the trigger again, an explicit X button, or clicking
  anywhere outside. All three, always.
- Click-outside uses a **capture-phase** window listener
  (`window.addEventListener('mousedown', handler, true)`) because canvas and
  panel handlers call `stopPropagation()` and would swallow bubble-phase
  listeners.
- Trigger elements carry a `data-photo-tooltip-trigger` attribute; the
  outside-click handler ignores clicks inside it so the trigger toggles
  itself instead of close-then-reopen.
- Clickable things get the **action cursor** (`cursor-pointer`), never the
  help cursor (`cursor-help`).

## Positioning: next to the trigger, never detached

- Popovers/tooltips open **immediately next to their trigger element**
  (bottom-aligned with it, growing upward), flipping left/below when out of
  room, clamped to the window.
- Never anchor to a far-away container edge (e.g. the frame edge when the
  trigger is a small badge inside the frame) — on large elements that feels
  detached and the pointer path crosses other content.
- Overlaying the content is fine when the popover was explicitly opened on
  demand — predictability beats non-overlap.

## Chrome density: hover-only overlays, zero reserved space

- Secondary chrome (info bars, filename bars, page badges, copy buttons) is
  **hover-only** and rendered as an **overlay on the content**, not as a
  layout element below it. Content (photos) gets the full card.
- Hidden overlays use `opacity-0 pointer-events-none` +
  `group-hover:opacity-100 group-hover:pointer-events-auto` — never
  `display:none` inside laid-out containers (causes layout shift on hover)
  and never invisible-but-space-reserving elements (truncates text early).
- Badges that must stay visible (e.g. the orange "unused" marker) are the
  exception — always visible, small, corner-positioned.

## Visual language

- **Blue accent** = selection, current page, active state. Current-page photos
  get a blue border + ring; this highlight is liked — keep it.
- **Orange** = warnings and unassigned state (low print dpi, unused photos).
- **Green** is reserved for genuine success states (print dpi >= 300).
- Placed items are **full opacity**; only unassigned items are dimmed
  (`opacity-60 hover:opacity-100`). Never dim placed-but-not-current items —
  the user found that excessive.
- Frame info badge order: **info icon first**, then orientation, ratio, dpi.
  Low print dpi folds into the badge as an orange warning instead of a
  separate warning badge.
- Icon buttons share one chrome (colors, hover backdrop, cursor, transition) —
  define it once and reuse; inconsistent hover states between similar buttons
  were explicitly called out as a defect. Shared definitions live in
  `packages/ui/src/components/overlayChrome.ts` (`overlayBarChrome`,
  `overlayButtonChrome`, `overlayButtonDangerChrome`, `overlayButtonActiveChrome`,
  `overlayInfoPillChrome`) — used by the frame toolbar, info badge, font picker
  and the PagesPanel action bar. Tooltip icon buttons use `iconButtonChrome`
  in `packages/ui/src/components/PhotoTooltip.tsx`.

## WKWebView constraints (Tauri macOS)

- Use **inline styles** for critical rendering (thumbnails, geometry) —
  guaranteed rendering regardless of stylesheet loading.
- Clipboard: `navigator.clipboard` with a hidden-textarea `execCommand` fallback.
- Drag & drop: custom MIME types can be dropped by WKWebView — keep the
  module-level `dragPayload` fallback channel.
- Avoid native `title` tooltips on elements that have custom tooltips —
  they collide.
