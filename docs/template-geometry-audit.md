# Template geometry audit — findings (draft)

Found while building the Japan 2025 book with the template engine. Run
`node packages/core/scripts/audit-templates.mjs` to reproduce (33 findings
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

## Gutter-flush slots (photo disappears into the fold)

New check added after the second Japan 2025 review round (proof pages
33-34 showed a photo glued to the fold while its neighbor kept a margin):

- `spread-filmstrip` — page-0 slot at x0.432 w0.568 ends exactly at the
  page edge; mirrored, it lands at x0 on the right page. Either way one
  photo touches the gutter fold while the rest of the row keeps margins.
  Fix: pull the slot in to end at ~0.944 (matching the facing page's
  margin) so the row is margin-aligned on both pages.
- `grid-2-horizontal`, `grid-2-vertical`, `grid-2x2`, `grid-3x3`,
  `grid-masonry-2` (page templates) — slots flush to side edges. Paired as
  facing pages (a common generator pattern) they put photos into the fold
  with zero gaps and bypass full-bleed pacing rules. If these are
  deliberate edge-to-edge bleed grids, say so in their descriptions and
  mark them `fullBleed: true` so pacing logic can treat them as such.

Full-width bands (`spread-top-band`, `spread-top-band-bleed`) are exempt
from this check — edge-to-edge bands are a deliberate design.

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
