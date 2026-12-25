// Extract single pages from a PDF into a new file — for visual checks
// (e.g. render one page via `qlmanage -t -s 1600 -o <dir> <file.pdf>`).
// Usage: node extract-pages.mjs <in.pdf> <out.pdf> <pageIndex0> [<pageIndex0> ...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

// MJS script (repo convention: no CJS). createRequire keeps loading CJS
// dependencies (pdf-lib) exactly like the old require() calls.
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// pdf-lib is a dependency of packages/core, not of the repo root — and node
// resolves modules relative to THIS script's path, not the cwd. Walk up from
// the script until we find the core package's node_modules.
function loadPdfLib() {
  try {
    return require('pdf-lib');
  } catch {}
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'packages', 'core', 'node_modules', 'pdf-lib');
    if (fs.existsSync(candidate)) return require(candidate);
    dir = path.dirname(dir);
  }
  throw new Error('pdf-lib not found — run this script from inside the photobook repo');
}
const { PDFDocument } = loadPdfLib();

(async () => {
  const [inPath, outPath, ...idx] = process.argv.slice(2);
  const src = await PDFDocument.load(fs.readFileSync(inPath));
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, idx.map(Number));
  for (const p of pages) out.addPage(p);
  fs.writeFileSync(outPath, await out.save());
  console.log('wrote', outPath, 'pages:', idx.join(','));
})();
