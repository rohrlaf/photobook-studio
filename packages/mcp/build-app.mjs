#!/usr/bin/env node
/**
 * Build the MCP Apps spread viewer: bundle the React entry
 * (packages/ui/src/mcpApp/main.tsx, type-checked by the ui package) with
 * rolldown into a single minified IIFE and inline it into the HTML shell,
 * producing dist/spread-viewer.html — the self-contained resource the MCP
 * server serves for ui://photobook/spread-viewer.
 *
 * Runs as part of `pnpm --filter @photobook/mcp build` (after tsc and after
 * the workspace dependency build order has produced core/ui dist).
 * Re-run manually after editing the app entry or SpreadCard.
 */
import { rolldown } from 'rolldown';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(pkgRoot, '../..');
const entry = path.join(repoRoot, 'packages/ui/src/mcpApp/main.tsx');
const shellPath = path.join(pkgRoot, 'src/app/shell.html');
const outPath = path.join(pkgRoot, 'dist/spread-viewer.html');

const bundle = await rolldown({
  input: entry,
});
const { output } = await bundle.generate({
  format: 'iife',
  minify: true,
});
await bundle.close();

const js = output
  .filter((o) => o.type === 'chunk')
  .map((o) => o.code)
  .join('\n');

const shell = fs.readFileSync(shellPath, 'utf-8');
const html = shell.replace('<!--APP_BUNDLE-->', () => `<script>\n${js}\n</script>`);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html);
console.log(
  `spread-viewer.html written (${(html.length / 1024).toFixed(0)} KB, bundle ${(js.length / 1024).toFixed(0)} KB)`,
);
