import { useState } from 'react';
import type { EditorPhoto } from '../editor/useEditorState';
import { placementsLabel } from '../lib/placements';
import { RectangleHorizontal, RectangleVertical, Square, Check, AlertTriangle, Copy } from 'lucide-react';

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
// ============================================================================

export interface TooltipData {
  photo: EditorPhoto;
  /** Anchor point for the fixed tooltip position (image rect corner),
      NOT the cursor — the tooltip stays put next to the image. */
  x: number;
  y: number;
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

export function PhotoTooltip({ data, onMouseEnter, onMouseLeave }: {
  data: TooltipData;
  /** Hover-intent handlers so the pointer can travel from the trigger to the
      tooltip (e.g. to reach the copy button) without it closing. */
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}) {
  const { photo } = data;
  const captureDate = extractCaptureDate(photo.filename);
  const orientation = photo.width > photo.height ? 'Landscape' : photo.height > photo.width ? 'Portrait' : 'Square';
  const [copied, setCopied] = useState(false);

  // Flip near the right/bottom window edge so values are never clipped
  const TOOLTIP_W = 300;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const left = data.x + 16 + TOOLTIP_W > vw ? Math.max(8, data.x - TOOLTIP_W - 16) : data.x + 16;
  const top = Math.max(8, Math.min(data.y + 16, vh - 280));

  const onCopy = async () => {
    await copyText(photo.filename);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed z-[999] group bg-bg-elevated border border-border-light rounded-lg shadow-2xl p-3 max-w-[300px]"
      style={{ left, top }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {/* Filename — full name; the copy button only appears on hover and
          is absolutely positioned so it never reserves space or truncates
          the name prematurely. */}
      <div className="relative mb-1.5">
        <div className="text-xs font-semibold text-text-primary break-all leading-snug pr-0 group-hover:pr-7 transition-[padding]">
          {photo.filename}
        </div>
        <button
          onClick={onCopy}
          title={copied ? 'Copied!' : 'Copy photo name'}
          className="absolute top-0 right-0 p-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-tertiary cursor-pointer opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
        >
          {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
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
