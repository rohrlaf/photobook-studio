import { useEffect, useRef, useState } from 'react';
import type { EditorPhoto } from '../editor/useEditorState';
import { placementsLabel } from '../lib/placements';
import { RectangleHorizontal, RectangleVertical, Square, Check, AlertTriangle, Copy, X } from 'lucide-react';

/** Orientation icon matching the frame badge (RectangleHorizontal/Vertical). */
export function OrientationIcon({ photo, size = 11 }: { photo: { width: number; height: number }; size?: number }) {
  if (photo.width > photo.height) return <RectangleHorizontal size={size} />;
  if (photo.height > photo.width) return <RectangleVertical size={size} />;
  return <Square size={size} />;
}

// ============================================================================
// Shared Photo Tooltip — the single tooltip component used by both the
// editor canvas (via the frame badge) and the Photos panel. Same rows,
// same information, everywhere.
//
// Interaction model: CLICK to open (via the trigger element, marked with
// [data-photo-tooltip-trigger]), click the trigger again / the X / anywhere
// outside to close. No hover involvement — hovering through the photo
// sidebar never opens or closes anything.
// ============================================================================

export interface TooltipData {
  photo: EditorPhoto;
  /** Anchor point for the fixed tooltip position (image rect edge),
      NOT the cursor — the tooltip stays put next to the image. */
  x: number;
  y: number;
  /** Which side of the anchor point the tooltip sits on. */
  side?: 'left' | 'right';
  /** Effective print resolution of this placement (when computable) */
  printDpi?: number | null;
}

/** Clipboard copy with a textarea fallback for WKWebView. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

export function PhotoTooltip({ data, onClose }: {
  data: TooltipData;
  /** Close request — X button or a click outside the tooltip. Clicks on
      the trigger element are ignored here; the trigger toggles itself. */
  onClose: () => void;
}) {
  const { photo } = data;
  const captureDate = extractCaptureDate(photo.filename);
  const orientation = photo.width > photo.height ? 'Landscape' : photo.height > photo.width ? 'Portrait' : 'Square';
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Click outside closes. Capture phase, so canvas/panel handlers that
  // stopPropagation cannot swallow the event. Clicks inside the tooltip
  // and on the trigger element are ignored.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      if (target.closest?.('[data-photo-tooltip-trigger]')) return;
      onClose();
    };
    window.addEventListener('mousedown', handler, true);
    return () => window.removeEventListener('mousedown', handler, true);
  }, [onClose]);

  // Fixed position next to the image: explicit side of the anchor point,
  // clamped to the window. No cursor following.
  const TOOLTIP_W = 300;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const side = data.side ?? 'right';
  const rawLeft = side === 'right' ? data.x : data.x - TOOLTIP_W;
  const left = Math.max(8, Math.min(rawLeft, vw - TOOLTIP_W - 8));
  const top = Math.max(8, Math.min(data.y, vh - 300));

  const onCopy = async () => {
    await copyText(photo.filename);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      ref={rootRef}
      className="fixed z-[999]"
      style={{ left, top, width: TOOLTIP_W }}
      onMouseDown={(e) => e.stopPropagation()}
    >
    <div className="bg-bg-elevated border border-border-light rounded-lg shadow-2xl p-3">
      {/* Filename with the copy button always visible, inlined right after
          the name (flex column for the name, so the button never overlaps
          or weirdly pushes the text), plus the close X top right. */}
      <div className="flex items-start gap-1 mb-1.5">
        <div className="text-xs font-semibold text-text-primary break-all leading-snug flex-1 min-w-0">
          {photo.filename}
        </div>
        <button
          onClick={onCopy}
          title={copied ? 'Copied!' : 'Copy photo name'}
          aria-label="Copy photo name"
          className="flex-shrink-0 p-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-tertiary cursor-pointer"
        >
          {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
        </button>
        <button
          onClick={onClose}
          title="Close"
          aria-label="Close"
          className="flex-shrink-0 p-1 -mr-1 -mt-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-tertiary cursor-pointer"
        >
          <X size={12} />
        </button>
      </div>
      <div className="space-y-1 text-[11px] text-text-secondary">
        {/* Order mirrors the frame badge: orientation, ratio, print dpi —
            then the secondary info (captured, collection below it). */}
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Orientation</span>
          <span className="flex items-center gap-1"><OrientationIcon photo={photo} />{orientation}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Ratio</span>
          <span>{formatRatio(photo.aspectRatio)}</span>
        </div>
        {data.printDpi !== undefined && data.printDpi !== null && (
          <div className="flex justify-between gap-4">
            <span className="text-text-muted">Print</span>
            <span className={`flex items-center gap-1 ${data.printDpi < 300 ? 'text-orange-400 font-medium' : 'text-success'}`}>
              {data.printDpi < 300 ? <AlertTriangle size={11} /> : <Check size={11} />}
              {Math.round(data.printDpi)}dpi {data.printDpi < 300 ? '<' : '≥'} 300dpi
            </span>
          </div>
        )}
        {captureDate && (
          <div className="flex justify-between gap-4">
            <span className="text-text-muted">Captured</span>
            <span>{captureDate}</span>
          </div>
        )}
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Collection</span>
          <span className="truncate max-w-[140px]">{photo.collectionName}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Resolution</span>
          <span>{photo.width} × {photo.height}px</span>
        </div>
        {photo.placements.length > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-text-muted">Placed on</span>
            <span className="text-success">{placementsLabel(photo.placements)}</span>
          </div>
        )}
      </div>
    </div>
    </div>
  );
}

export function extractCaptureDate(filename: string): string | null {
  const isoMatch = filename.match(/(\d{4})-(\d{2})-(\d{2})[ _](\d{2})[-_](\d{2})/);
  if (isoMatch) {
    const [, y, m, d, h, min] = isoMatch;
    return `${y}-${m}-${d} ${h}:${min}`;
  }
  const compactMatch = filename.match(/(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/);
  if (compactMatch) {
    const [, y, m, d, h, min] = compactMatch;
    return `${y}-${m}-${d} ${h}:${min}`;
  }
  const dateOnly = filename.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  return null;
}

export function formatRatio(ratio: number): string {
  const common: [number, string][] = [
    [1, '1:1'], [3/2, '3:2'], [2/3, '2:3'], [4/3, '4:3'], [3/4, '3:4'],
    [16/9, '16:9'], [9/16, '9:16'], [5/4, '5:4'], [4/5, '4:5'],
  ];
  for (const [value, label] of common) {
    if (Math.abs(ratio - value) < 0.01) return label;
  }
  return `${ratio.toFixed(2)}:1`;
}
