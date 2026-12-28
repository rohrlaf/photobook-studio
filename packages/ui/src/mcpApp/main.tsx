/**
 * MCP Apps spread viewer — entry point bundled into the
 * ui://photobook/spread-viewer resource (see packages/mcp/build-app.mjs).
 *
 * Speaks the MCP Apps JSON-RPC-over-postMessage handshake (spec 2026-01-26):
 * ui/initialize → ui/notifications/initialized, renders
 * ui/notifications/tool-result structuredContent with the shared SpreadCard
 * component, and reports its height via ui/notifications/size-changed.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SpreadViewData } from '@photobook/core/spread-view';
import { SpreadCard } from '../components/SpreadCard';

function post(msg: unknown): void {
  window.parent.postMessage(msg, '*');
}

let nextId = 1;
const pending = new Map<
  number,
  { resolve: (v: { hostContext?: { theme?: string } }) => void; reject: (e: Error) => void }
>();

function sendRequest(
  method: string,
  params: unknown,
): Promise<{ hostContext?: { theme?: string } }> {
  const id = nextId++;
  post({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

function sendNotification(method: string, params: unknown): void {
  post({ jsonrpc: '2.0', method, params });
}

/**
 * Trust boundary: the iframe receives its payload via postMessage from the
 * host, so frame srcs are untrusted. Convert the server's data: URIs to
 * same-origin blob: URLs here — the card then only ever renders opaque
 * blob: URLs, which cannot carry script or foreign origins. (CodeQL js/xss
 * recognizes the blob: scheme guard as a barrier; data: URLs are treated as
 * potentially dangerous because data:text/html can script.)
 */
function dataUriToBlobUrl(src: unknown): string | null {
  if (typeof src !== 'string' || !src.startsWith('data:image/')) return null;
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const mime = src.slice('data:'.length, comma);
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) return null;
  const b64 = src.slice(comma + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return null;
  }
}

let blobUrls: string[] = [];
function revokeBlobUrls(): void {
  for (const u of blobUrls) URL.revokeObjectURL(u);
  blobUrls = [];
}

function App() {
  const [data, setData] = useState<SpreadViewData | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || msg.jsonrpc !== '2.0') return;
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || 'Request failed'));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method === 'ui/notifications/tool-result') {
        const result = msg.params;
        const sc = result?.structuredContent as SpreadViewData | undefined;
        if (sc?.pages?.length) {
          // Convert data: URIs to blob: URLs at the trust boundary
          revokeBlobUrls();
          const converted: SpreadViewData = {
            ...sc,
            pages: sc.pages.map((p) => ({
              ...p,
              frames: p.frames.map((f) => {
                if (f.type !== 'image') return f;
                const url = dataUriToBlobUrl(f.src);
                if (url) blobUrls.push(url);
                return { ...f, src: url ?? '' };
              }),
            })),
          };
          setData(converted);
          setFallback(null);
          setError(null);
        } else {
          const text = (result?.content ?? [])
            .filter((c: { type?: string }) => c.type === 'text')
            .map((c: { text?: string }) => c.text ?? '')
            .join('\n');
          if (text) setFallback(text);
          else setError('No spread data in tool result.');
        }
      } else if (msg.method === 'ui/notifications/host-context-changed') {
        const theme = (msg.params as { theme?: string } | undefined)?.theme;
        if (theme) document.documentElement.style.colorScheme = theme;
      }
    };
    window.addEventListener('message', onMessage);

    sendRequest('ui/initialize', {
      protocolVersion: '2026-01-26',
      capabilities: {},
      appCapabilities: { availableDisplayModes: ['inline'] },
      clientInfo: { name: 'photobook-spread-viewer', version: '0.2.0' },
    })
      .then((result) => {
        const theme = result?.hostContext?.theme;
        if (theme) document.documentElement.style.colorScheme = theme;
        sendNotification('ui/notifications/initialized', {});
      })
      .catch((e: Error) => setError(`Host handshake failed: ${e.message}`));

    return () => {
      window.removeEventListener('message', onMessage);
      revokeBlobUrls();
    };
  }, []);

  // Report content size so the host can size the iframe (flexible height)
  useEffect(() => {
    const el = document.getElementById('root');
    if (!el) return;
    const ro = new ResizeObserver(() => {
      sendNotification('ui/notifications/size-changed', {
        height: el.offsetHeight,
        width: document.documentElement.clientWidth || undefined,
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      style={{
        padding: 12,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif",
        color: 'light-dark(#1a1a1a, #fafafa)',
      }}
    >
      {data ? (
        <>
          <div style={{ fontSize: 12, opacity: 0.55, margin: '0 0 8px 2px' }}>
            Pages {data.pages.map((p) => p.number).join('–')}
          </div>
          <SpreadCard data={data} />
        </>
      ) : error ? (
        <div
          style={{
            fontSize: 13,
            color: 'light-dark(#b3261e, #ffb4ab)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {error}
        </div>
      ) : fallback ? (
        <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', opacity: 0.8 }}>{fallback}</div>
      ) : (
        <div style={{ fontSize: 12, opacity: 0.55 }}>Loading spread…</div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
