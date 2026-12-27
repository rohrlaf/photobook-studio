# Proposal: spread review metadata in the document (lock-in list)

Draft for discussion — no code yet. From Robert's review workflow: when he
likes a spread, it should stay liked across regenerations, conflicts should
be raised instead of silently drifting, and the UI should show which spreads
were reviewed/approved. Today this lives in an external `pins.json` (old
variant workflow) that the app cannot see; this proposal moves it INTO the
document so it travels with the file and the app becomes the source of truth.

## Schema — per-spread `review` metadata

```json
{
  "id": "spread-8f3a...",
  "type": "content",
  "pages": [ ... ],
  "review": {
    "status": "approved",
    "note": "exact-fit rows grid — loved this one",
    "reviewedAt": "2026-12-27T14:00:00Z",
    "buildHash": "33b46b60...",
    "geometryHash": "sha256:..."
  }
}
```

- `status`: absent = unreviewed · `seen` (looked at, no objection) ·
  `approved` (liked — reproduce when regenerating) · `locked` (must not
  change — reproduce exactly or raise a conflict).
- `buildHash`: sha256 of photobook.json at review time — findings/reviews
  cite an exact build (pairs with the frozen proof-snapshot workflow).
- `geometryHash`: sha256 over the spread's frames (rects, photo ids,
  template id if any) — the conflict-detection input.
- Keyed by stable spread `id`, never by page number (page numbers shift
  across iterations; ids don't — the generator must preserve ids of
  reproduced spreads).

## Conflict semantics

- On **app load** and on **generator rebuild**: recompute `geometryHash` for
  every spread carrying review metadata. If it differs and status is
  `locked`/`approved`, raise a **conflict** — never silently change an
  approved spread.
- Conflicts surface as: UI badge on the spread card ("changed since
  approval") + a conflict list view; generator prints a warning listing
  conflicted spreads with a diff summary (photos changed? geometry changed?).
- Resolution is explicit: re-approve (accept the new geometry, refresh
  hashes) or restore (revert to the locked geometry).

## Generator integration

- Read `review` metadata from the existing photobook.json before rebuilding;
  carry it forward (id + metadata) onto reproduced spreads, matched by
  photo-id signature when ids can't be preserved.
- `locked` spreads are reproduced verbatim (pinned geometry); `approved`
  spreads are preferred candidates; conflicts are reported, not resolved
  silently. This supersedes the external pins.json mechanism.

## UI

- PagesPanel: status badge on spread cards (seen / approved / locked),
  filter toggle ("approved only"), click → popover with note, reviewedAt,
  buildHash, conflict state.
- Editor actions: "Mark seen / Approve / Lock spread" (button + keyboard
  shortcut) writing metadata into the doc; app save persists it.
- Conflict list view: every spread whose geometry changed since approval,
  with diff summary and one-click re-approve/restore.

## Migration

- One-time import tool: old-variant `pins.json` → in-doc `review` metadata
  (match by photo-id signature, since old pins key on page ranges).

## Open questions

- Should PDF export warn on unreviewed spreads, or is review status purely
  editorial metadata?
- Per-page review status (a spread is two pages) or spread-level only?
  Proposal: spread-level, pages inherit.
- Should `locked` block manual edits in the editor too (with an explicit
  unlock action), or only generator rebuilds?
