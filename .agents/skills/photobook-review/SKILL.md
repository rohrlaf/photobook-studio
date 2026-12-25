---
name: photobook-review
description: Load when reviewing a rendered photobook (proof sheets/spreads) for visual quality, or when a generation workflow requires the reviewer subagent. Spawns the read-only reviewer subagent that inspects proof images against the visual checklist (tiny frames, white space, alignment near-misses, uneven gaps, orientation forcing, repetition, collection mixing, chapter openers) and reports violations by page number.
---

# Photobook Review — reviewer subagent

Mechanical checks (dpi, crop, margins, gaps) are covered by the deterministic
audit (`photobook_audit` MCP tool / `scripts/audit-book.mjs`). This skill covers
the VISUAL half that no script can judge, via a read-only reviewer subagent.

## When to use

- After any book generation/rebuild, once the mechanical audit is clean.
- When the user asks "review the book", "check the layouts", or similar.
- Before presenting proofs for a review round — the subagent catches what the
  author-agent is blind to after staring at its own output.

## How to spawn

Use `tools.agents.spawn` (via run_typescript) with a generic child (no
config_name) and these instructions as its `instructions` + `message`:

```
You are reviewing a printed photobook for visual quality violations.
READ-ONLY: do not modify any files.

INPUT: proof spread images (one image per spread, two facing pages, labeled
with page numbers) — path given in the task message. Triage with any composite
sheets first if provided, then read individual spreads at full resolution for
every suspicious spread plus a sample of normal-looking ones.

CHECKLIST — report each violation with page numbers + one-line description:
A. Orientation forcing: portrait photo cropped into a landscape frame (or vice
   versa) cutting off subjects or destroying composition.
B. Tiny frames: frames under ~5% of page area while the page has white space.
C. Excessive white space: ink well under ~35%, especially one-sided voids
   (all content at top, big empty bottom, or vice versa).
D. Alignment near-misses: edges that ALMOST align but miss by a small amount
   (reads as accidental); facing pages that should share an axis but don't.
E. Uneven spacing: gaps between frames that differ noticeably; unequal margins
   between frames and page edges on opposite sides.
F. Repetition: same layout geometry on consecutive spreads; long runs of
   same-subject pages.
G. Collection mixing: unrelated locations/subjects on one page.
H. Chapter openers: title page must carry ONE strong large photo, not several
   small ones.
Also flag: blurry/out-of-focus photos on large stages, weak final spreads,
blank mid-book pages.

OUTPUT: concise report grouped by (1) clear violations with page numbers,
(2) borderline/judgment calls, (3) notably GOOD spreads (so the author knows
what works). Write for a non-technical user who decides what to fix.
```

## Process

1. Render proofs first (see `photobook-architecture` skill:
   `scripts/render-proofs.py <project-dir> <out-dir>`), serve them over local
   http with cache-busted URLs.
2. Run the mechanical audit FIRST (`photobook_audit`) and fix those violations
   before spawning the reviewer — don't waste the visual pass on mechanical bugs.
3. Spawn the reviewer subagent over the proof directory; wait for its report.
4. Present BOTH reports to the user: audit summary + visual findings, with page
   numbers. Taste calls (cuts, intentional white space) go to the user as
   explicit decisions — never decide them unilaterally.
