---
name: photobook-architecture
description: Load when changing editor rendering, PDF export math, cover/spine logic, image geometry, or repo workflow in Photobook Studio. Encodes the WYSIWYG parity rules, cover model constants, security constraints, code-style norms, and the PR-based workflow.
---

# Photobook Studio Architecture & Workflow Conventions

## Editor ↔ export parity (WYSIWYG) — the core invariant

Anything visualized in the editor must match the export math **exactly**:

- Image geometry (`packages/ui/src/editor/imageGeometry.ts`) replicates
  `object-fit` rendering pixel-identically so photos can overflow frames
  without visual jumps. Export mirrors the same math in
  `packages/core/src/export/pdf.ts`.
- **Edge-touching image frames extend through bleed and cover overhang** —
  at export (`computeFrameExtension`) AND in the editor visualization
  (photo strips through the overhang, and the selection outline segments
  that complete the border out to the board edges). Both must be updated
  together; a photo extending without its frame outline (or vice versa)
  looks broken.
- **Text frames never extend. Gutter/spine edges never extend** — those are
  folds, not cuts. Only outer cut edges extend.
- Cover guide lines coincide with the content boundary because
  `bleed == COVER_OVERHANG_PT == 8.5pt` — keep them equal or the guides
  drift from the clip boundary.

## Cover model constants

- Wrap-around cover is **mandatory**: back = page 0, spine = -1, front = -2;
  content pages start at 1.
- Spine width: `round(59 + 0.52 × contentPages)` pt (Saal Digital fit).
- `COVER_OVERHANG_PT = 8.5` (3mm board overhang top/bottom) — must match
  between `packages/core/src/document/cover.ts` and
  `packages/ui/src/editor/imageGeometry.ts`.

## Proofs, review & export facts

- **Proof renderer**: `scripts/render-proofs.py <project-dir> [out-dir]` renders
  every spread + the cover (back | spine | front, with overhang) to JPEG,
  mimicking the editor's image geometry. A proof that disagrees with the
  editor erodes trust — fix the proof, not the book. Review pages should use
  cache-busted image URLs (`?v=timestamp`); hard-refresh = Cmd+Shift+R.
- **Blank pages export as blank pages** — a deliberately empty page (e.g.
  page 1) still occupies its PDF page, so page numbering never shifts.
- **Saal Digital import maps one PDF page to one spread** — export inner pages
  with `photobook export -f pdf --spreads` (one continuous layflat spread per
  PDF page, bleed only on outer edges). The cover is always one wrap-around
  page. Other providers may expect single pages instead — ask first.
- **PDF text is true vector text** with embedded Lora/Inter subsets
  (searchable; unknown font families fall back to raster per frame).
  Transparent PNGs flatten onto page white on export (JPEG has no alpha;
  the default flatten background is black — a transparent map would print
  as a black box).
- **PDF QA helpers**: `scripts/verify-pdf.mjs <file.pdf>...` (embedded fonts,
  ToUnicode maps, text operators) and `scripts/extract-pages.mjs <in.pdf>
  <out.pdf> <pageIndex0>...` (single-page extraction for visual checks via
  `qlmanage`). Both resolve `pdf-lib` from `packages/core` automatically —
  run them from anywhere inside the repo.

## Security constraints (hard rules)

- **Never spawn processes from MCP server or CLI tools.** Print `file://`
  URLs instead of auto-opening browsers/editors. This was a CodeQL-driven
  decision — do not reintroduce `exec`/`spawn` in tool code paths.
- CLI `preferences` intentionally still uses `$EDITOR` via exec (not flagged,
  deliberately out of scope) — don't "fix" it without asking.

## Code style norms

- **Comment the WHY, not the what.** This codebase is heavily commented with
  rationale (why a workaround exists, why a value is what it is, what breaks
  without it). Match that density for non-obvious decisions; future agents
  (and the user) rely on these comments.
- List panels use `memo` with a **custom comparison** that ignores
  high-frequency navigation state — performance is critical with 300+ photos.
- Global close behaviors use capture-phase listeners (see ui-ux skill);
  React synthetic handlers stopPropagation and would swallow bubble listeners.
- Run before pushing: `pnpm lint`, `pnpm format:check`, `pnpm duplication`,
  `pnpm build`, `pnpm --filter @photobook/ui typecheck`,
  `pnpm --filter @photobook/core test`.

## Workflow

- **Everything via PRs.** Never push to `main` directly; the user reviews and
  merges (squash-merge). Branch protection enforces this.
- Verify pushes with `git ls-remote origin <branch>` — push output can
  misleadingly print "Everything up-to-date" on failure.
- Branches are **auto-deleted on merge**; a "[new branch]" push means the PR
  was merged — check `gh pr view` before assuming.
- UI changes are previewed by the user before sign-off: commit on the PR
  branch, then in the main checkout `git checkout --detach <branch>` so the
  running `tauri dev` app hot-reloads. Iterate in the same PR until the user
  says it's good.
- If `git push` auth fails, use:
  `git -c credential.helper="" -c http.extraHeader="Authorization: Basic $(printf "rohrlaf:%s" "$(gh auth token)" | base64)" push`
