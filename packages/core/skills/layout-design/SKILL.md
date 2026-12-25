---
name: layout-design
description: Design photobook page layouts that look intentional and professional. Load when placing photos on pages, building or fixing layouts, or when a layout looks "off", "cheap", or unaligned. Encodes the justified-rows engine, native-aspect (zero-crop) framing, flush-margin rule, chronological specials, and hard-won pitfalls.
triggers:
  - "layout these photos"
  - "design the pages"
  - "place photos on pages"
  - "make a spread"
  - "layout looks weird"
  - "photos are cut off"
  - "arrange the book"
tags:
  - layout
  - design
  - pages
  - spreads
version: "1.0"
---

# Layout Design Rules

Hard-won rules from real book production (A4 portrait, layflat, facing pages).
Most "the layout looks cheap / weird / unaligned" complaints come from
violating one of these. Follow them before freestyling geometry.

## Page geometry defaults (A4 portrait)

- Page 603.78 × 782.36 pt, bleed 8.5 pt, facing pages, layflat binding.
- Margins 42.52 pt (1.5 cm), gaps 17.01 pt (0.6 cm) — the SAME gap within rows
  and between rows, everywhere. Uneven gaps are the #1 "looks cheap" signal.

## 1. Never crop — frame aspect == photo aspect

Every image frame's aspect ratio must equal the photo's EXIF-corrected display
aspect ratio. With `fit: "fill"` and matching aspects, nothing is cropped.

- A portrait photo never goes in a landscape frame (and vice versa).
- Square frames ONLY for circular / centered subjects (manhole covers, plates).
  People, buildings and street scenes do not survive square crops.
- Always set `anchorX` / `anchorY` explicitly. The smart default
  (`anchorY = 0.3`) only exists for portrait-in-landscape and will cut heads.
- Verify programmatically after generating: for every fill frame,
  |frameAspect − photoAspect| < 0.02 (except intentional split panoramas and
  square subject tiles).

## 2. Build pages from justified rows, not floating cells

- All photos in a row share ONE height `h`.
- Frame width = photo aspect × `h`, so each frame keeps its native aspect.
- Solve `h` so the row fills the content width exactly:
  `h = (contentWidth − (n−1) × gap) / Σ photoAspects`
- Stack rows with the same gap; center the whole row block vertically on the
  page. Symmetric white space looks intentional; leftover space pooled at the
  bottom of a page looks broken.
- Rows of 2–3 photos; ~3–6 photos per regular page depending on orientation.
  Dense aligned grids look intentional — sparse misaligned pages look cheap.

## 3. Flush or deliberate — never "slightly inset"

A row must either fill the content width exactly (flush to both margins) or be
centered with clearly intentional margins (e.g. a full-page single photo).
Never cap a row's height and then center the result — that produces accidental
10–20 pt insets that look like mistakes. If a row would be too tall, change the
row composition (fewer photos per row) instead of shrinking it. Within one page,
all rows must share the same horizontal inset (0 for flush pages).

## 4. Specials belong at their timestamp, not the chapter end

Panoramas, pairs, hero pages and themed groups are pulled out of the
chronological stream and re-inserted at their own timestamp. Readers experience
the book as a story — a panorama from minute 40 must not appear after
minute-90 photos. Chapter openers are the exception: the anchor photo is pulled
out of the stream and shown on the opener page.

## 5. Chapter openers never crop

Title + dates + ONE anchor photo at native aspect, top-aligned under the title.
Never fill-crop the anchor — faces get cut off. Tall portraits may bleed off
the bottom edge; that looks intentional. Pick anchors with a clear subject
(iconic location or a strong human moment), not transitional snapshots.

## 6. Full-bleed panoramas across the gutter

Split into two frames (left page / right page) with `offsetX` so the image is
continuous across the fold:

- Inset the outer left/right edges ≥ 2 pt (use ~17 pt) so PDF export does not
  extend the frames into the bleed. Gutter/spine edges are folds, outer edges
  are cuts — only outer cut edges extend into bleed.
- Top/bottom may touch the page edge (symmetric, so continuity holds with
  `anchorY = 0.5`).
- Spread-groups (panorama halves, dedicated two-page spreads) must start on a
  LEFT page, or the image splits across two different spreads. After building
  the page list, verify every spread-group starts at an even index; if not,
  move one regular page across the group boundary.

## 7. Workflow

1. Cull first (with the user), then bin photos into chapters by timestamp.
2. Pull specials (panoramas, pairs, heroes) out of the stream at their timestamps.
3. Form rows greedily in chronological order; pack rows into pages.
4. Rebuild `photo.placements` from the new frames (stale placements become
   ghost frames — clear them before rebuilding spreads).
5. Run `validate` — unused-photo warnings reveal accidental drops; frame-bound
   errors reveal geometry bugs.
6. Render proofs and LOOK at every spread before showing the user. Page numbers
   shift after every change — always re-derive them, never quote stale numbers.

## Pitfalls (learned the hard way)

- EXIF orientation: always apply exif transposition when rendering proofs — raw
  pixel dimensions lie. Document photo dims are already EXIF-corrected.
- The editor's Pages sidebar renders each page as an independent thumbnail, so
  split-frame panoramas look like two separate halves there. Spread view and
  PDF export are correct — do not "fix" the layout because of the sidebar.
- HTML export/preview ignores `offsetX`/anchors (center crop only) — it is not
  faithful. Trust the editor and PDF export.
- Scan source photos for artifacts (solid black rectangles, corruption) before
  placing them large; a corrupted photo looks like a layout bug.
- A grid page that ends with one lone photo looks accidental — merge it into
  the previous row (rows get shorter when photos are added, so the page still
  fits) or rebalance the page split.

## Tool support (MCP + editor UI share one engine)

Placement logic lives in `packages/core/src/layout` and is shared by the MCP
tools and the editor UI — they cannot drift apart:

- **Orientation-aware assignment** (`assignPhotosToSlots`): portrait photos get
  portrait slots, landscape get landscape slots. Applies to `photobook_fill_spread`,
  `photobook_apply_layout`, `photobook_auto_layout` and the UI Layout Picker.
- **DPI guard** (`minDpi`, default 300): photos that would print below the
  target in a slot are SKIPPED with a warning — never placed blurry.
  `photobook_fill_spread` / `photobook_apply_layout` / `photobook_auto_layout`
  accept `minDpi` (0 disables). The UI Layout Picker skips and shows a toast.
- **Mirroring** (`mirror` / the UI's Mirror toggle): page templates mirror
  WITHIN the page (`x' = 1 − x − width`); spread templates SWAP THE PAGE SIDES
  (a hero that was left moves right) plus mirror within each page — Taiwan
  doctrine: a full-page design can sit left OR right, chosen per photos and
  pace. `mirrorY` (UI: Flip toggle) flips vertically; the two compose to a
  180° rotation — grids/clouds with 4+ photos can be mirrored along both axes.
- **Aspect-closeness assignment**: within an orientation class, each photo is
  matched to the slot whose aspect is closest (minimizes crop) — layouts bring
  their own frame aspects; pick the fitting one per photo. Opposite-type
  frames (landscape photo in portrait slot) are still avoided.
- **Crop guard** (`maxCrop`, default 0 = off): opt-in cap on fill-crop per
  placement (e.g. 0.08 for strict flows). Taiwan-style layouts tolerate
  moderate crop — raise deliberately. Square frames for circular subjects are
  fine; people/buildings don't survive square crops.
- **Spread-level templates** (category `spread`): define per-page geometry for
  BOTH facing pages — design spreads, not isolated pages. Vocabulary includes
  `spread-hero-stack`, `spread-duo-duo`, `spread-full-single`,
  `spread-fullpage-pair`, `spread-single-hero` (hero + empty breathing page),
  `spread-landscape-pair`. Page-level Taiwan vocabulary: `single-landscape-top`,
  `trio-hero-stack`, `cloud-4`. List them with `photobook_list_templates`
  (category `spread`).
- **One template list**: the editor UI derives its picker list from core's
  LAYOUT_TEMPLATES (no more divergent hardcoded list); custom user layouts
  (localStorage) are appended. Spread templates in the UI fill both facing
  pages; the picker's Mirror toggle swaps their sides.
- **After any layout operation, run `photobook_audit`** (see the
  `quality-guard` skill) and fix mechanical violations before presenting.
