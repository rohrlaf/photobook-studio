#!/usr/bin/env node
/**
 * Self-check for UI text contrast (WCAG 2.1 AA) and the small-text type
 * floor: pins the dim text tokens and the semantic type-scale tokens in
 * packages/ui/src/index.css against the backgrounds they are actually
 * rendered on, so a future palette/type edit cannot silently drop text
 * below 4.5:1 (normal text), non-text UI below 3:1, or label text below
 * the 11px floor again.
 *
 * All token values are PARSED FROM index.css — this asserts the real
 * shipped values, not copies. The (foreground, background) pairs list the
 * real render contexts audited in the ui-a11y pass:
 *
 *   text-muted  — Pages panel header count (bg-secondary), spread card
 *                 footers (bg-tertiary), frame-settings popover section
 *                 labels (bg-elevated), page numbers under the canvas
 *                 (canvas-bg), panel/toolbars (bg-secondary/bg-primary).
 *   text-secondary — info pill + overlay button icons/labels (bg-elevated),
 *                 header title, pagination (bg-secondary), hover rows
 *                 (border-light).
 *   text-dim    — print/sync view copy and dialog hints (bg-secondary,
 *                 bg-tertiary).
 *   text-primary — sanity floor on every chrome background.
 *
 * Non-text (WCAG 1.4.11, >= 3:1): toolbar icon color on its bar background,
 * accent on chrome (active states/guides), white on accent (filled active
 * controls — passes 3:1; as NORMAL-size text it is 3.23:1 and remains a
 * known gap flagged in the ui-a11y PR, since fixing it means darkening the
 * accent palette, which is a separate design decision).
 *
 * Type floor: --text-label (the semantic 11px label step) must stay
 * >= 11px; --text-micro (10px) is for non-label micro badges/status only.
 *
 * Run: node scripts/selfcheck-ui-contrast.mjs
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(ROOT, 'packages/ui/src/index.css'), 'utf8');

// ---- parse --color-* tokens from index.css ----
const tokens = {};
for (const m of css.matchAll(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) {
  tokens[m[1]] = m[2].toLowerCase();
}
const required = [
  'bg-primary',
  'bg-secondary',
  'bg-tertiary',
  'bg-elevated',
  'bg-inset',
  'canvas-bg',
  'border-light',
  'text-primary',
  'text-secondary',
  'text-muted',
  'text-dim',
  'accent',
  'accent-strong',
];
for (const name of required) {
  if (!tokens[name]) {
    console.error(`FAIL: --color-${name} not found in index.css`);
    process.exit(1);
  }
}

// ---- type scale: parse --text-* tokens, pin the label floor at theme level ----
const textTokens = {};
for (const m of css.matchAll(/--text-([a-z0-9-]+):\s*([0-9.]+)rem/g)) {
  textTokens[m[1]] = parseFloat(m[2]) * 16; // rem -> px (root 16px)
}
const LABEL_FLOOR_PX = 11; // a11y minimum for label text
if (textTokens['label'] === undefined) {
  console.error('FAIL: --text-label token not found in index.css');
  process.exit(1);
}
if (textTokens['label'] < LABEL_FLOOR_PX) {
  console.error(
    `FAIL: --text-label is ${textTokens['label']}px, below the ${LABEL_FLOOR_PX}px label floor`,
  );
  process.exit(1);
}

// ---- WCAG relative luminance + contrast ratio ----
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const chan = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}
function ratio(fgHex, bgHex) {
  const a = luminance(fgHex);
  const b = luminance(bgHex);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// ---- audited pairs: [fgToken, bgToken, minRatio, context] ----
const TEXT = 4.5;
const NON_TEXT = 3.0;
const pairs = [
  // text-muted — the flagged dim-label spots + every chrome bg it renders on
  ['text-muted', 'bg-elevated', TEXT, 'popover section labels (lightest real bg)'],
  ['text-muted', 'bg-tertiary', TEXT, 'spread card footer labels'],
  ['text-muted', 'bg-secondary', TEXT, 'Pages panel header count, panel toolbars'],
  ['text-muted', 'bg-primary', TEXT, 'app views'],
  ['text-muted', 'bg-inset', TEXT, 'inset wells'],
  ['text-muted', 'canvas-bg', TEXT, 'page numbers under the canvas'],
  // text-secondary — info pill, overlay buttons, header title, pagination
  ['text-secondary', 'bg-elevated', TEXT, 'info pill text (lightest real bg)'],
  ['text-secondary', 'border-light', TEXT, 'hover row background'],
  ['text-secondary', 'bg-tertiary', TEXT, 'toolbar/select chrome'],
  ['text-secondary', 'bg-secondary', TEXT, 'header title, pagination label'],
  ['text-secondary', 'canvas-bg', TEXT, 'canvas overlays'],
  // text-dim — print/sync views, dialogs
  ['text-dim', 'bg-secondary', TEXT, 'print/sync view copy (lightest real bg)'],
  ['text-dim', 'bg-tertiary', TEXT, 'dialog hint rows'],
  ['text-dim', 'bg-primary', TEXT, 'app views'],
  // text-primary sanity floor
  ['text-primary', 'bg-elevated', TEXT, 'primary text on lightest chrome bg'],
  ['text-primary', 'border-light', TEXT, 'primary text on hover rows'],
  ['text-primary', 'canvas-bg', TEXT, 'primary text on canvas'],
  // non-text UI (WCAG 1.4.11)
  ['text-secondary', 'bg-elevated', NON_TEXT, 'overlay toolbar icons on bar'],
  ['text-secondary', 'bg-tertiary', NON_TEXT, 'icons on tertiary chrome'],
  ['accent', 'bg-secondary', NON_TEXT, 'accent active states / guides'],
  ['accent', 'bg-elevated', NON_TEXT, 'accent on elevated chrome'],
  ['#ffffff', 'accent', NON_TEXT, 'white (text-white) on accent — filled active controls'],
];

let failures = 0;
console.log('WCAG contrast self-check (tokens parsed from packages/ui/src/index.css)\n');
console.log('fg token'.padEnd(16) + 'bg token'.padEnd(14) + 'ratio'.padStart(7) + '  min  context');
const resolve = (name) => (name.startsWith('#') ? name : tokens[name]);
for (const [fg, bg, min, context] of pairs) {
  const r = ratio(resolve(fg), resolve(bg));
  const ok = r >= min;
  if (!ok) failures++;
  console.log(
    fg.padEnd(16) +
      bg.padEnd(14) +
      r.toFixed(2).padStart(7) +
      `  ${min}  ${ok ? 'ok  ' : 'FAIL'} ${context}`,
  );
}

// informational: known gaps that are palette decisions, not token slips
console.log('\nInformational (known gaps, flagged in the ui-a11y PR — not asserted):');
const info = [
  ['#ffffff', 'accent', 'white label on accent-filled active controls (normal-size text)'],
  ['border-light', 'bg-secondary', 'control boundary vs row background'],
];
for (const [fg, bg, context] of info) {
  console.log(`  ${fg} on ${bg}: ${ratio(resolve(fg), resolve(bg)).toFixed(2)}:1 — ${context}`);
}

if (failures > 0) {
  console.error(`\nFAIL: ${failures} contrast pair(s) below threshold`);
  process.exit(1);
}

console.log('\nType scale (tokens parsed from index.css):');
for (const [name, px] of Object.entries(textTokens).sort((a, b) => a[1] - b[1])) {
  const mark =
    name === 'label'
      ? `  <-- label floor (>= ${LABEL_FLOOR_PX}px, asserted)`
      : name === 'micro'
        ? '  (micro badges/status only, not label text)'
        : '';
  console.log(`  --text-${name}: ${px}px${mark}`);
}
console.log(
  `\nOK: all ${pairs.length} asserted pairs meet their thresholds; label floor ${textTokens['label']}px >= ${LABEL_FLOOR_PX}px`,
);
