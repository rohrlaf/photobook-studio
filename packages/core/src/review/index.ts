/**
 * Spread review metadata helpers (proposal #57): canonical geometry
 * serialization + SHA-256 hashing for conflict detection.
 *
 * Pure TS + WebCrypto (globalThis.crypto.subtle) so the SAME code runs in
 * the browser (WKWebView, secure context) and Node >= 19 — identical
 * digests on both sides, which matters because the app and the book
 * generator must agree on geometryHash values.
 *
 * Frames are typed structurally (any) on purpose: the editor's frame model
 * and the file's frame model differ slightly, and the canonicalization only
 * reads common fields.
 */

/** Round to 0.01pt so float noise doesn't false-positive conflicts. */
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Canonical geometry string for a spread: every frame's identity + rect +
 * content-relevant fields, in page order. Text frames include their text;
 * image frames include photoId, fit, and pan/zoom content transform.
 *
 * Spread-level frames (Spread.frames) are appended under a `spreadFrames`
 * key ONLY when present — the output for spreads without them is byte-identical
 * to the pre-spread-frames format, so existing geometryHash values stored in
 * reviewed documents stay valid (no false conflict flags after upgrading).
 */
export function canonicalGeometryString(spread: {
  pages: { frames: any[] }[];
  frames?: any[];
}): string {
  const entry = (f: any) => [
    f.type,
    f.content?.photoId ?? f.content?.text ?? null,
    r2(f.x),
    r2(f.y),
    r2(f.width),
    r2(f.height),
    f.rotation ?? 0,
    f.zIndex ?? 0,
    f.content?.fit ?? null,
    f.content?.contentScale ?? null,
    f.content?.offsetX ?? null,
    f.content?.offsetY ?? null,
  ];
  const pages = spread.pages.map((p) => p.frames.map(entry));
  const spreadFrames = (spread.frames ?? []).map(entry);
  return JSON.stringify(spreadFrames.length > 0 ? { pages, spreadFrames } : pages);
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function geometryHash(spread: {
  pages: { frames: any[] }[];
  frames?: any[];
}): Promise<string> {
  return sha256Hex(canonicalGeometryString(spread));
}

/**
 * Canonical build string for buildHash: the document with review metadata
 * stripped (so approvals don't change the build hash) and key order
 * normalized via sorted-key recursion.
 */
export function canonicalBuildString(doc: any): string {
  const strip = (o: any): any => {
    if (Array.isArray(o)) return o.map(strip);
    if (o && typeof o === 'object') {
      const out: any = {};
      for (const k of Object.keys(o).sort()) {
        if (k === 'review') continue;
        out[k] = strip(o[k]);
      }
      return out;
    }
    return o;
  };
  return JSON.stringify(strip(doc));
}

export async function buildHash(doc: any): Promise<string> {
  return sha256Hex(canonicalBuildString(doc));
}
