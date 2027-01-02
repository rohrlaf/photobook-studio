import type { CSSProperties, ReactNode } from 'react';
import { rotatedImgRect } from '@photobook/core/geometry';
import type { SpreadViewData, SpreadViewFrame } from '@photobook/core/spread-view';

/**
 * SpreadCard — presentational spread renderer shared between the studio app
 * (editor Pages panel thumbnails) and the MCP Apps chat card. Pure function
 * of SpreadViewData: no editor state, no Tailwind (inline styles only) so it
 * renders identically inside the sandboxed MCP App iframe.
 *
 * Image placement uses core's shared geometry math (rotatedImgRect over
 * getImageGeometry rects) — the same math the PDF export and the editor
 * canvas use — so crops match editor and print by construction.
 *
 * Two layouts, driven by the data:
 * - card mode (no page.widthPt): equal pages with per-page aspectRatio,
 *   wrapped in the card chrome (mat, padding, shadow) — the MCP Apps chat
 *   card.
 * - panel mode (pages carry widthPt, data may carry rowHeightPt): panels
 *   sized proportionally (cover spine is narrow) inside a row whose
 *   aspectRatio covers the board overhang — used with `bare` by the editor
 *   Pages panel, which keeps its own chrome around the content.
 */

function frameStyle(f: SpreadViewFrame): CSSProperties {
  return {
    position: 'absolute',
    left: `${f.x}%`,
    top: `${f.y}%`,
    width: `${f.w}%`,
    height: `${f.h}%`,
    overflow: 'hidden',
    zIndex: f.zIndex,
    transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
  };
}

/**
 * The card renders inside a sandboxed iframe and receives its payload via
 * postMessage from the host — a trust boundary. Image srcs must match the
 * scheme allowlist below; anything else gets a neutral placeholder:
 * - blob:  — same-origin object URLs the MCP app builds from validated
 *   data: URIs (see mcpApp/main.tsx)
 * - asset: — Tauri's asset protocol, serving the editor's own project files
 *   (Pages panel thumbnails)
 * - https: — remote images
 * data:, javascript:, file: and arbitrary schemes stay rejected: data: URLs
 * can carry active content (the original XSS fix — data: URIs are converted
 * to blob: at the postMessage boundary, never rendered raw) and unknown
 * schemes must never reach <img src>.
 *
 * Guard shape matters for CodeQL: js/xss only treats a `startsWith` test as
 * a barrier (PrefixStringSanitizer) for uses DOMINATED by that test's
 * positive outcome. A compound `&&`/`||` condition over several schemes
 * dominates nothing, so each scheme below gets its own positive branch that
 * dominates its render call. (The js/client-side-unvalidated-url-redirection
 * query only recognizes hostname-restricting prefixes like
 * `https://example.com/` and flags any scheme-only allowlist on URL sinks —
 * a known false positive for <img src>, which never navigates.)
 */
function ImageFrame({
  f,
  pageWidth,
  pageHeight,
}: {
  f: SpreadViewFrame;
  pageWidth: number;
  pageHeight: number;
}) {
  const src = f.src ?? '';
  const frameWpt = (f.w / 100) * pageWidth;
  const frameHpt = (f.h / 100) * pageHeight;

  // Scheme allowlist — one positive branch per scheme, each dominating its
  // render call (see the note above).
  if (src.startsWith('blob:')) return renderImage(src, f, frameWpt, frameHpt);
  if (src.startsWith('asset:')) return renderImage(src, f, frameWpt, frameHpt);
  if (src.startsWith('https:')) return renderImage(src, f, frameWpt, frameHpt);
  return <div style={{ width: '100%', height: '100%', background: '#f0f0f0' }} />;
}

function renderImage(src: string, f: SpreadViewFrame, frameWpt: number, frameHpt: number) {
  if (f.geo) {
    // Explicit geometry — same rect math as the editor canvas and PDF export
    const r = rotatedImgRect(f.geo, f.contentRotation ?? 0, f.mirrorX, f.mirrorY);
    const style: CSSProperties = {
      position: 'absolute',
      left: `${(r.left / frameWpt) * 100}%`,
      top: `${(r.top / frameHpt) * 100}%`,
      width: `${(r.width / frameWpt) * 100}%`,
      height: `${(r.height / frameHpt) * 100}%`,
      maxWidth: 'none',
      transform: r.transform,
      transformOrigin: 'center center',
    };
    return <img src={src} style={style} draggable={false} loading="lazy" alt="" />;
  }

  // Fallback (stretch / invalid dims): classic object-fit rendering — same
  // mapping as the editor canvas (fill→cover, fit→contain, else fill)
  const objectFit = f.fit === 'stretch' ? 'fill' : f.fit === 'fill' ? 'cover' : 'contain';
  return (
    <img
      src={src}
      style={{ width: '100%', height: '100%', objectFit, display: 'block' }}
      draggable={false}
      loading="lazy"
      alt=""
    />
  );
}

function TextFrame({ f, pageWidth }: { f: SpreadViewFrame; pageWidth: number }) {
  const justify =
    f.verticalAlign === 'top' ? 'flex-start' : f.verticalAlign === 'bottom' ? 'flex-end' : 'center';
  const style: CSSProperties = {
    ...frameStyle(f),
    display: 'flex',
    flexDirection: 'column',
    justifyContent: justify,
    fontFamily: f.fontFamily ?? 'Inter, sans-serif',
    // pt → % of page width → container query units
    fontSize: `${((f.fontSize ?? 14) / pageWidth) * 100}cqw`,
    fontWeight: f.fontWeight,
    fontStyle: f.fontStyle,
    color: f.color ?? '#1a1a1a',
    textAlign: (f.textAlign as CSSProperties['textAlign']) ?? 'left',
    lineHeight: 1.3,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    letterSpacing: f.letterSpacing ? `${f.letterSpacing}em` : undefined,
    textTransform: f.textTransform === 'uppercase' ? 'uppercase' : undefined,
  };
  return <div style={style}>{f.text}</div>;
}

export function SpreadCard({
  data,
  bare = false,
  renderEmpty,
}: {
  data: SpreadViewData;
  /**
   * Embed mode: skip the card chrome (mat, padding, shadow) so the spread
   * content renders inside the caller's own container (editor Pages panel).
   */
  bare?: boolean;
  /** Indicator for pages without frames (default: "Empty page" text). */
  renderEmpty?: () => ReactNode;
}) {
  // Panel mode: pages carry their own width (cover spine is narrow) and the
  // row may be taller than a page (cover board overhang). Frame percentages
  // are normalized against these dims by the builder.
  const panelMode = data.pages.some((p) => p.widthPt !== undefined);
  const rowW = data.pages.reduce((n, p) => n + (p.widthPt ?? data.pageWidth), 0);
  const rowH = data.rowHeightPt ?? data.pageHeight;

  // Card mode keeps the mat/padding/shadow chrome unless `bare`; panel mode
  // is chrome-free by construction — the row aspectRatio IS the layout and
  // the embedder (editor Pages panel) supplies its own container chrome.
  // position:relative on every variant: the spread-frames overlay below
  // anchors to the row.
  const rowStyle: CSSProperties = panelMode
    ? {
        display: 'flex',
        gap: 2,
        width: '100%',
        aspectRatio: `${rowW} / ${rowH}`,
        position: 'relative',
      }
    : bare
      ? { display: 'flex', gap: 2, width: '100%', position: 'relative' }
      : {
          display: 'flex',
          gap: 2,
          padding: 2,
          background: 'light-dark(#d4d4d4, #3a3a3a)',
          borderRadius: 4,
          boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
          position: 'relative',
        };

  // Spread-level frames render in an overlay spanning the WHOLE row (above
  // the pages), so a cross-gutter frame is one continuous image — the page
  // gap does not cut it. Their x/w percentages are row-relative (unlike page
  // frames, which are panel-relative). Card mode's 2px mat padding shifts
  // the row content, so the overlay insets by the same amount there.
  const spreadOverlayInset = !panelMode && !bare ? 2 : 0;

  return (
    <div style={rowStyle}>
      {data.pages.map((page) => {
        // Frame math is relative to the panel's own dims in panel mode
        const pageW = page.widthPt ?? data.pageWidth;
        const pageH = data.rowHeightPt ?? data.pageHeight;
        const pageStyle: CSSProperties = {
          position: 'relative',
          background: '#ffffff',
          overflow: 'hidden',
          containerType: 'inline-size',
          ...(panelMode
            ? {
                flexGrow: pageW,
                flexBasis: 0,
                flexShrink: 1,
                borderRadius: 2,
              }
            : {
                flex: '1 1 0',
                aspectRatio: `${data.pageWidth} / ${data.pageHeight}`,
              }),
        };
        return (
          <div key={page.number} style={pageStyle}>
            {page.frames.length === 0 &&
              (renderEmpty ? (
                renderEmpty()
              ) : (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#b0b0b0',
                    fontSize: '3cqw',
                  }}
                >
                  Empty page
                </div>
              ))}
            {page.frames.map((f, i) =>
              f.type === 'image' ? (
                <div key={i} style={frameStyle(f)}>
                  <ImageFrame f={f} pageWidth={pageW} pageHeight={pageH} />
                </div>
              ) : (
                <TextFrame key={i} f={f} pageWidth={pageW} />
              ),
            )}
          </div>
        );
      })}

      {/* Spread-level frames — one continuous frame across the gutter,
          above the page frames (same order as the PDF export). */}
      {data.spreadFrames && data.spreadFrames.length > 0 && (
        <div
          style={{
            position: 'absolute',
            left: spreadOverlayInset,
            top: spreadOverlayInset,
            right: spreadOverlayInset,
            bottom: spreadOverlayInset,
            pointerEvents: 'none',
            containerType: 'inline-size',
          }}
        >
          {data.spreadFrames.map((f, i) =>
            f.type === 'image' ? (
              <div key={i} style={frameStyle(f)}>
                <ImageFrame f={f} pageWidth={rowW} pageHeight={rowH} />
              </div>
            ) : (
              <TextFrame key={i} f={f} pageWidth={rowW} />
            ),
          )}
        </div>
      )}
    </div>
  );
}
