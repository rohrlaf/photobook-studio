---
name: quality-guard
description: Mandatory mechanical quality check after ANY photobook generation or layout operation. Load when generating, auto-laying-out, filling spreads, building or rebuilding a book, or when asked to review quality. Runs the deterministic audit (dpi, crop, orientation, margins, gaps, voids, white space, tiny frames, blank pages, cross-gutter axes, collection purity, repeated layouts) and requires fixing violations before presenting the book.
triggers:
  - "generate the book"
  - "auto layout"
  - "auto-layout"
  - "fill the spread"
  - "fill spread"
  - "build the book"
  - "rebuild"
  - "layout these photos"
  - "place the photos"
  - "review the book"
  - "quality check"
  - "check the layout"
  - "audit"
tags:
  - quality
  - audit
  - review
  - guard
version: "1.0"
---

# Quality Guard (mandatory after generation)

A book must never be presented for review with mechanical violations still in
it. Review rounds are for TASTE decisions, not for catching dpi/spacing bugs.

## Required process

1. **Run the deterministic audit** immediately after any generation or layout
   operation (auto-layout, fill-spread, scripted rebuild, bulk moves):
   - MCP: `photobook_audit` (optionally with a location `mapping` JSON for the
     collection-purity check), or
   - CLI: `node scripts/audit-book.mjs <project-dir> [--mapping path]`
     (exit code 1 = violations).
2. **Fix every mechanical violation before presenting the book.** The audit
   checks (universal quality bar — these are NOT taste):
   - `DPI` — effective print resolution below 300 (panoramas 240). Demote the
     photo to a smaller frame or leave it unplaced; never place it large.
   - `CROP` — fill-crop above 8% of a photo dimension.
   - `ORIENT` — portrait photo forced into a landscape frame (or vice versa)
     beyond tolerance; match frame orientation to the photo.
   - `MARGINS` / `GAPS` — unequal left/right margins, gaps deviating from the
     book's modal gap. Even spacing is mandatory.
   - `VOID` — one-sided vertical void (content crammed top or bottom).
   - `WHITE` / `TINY` — small pictures floating in lots of white space. Breathing
     room must be paired with decently sized images.
   - `BLANK` — mid-book empty pages (page 1 may be intentionally blank).
   - `AXIS` — facing pages share no horizontal axis; spreads are the design
     unit, never design pages in isolation.
   - `PURITY` — a page mixing location bins (only with a mapping). A new
     collection starts a new spread.
   - `REPEAT` — identical layout geometry on consecutive spreads.
3. **Then do the visual pass** — mechanical cleanliness is necessary but not
   sufficient. In Vibe, load the repo skill `photobook-review` and spawn the
   reviewer subagent over the rendered proof sheets (see
   `.agents/skills/photobook-review/SKILL.md`). Outside Vibe, inspect the
   proofs yourself against the same checklist.
4. **Report both results** to the user: audit summary (counts by type) and the
   visual findings, with page numbers. Leave taste calls (which photo to cut,
   whether white space is intentional) to the user — list them as decisions.

## Notes

- The audit runs on ANY document, including hand-edited ones — run it before
  export too (`print-ready` skill), not only after generation.
- Intentional exceptions (e.g. a deliberately blank page 1, a kept low-dpi
  photo) are the user's call — flag them, don't silently accept them.
