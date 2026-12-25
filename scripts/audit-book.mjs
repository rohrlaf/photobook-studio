// Deterministic photobook quality audit — CLI wrapper around the core audit
// module (packages/core/src/audit). The same code powers the photobook_audit
// MCP tool, so script and MCP can never drift apart.
//
// Usage (from anywhere inside the repo):
//   node scripts/audit-book.mjs <project-dir> [--mapping path/to/mapping.json]
//
// <project-dir> must contain photobook.json (either the raw document or a
// { document: ... } wrapper). Exit code 0 = clean, 1 = violations found.
// Requires the core package to be built (pnpm build) — dist/ is imported.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function loadCore() {
  let dir = path.dirname(new URL(import.meta.url).pathname);
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'packages', 'core', 'dist', 'index.js');
    if (fs.existsSync(candidate)) return import(pathToFileURL(candidate).href);
    dir = path.dirname(dir);
  }
  throw new Error('packages/core/dist not found — run `pnpm build` first (from the repo root)');
}

const args = process.argv.slice(2);
const projectDir = args[0];
if (!projectDir) {
  console.error(
    'usage: node scripts/audit-book.mjs <project-dir> [--mapping path/to/mapping.json]',
  );
  process.exit(2);
}
const mappingIdx = args.indexOf('--mapping');
const mappingPath = mappingIdx >= 0 ? args[mappingIdx + 1] : null;

const core = await loadCore();
const { auditDocument, formatAuditReport, parseLocationMapping } = core;

const raw = JSON.parse(fs.readFileSync(path.join(projectDir, 'photobook.json'), 'utf-8'));
const doc = raw.document ?? raw;

let locations;
if (mappingPath) {
  locations = parseLocationMapping(JSON.parse(fs.readFileSync(mappingPath, 'utf-8')));
}

const violations = auditDocument(doc, { locations });
console.log(formatAuditReport(doc, violations, { title: `${projectDir}` }));
process.exit(violations.length === 0 ? 0 : 1);
