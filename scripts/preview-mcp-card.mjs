#!/usr/bin/env node
/**
 * Local preview of the MCP Apps spread card — no MCP-Apps-capable host needed.
 *
 * Builds the spread payload from a real project (via core, same code path as
 * photobook_show_spread), injects it into the built card app
 * (packages/mcp/dist/spread-viewer.html) behind a mocked host handshake, and
 * opens the result in the default browser. The card you see is the exact app
 * a host would render — same bundle, same payload, same blob:-URL pipeline.
 *
 * Usage:
 *   node scripts/preview-mcp-card.mjs [projectDir] [pageNumber|spreadIndex]
 *   node scripts/preview-mcp-card.mjs "/path/to/book" 27
 *   node scripts/preview-mcp-card.mjs            # cwd project, first content spread
 *
 * Requires `pnpm build` first (core dist + mcp dist incl. spread-viewer.html).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'packages/core/dist/index.js');
const CARD_HTML = path.join(ROOT, 'packages/mcp/dist/spread-viewer.html');

const projectDir = path.resolve(process.argv[2] ?? process.cwd());
const pageArg = process.argv[3];

if (!fs.existsSync(CARD_HTML)) {
  console.error(
    'Card app not built — run `pnpm build` first (packages/mcp/dist/spread-viewer.html missing).',
  );
  process.exit(1);
}

const { loadProject, buildSpreadViewData, photoToDataUri } = await import(pathToFileURL(CORE).href);

const doc = await loadProject(projectDir);
let spread;
let label;
if (pageArg !== undefined && /^\d+$/.test(pageArg)) {
  const n = Number(pageArg);
  spread = doc.spreads.find((s) => s.pages.some((p) => p.number === n));
  label = `page ${n}`;
  if (!spread) {
    // fall back to spread index
    spread = doc.spreads[n];
    label = `spread index ${n}`;
  }
} else {
  spread = doc.spreads.find((s) => s.type !== 'cover') ?? doc.spreads[0];
  label = 'first content spread';
}
if (!spread) {
  console.error(`No spread found for ${label} in ${projectDir}`);
  process.exit(1);
}

const data = await buildSpreadViewData(doc, spread, (photo) => photoToDataUri(projectDir, photo));
const pages = data.pages.map((p) => p.number).join('–');
const images = data.pages.flatMap((p) => p.frames).filter((f) => f.type === 'image').length;
console.log(`Project: ${doc.meta.title} — spread pages ${pages} (${images} images, ${label})`);

// Mock host: answers the app's ui/initialize handshake, then posts the
// tool-result with the payload once the app signals initialized. Injected
// BEFORE the app bundle so its listeners are registered in time.
const payloadJson = JSON.stringify(data).replace(/<\//g, '<\\/');
const mockHost = `<script>
(function () {
  var PAYLOAD = ${payloadJson};
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.method === 'ui/initialize' && m.id !== undefined) {
      window.postMessage({ jsonrpc: '2.0', id: m.id, result: {
        protocolVersion: '2026-01-26',
        hostCapabilities: { serverTools: {} },
        hostContext: { theme: 'light', displayMode: 'inline' }
      } }, '*');
    } else if (m.method === 'ui/notifications/initialized') {
      window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result',
        params: { structuredContent: PAYLOAD, content: [{ type: 'text', text: 'local preview' }] } }, '*');
    }
  });
})();
</script>`;

const appHtml = fs.readFileSync(CARD_HTML, 'utf-8');
const scriptIdx = appHtml.indexOf('<script>');
if (scriptIdx < 0) {
  console.error('Card app bundle script not found in', CARD_HTML);
  process.exit(1);
}
const html = appHtml.slice(0, scriptIdx) + mockHost + '\n' + appHtml.slice(scriptIdx);

const outPath = path.join(os.tmpdir(), 'photobook-card-preview.html');
fs.writeFileSync(outPath, html);
console.log('Preview written:', outPath, `(${(html.length / 1024).toFixed(0)} KB)`);

const opener =
  process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
const args = process.platform === 'win32' ? ['/c', 'start', '', outPath] : [outPath];
execFileSync(opener, args, { stdio: 'ignore' });
console.log('Opened in your default browser.');
