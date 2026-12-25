// Structural verification of exported PDFs: counts embedded TrueType font
// subsets (FontFile2), ToUnicode maps (=> searchable text) and text-showing
// operators (Tj/TJ) by decompressing content streams.
// Usage: node verify-pdf.mjs <file.pdf> [<file2.pdf> ...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

// MJS script (repo convention: no CJS). createRequire keeps loading CJS
// dependencies (pdf-lib) exactly like the old require() calls.
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import zlib from 'zlib';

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
const { PDFDocument, PDFDict, PDFName } = loadPdfLib();

async function verify(file) {
  const bytes = fs.readFileSync(file);
  const pdf = await PDFDocument.load(bytes);
  let fonts = 0;
  let toUnicode = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (obj.get(PDFName.of('Type')) === PDFName.of('Font')) {
      const desc = pdf.context.lookup(obj.get(PDFName.of('FontDescriptor')));
      if (desc instanceof PDFDict && desc.get(PDFName.of('FontFile2'))) fonts++;
      const tu = pdf.context.lookup(obj.get(PDFName.of('ToUnicode')));
      if (tu) toUnicode++;
    }
  }
  // raw stream scan for text operators
  const raw = bytes.toString('latin1');
  const streamRe = /stream\r?\n/g;
  let m,
    tj = 0,
    streams = 0;
  while ((m = streamRe.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    const data = Buffer.from(raw.slice(start, end), 'latin1');
    try {
      const dec = zlib.inflateSync(data).toString('latin1');
      streams++;
      tj += (dec.match(/\bT[jJ]\b/g) || []).length;
    } catch {}
  }
  console.log(
    `${file.split('/').pop()}: pages=${pdf.getPageCount()} embeddedFonts=${fonts} toUnicode=${toUnicode} decodedStreams=${streams} textOps(Tj/TJ)=${tj}`,
  );
}

(async () => {
  for (const f of process.argv.slice(2)) await verify(f);
})();
