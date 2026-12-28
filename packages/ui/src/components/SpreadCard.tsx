import type { CSSProperties } from 'react';
import { rotatedImgRect } from '@photobook/core/geometry';
import type { SpreadViewData, SpreadViewFrame } from '@photobook/core/spread-view';

/**
 * SpreadCard — presentational spread renderer shared between the studio app
 * and the MCP Apps chat card. Pure function of SpreadViewData (from core's
 * buildSpreadViewData): no editor state, no Tailwind (inline styles only) so
 * it renders identically inside the sandboxed MCP App iframe.
 *
 * Image placement uses core's shared geometry math (rotatedImgRect over
 * getImageGeometry rects) — the same math the PDF export and the editor
 * canvas use — so crops match editor and print by construction.
 */

function frameStyle(f: SpreadViewFrame): CSSProperties {
  return {
    position: 'absolute',
    left: `${f.x}%`,
    top: `${f.y}%`,
    width: `${f.w}%`,
    height: `${f.h}%`,
    overflow: 'hidden',
    transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
  };
}

/**
 * The card renders inside a sandboxed iframe and receives its payload via
 * postMessage from the host — a trust boundary. Only same-origin blob: URLs
 * (constructed by the app from validated data: URIs, see mcpApp/main.tsx)
 * reach <img src>; anything else gets a neutral placeholder. CodeQL js/xss
 * recognizes the blob: scheme guard as a barrier. Editor adoption must
 * extend this allowlist for its own URL schemes (asset:, https:).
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
  if (!f.src || !f.src.startsWith('blob:')) {
    return <div style={{ width: '100%', height: '100%', background: '#f0f0f0' }} />;
  }
  const frameWpt = (f.w / 100) * pageWidth;
  const frameHpt = (f.h / 100) * pageHeight;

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
    return <img src={f.src} style={style} draggable={false} alt="" />;
  }

  // Fallback (stretch / invalid dims): classic object-fit rendering
  const objectFit = f.fit === 'stretch' ? 'fill' : f.fit === 'fill' ? 'cover' : 'contain';
  return (
    <img
      src={f.src}
      style={{ width: '100%', height: '100%', objectFit, display: 'block' }}
      draggable={false}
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
  };
  return <div style={style}>{f.text}</div>;
}

export function SpreadCard({ data }: { data: SpreadViewData }) {
  return (
    <div
      style={{
        display: 'flex',
        gap: 2,
        padding: 2,
        background: 'light-dark(#d4d4d4, #3a3a3a)',
        borderRadius: 4,
        boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
      }}
    >
      {data.pages.map((page) => (
        <div
          key={page.number}
          style={
            {
              position: 'relative',
              flex: '1 1 0',
              aspectRatio: `${data.pageWidth} / ${data.pageHeight}`,
              background: '#ffffff',
              overflow: 'hidden',
              containerType: 'inline-size',
            } as CSSProperties
          }
        >
          {page.frames.length === 0 && (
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
          )}
          {page.frames.map((f, i) =>
            f.type === 'image' ? (
              <div key={i} style={frameStyle(f)}>
                <ImageFrame f={f} pageWidth={data.pageWidth} pageHeight={data.pageHeight} />
              </div>
            ) : (
              <TextFrame key={i} f={f} pageWidth={data.pageWidth} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}
