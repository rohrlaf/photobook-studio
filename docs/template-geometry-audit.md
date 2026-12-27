# Template geometry audit — findings (draft)

Found while building the Japan 2025 book with the template engine. Run
`node packages/core/scripts/audit-templates.mjs` to reproduce (16 findings
at the time of writing).

## Tiny slots (< 4.5% of page area)

Frames this small print as postage stamps and read as accidents next to
white space. Affected:

- `quote-break` (editorial) — 1 slot
- `columns-asymmetric` (editorial) — 3 slots
- `spread-columns-mirrored` (spread) — 6 slots (3 per page)

Proposal: enlarge the slots to >= 4.5% or mark the templates deprecated.
Changing geometry affects books that already use these templates — needs a
decision before merging.

## Thin margins (< 20pt to a page edge)

- `grid-2-horizontal`, `grid-2-vertical`, `grid-2x2`, `grid-3x3`,
  `grid-masonry-2` — all edges at 0pt. If these are deliberate edge-to-edge
  "bleed grids", say so in their descriptions; otherwise they risk trim
  cuts on print.
- `spread-filmstrip`, `spread-top-band`, `spread-top-band-bleed` — one or
  more edges at 0pt. Same question: intentional bleed or accident?

## Masonry near-misses (2–40pt same-side edge misses between rows)

- `grid-6-rows` — 36pt miss between rows.

Additionally, from visual review of the Japan 2025 book (not caught by the
script because the misses are larger than 40pt but still read as accidental):
`grid-4-adaptive`, `cloud-4`, `grid-6-adaptive-a/b/c`, `grid-5-rows` have
column splits that jump between rows. Either align the columns exactly or
make the offset clearly intentional (>= ~60pt) — near-misses read as bugs.

## Missing template: clean landscape 2x2 grid

Landscape-heavy photo queues have no clean 4-slot landscape grid to land in
(the existing 2x2 grids are portrait-slot). Proposal: add a
`grid-2x2-landscape-spaced` template with ~1.5-aspect slots.
