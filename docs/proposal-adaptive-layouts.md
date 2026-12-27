# Proposal: adaptive slot aspects, gap normalization, caption placeholders

Draft for discussion — no code yet. Three features that came out of building
the Japan 2025 book with the current fixed-aspect template engine.

## 1. Adaptive slot aspects

**Problem.** Template slots have fixed aspects. Real photo queues mix
portraits (0.56–0.75), squares, and landscapes (1.33–1.78+). A portrait slot
grid cannot take a landscape photo within a reasonable crop (48% for 1.5 in
0.77), so generators either leave holes, crop heavily, or fall back to
native-aspect placements that break the grid. During the Japan build this
cost ~30% extra pages and several "photo broke out of the layout" reviews.

**Proposal.** When filling a slot, allow the slot aspect to adapt toward the
photo's aspect within a bounded range (e.g. ±20%), keeping the slot's center
and area roughly constant so grid alignment is preserved approximately.
Slots that adapt keep shared edges where possible (snap to neighbors within
a tolerance). Configurable per template (`adaptive: true`) and per fill call.

Open questions: how strict should edge-snapping be? Does the LayoutPicker
preview show adapted geometry? How does this interact with mirror/flip?

## 2. Book-wide gap normalization

**Problem.** The 57 templates carry baked-in gaps from 12pt to 47pt. Each
spread is internally even, but a book mixing templates has visibly
inconsistent spacing (audit: 77–93 GAP findings per book). `adjustGapSlots`
only shifts slots by a fixed delta — it cannot normalize to a target gap.

**Proposal.** A `normalizeGap(slots, targetGapPt)` helper that recomputes
grid slot positions so inter-slot gaps equal a target (for grid-like
templates), plus a book-level "gap profile" (e.g. all grids at 17pt, feature
spreads may differ clearly). Alternatively: re-codify all templates to one
gap family (S/M/L already exist as presets — make the presets actually
converge gaps instead of shifting by a delta).

## 3. Caption placeholders in layouts

**Problem.** Auto-generated captions were redundant and inconsistent
(location + date repeated under photos). The wanted workflow: layouts
include EMPTY caption placeholder text frames (margin-aligned, under the
largest frame), left blank for manual captions/thoughts. Only cover, spine,
map title, and location/collection titles come from the generator.

**Proposal.** Template definitions gain an optional `captionSlots` list
(rects for empty text frames). The editor renders them as dashed placeholder
boxes when empty; PDF export skips empty ones. The book generator (external
script) already implements margin-aligned placeholders — this would move the
concept into core so hand-built books get it too.

---

Happy to spike any of these behind a flag once we agree on direction.
