#!/usr/bin/env node
/**
 * Self-check for the MCP Apps spread preview (PR vibe/mcp-apps-spread-preview).
 * Speaks real MCP JSON-RPC over stdio to the built server and asserts:
 *   1. photobook_show_spread is listed with _meta.ui.resourceUri
 *   2. ui://photobook/spread-viewer reads as self-contained MCP App HTML
 *      (incl. the SpreadCard image-src scheme allowlist guard)
 *   3. tools/call returns structuredContent with shared-geometry rects
 *      (hand-computed expectations below) + inline text styles
 * Run: node scripts/selfcheck-mcp-app.mjs   (after pnpm build)
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'packages/core/dist/index.js');
const SERVER = path.join(ROOT, 'packages/mcp/dist/index.js');
const FIXTURE = '/tmp/mcp-app-fixture';

let failures = 0;
function assert(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}`);
  }
}
const near = (a, b, eps = 0.5) => Math.abs(a - b) < eps;

// ── Fixture project ──
const { createDocument, saveProject } = await import(CORE);
const coreRequire = createRequire(path.join(ROOT, 'packages/core/dist/index.js'));
const sharp = coreRequire('sharp');

fs.rmSync(FIXTURE, { recursive: true, force: true });
fs.mkdirSync(path.join(FIXTURE, 'photos'), { recursive: true });

// 600x800 PORTRAIT test JPEG (triggers the smart-default upper-third anchor
// in a landscape frame, like the editor and PDF export do)
await sharp({
  create: { width: 600, height: 800, channels: 3, background: { r: 80, g: 120, b: 200 } },
})
  .jpeg()
  .toFile(path.join(FIXTURE, 'photos/test.jpg'));

const doc = createDocument({ title: 'MCP App Fixture', pageWidth: 600, pageHeight: 800 });
doc.collections.push({
  id: 'c1',
  name: 'Test',
  photos: [
    {
      id: 'p1',
      path: 'photos/test.jpg',
      filename: 'test.jpg',
      width: 600,
      height: 800,
      aspectRatio: 600 / 800,
      collectionId: 'c1',
      placements: [],
    },
  ],
});
doc.spreads.push({
  id: 's1',
  type: 'content',
  pages: [
    {
      id: 'pg1',
      number: 1,
      frames: [
        // Untouched portrait photo in a landscape frame → smart default
        // anchor y=0.3. Hand-computed (fit fill, k=1, no offsets):
        //   s0 = max(515/600, 300/800) = 0.85833; cw = 515, ch = 686.67
        //   x0 = (515-515)*0.5 = 0;  y0 = (300-686.67)*0.3 = -116.0
        //   geo = { left: 0, top: -116.0, width: 515, height: 686.67 }
        {
          id: 'f1',
          type: 'image',
          x: 42.5,
          y: 42.5,
          width: 515,
          height: 300,
          rotation: 0,
          zIndex: 0,
          content: { type: 'image', photoId: 'p1', fit: 'fill' },
        },
        // Panned photo: offsetX disables the smart default (anchor 0.5/0.5)
        //   x0 = 0, y0 = (300-686.67)*0.5 = -193.33
        //   geo = { left: 20, top: -193.33, width: 515, height: 686.67 }
        {
          id: 'f2',
          type: 'image',
          x: 42.5,
          y: 400,
          width: 515,
          height: 300,
          rotation: 0,
          zIndex: 1,
          content: { type: 'image', photoId: 'p1', fit: 'fill', offsetX: 20 },
        },
        {
          id: 'f3',
          type: 'text',
          x: 42.5,
          y: 720,
          width: 515,
          height: 40,
          rotation: 0,
          zIndex: 2,
          content: {
            type: 'text',
            text: 'Hello spread',
            fontSize: 16,
            fontFamily: 'Lora, Georgia, serif',
            fontWeight: 'bold',
            color: '#1a1a1a',
            textAlign: 'center',
            verticalAlign: 'middle',
          },
        },
      ],
    },
    { id: 'pg2', number: 2, frames: [] },
  ],
});
await saveProject(FIXTURE, doc);

// ── MCP stdio client ──
const child = spawn('node', [SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '';
const waiters = new Map();
child.stdout.on('data', (d) => {
  buf += d.toString();
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx);
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && waiters.has(msg.id)) {
      waiters.get(msg.id)(msg);
      waiters.delete(msg.id);
    }
  }
});
let nextId = 1;
function request(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise((resolve) => waiters.set(id, resolve));
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

const init = await request('initialize', {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'selfcheck', version: '0.1.0' },
});
assert(init.result, 'initialize handshake');
notify('notifications/initialized', {});

// 1. Tool listed with UI metadata
const tools = await request('tools/list', {});
const showSpread = tools.result.tools.find((t) => t.name === 'photobook_show_spread');
assert(showSpread, 'photobook_show_spread listed');
assert(
  showSpread?._meta?.ui?.resourceUri === 'ui://photobook/spread-viewer',
  'tool _meta.ui.resourceUri points at the viewer',
);

// 2. Resource reads as self-contained MCP App HTML
const res = await request('resources/read', { uri: 'ui://photobook/spread-viewer' });
const content = res.result?.contents?.[0];
assert(
  content?.mimeType === 'text/html;profile=mcp-app',
  'resource mimeType is text/html;profile=mcp-app',
);
const html = content?.text ?? '';
assert(html.includes('ui/initialize'), 'resource HTML speaks the MCP Apps handshake');
assert(html.includes('ui/notifications/tool-result'), 'resource HTML renders tool results');
assert(html.includes('id="root"'), 'resource HTML has the React root');
assert(!/src="https?:/.test(html), 'resource HTML loads no external scripts');
assert(html.length > 50000, 'resource HTML contains the bundled React app');

// 2b. SpreadCard image-src guard (security boundary): scheme allowlist.
// Read from source — the minified bundle would make string matching fragile.
const spreadCardSrc = fs.readFileSync(
  path.join(ROOT, 'packages/ui/src/components/SpreadCard.tsx'),
  'utf8',
);
assert(
  ['blob:', 'asset:', 'https:'].every((s) => spreadCardSrc.includes(`startsWith('${s}')`)),
  'SpreadCard src allowlist covers blob:/asset:/https:',
);
assert(
  !spreadCardSrc.includes("startsWith('data:") &&
    !spreadCardSrc.includes("startsWith('javascript:"),
  'SpreadCard still rejects data:/javascript: image srcs',
);

// 3. Tool call returns structured spread data with shared geometry
await request('tools/call', {
  name: 'photobook_open_project',
  arguments: { path: FIXTURE },
});
const call = await request('tools/call', {
  name: 'photobook_show_spread',
  arguments: { pageNumber: 1 },
});
const sc = call.result?.structuredContent;
assert(
  !call.result?.isError,
  'show_spread call not an error: ' + (call.result?.content?.[0]?.text ?? ''),
);
assert(sc?.pages?.length === 2, 'structuredContent has 2 pages');
assert(sc?.pageWidth === 600 && sc?.pageHeight === 800, 'page dimensions in points');

const f1 = sc?.pages?.[0]?.frames?.[0];
assert(
  f1?.type === 'image' && f1?.src?.startsWith('data:image/jpeg;base64,'),
  'image frame has data-URI src',
);
assert(near(f1?.x, (42.5 / 600) * 100, 0.001), 'frame x in % of page width');
assert(
  f1?.geo &&
    near(f1.geo.left, 0) &&
    near(f1.geo.top, -116.0) &&
    near(f1.geo.width, 515) &&
    near(f1.geo.height, 686.67),
  `smart-default anchor geometry (got ${JSON.stringify(f1?.geo)})`,
);

const f2 = sc?.pages?.[0]?.frames?.[1];
assert(
  f2?.geo && near(f2.geo.left, 20) && near(f2.geo.top, -193.33),
  `panned photo geometry respects offsetX (got ${JSON.stringify(f2?.geo)})`,
);

const f3 = sc?.pages?.[0]?.frames?.[2];
assert(
  f3?.type === 'text' &&
    f3?.text === 'Hello spread' &&
    f3?.fontSize === 16 &&
    f3?.fontFamily === 'Lora, Georgia, serif' &&
    f3?.fontWeight === 'bold' &&
    f3?.textAlign === 'center',
  'text frame carries inline content styles',
);
assert(call.result?.content?.[0]?.type === 'text', 'text fallback present for non-App hosts');

// 4. Error path
const bad = await request('tools/call', {
  name: 'photobook_show_spread',
  arguments: { spreadIndex: 99 },
});
assert(bad.result?.isError === true, 'out-of-range spread index returns an error');

child.kill();
fs.rmSync(FIXTURE, { recursive: true, force: true });

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
