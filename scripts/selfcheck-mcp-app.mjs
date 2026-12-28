#!/usr/bin/env node
/**
 * Self-check for the MCP Apps spread preview (PR vibe/mcp-apps-spread-preview).
 * Speaks real MCP JSON-RPC over stdio to the built server and asserts:
 *   1. photobook_show_spread is listed with _meta.ui.resourceUri
 *   2. ui://photobook/spread-viewer resource reads as text/html;profile=mcp-app
 *   3. tools/call returns structuredContent with % geometry + data-URI images
 * Run: node scripts/selfcheck-mcp-app.mjs
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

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

// ── Fixture project ──
const { createDocument, saveProject } = await import(CORE);
import { createRequire } from 'node:module';
const coreRequire = createRequire(path.join(ROOT, 'packages/core/dist/index.js'));
const sharp = coreRequire('sharp');

fs.rmSync(FIXTURE, { recursive: true, force: true });
fs.mkdirSync(path.join(FIXTURE, 'photos'), { recursive: true });

// 800x600 test JPEG
await sharp({
  create: { width: 800, height: 600, channels: 3, background: { r: 80, g: 120, b: 200 } },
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
      width: 800,
      height: 600,
      aspectRatio: 800 / 600,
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
        {
          id: 'f1',
          type: 'image',
          x: 42.5,
          y: 42.5,
          width: 515,
          height: 300,
          rotation: 0,
          zIndex: 0,
          content: { type: 'image', photoId: 'p1', fit: 'fill', focalPoint: { x: 0.5, y: 0.5 } },
        },
        {
          id: 'f2',
          type: 'text',
          x: 42.5,
          y: 400,
          width: 515,
          height: 100,
          rotation: 0,
          zIndex: 1,
          content: { type: 'text', text: 'Hello spread' },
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

// 2. Resource reads as MCP App HTML
const res = await request('resources/read', { uri: 'ui://photobook/spread-viewer' });
const content = res.result?.contents?.[0];
assert(
  content?.mimeType === 'text/html;profile=mcp-app',
  'resource mimeType is text/html;profile=mcp-app',
);
assert(content?.text?.includes('ui/initialize'), 'resource HTML speaks the MCP Apps handshake');
assert(
  content?.text?.includes('ui/notifications/tool-result'),
  'resource HTML renders tool results',
);

// 3. Tool call returns structured spread data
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
assert(Math.abs(f1?.x - (42.5 / 600) * 100) < 0.001, 'frame x in % of page width');
assert(f1?.fit === 'cover' && f1?.objectPosition === '50% 50%', 'fit + focal point mapped');
const f2 = sc?.pages?.[0]?.frames?.[1];
assert(
  f2?.type === 'text' && f2?.text === 'Hello spread' && f2?.fontSize > 0,
  'text frame with resolved style',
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
