import type { EditorPhoto } from '../editor/useEditorState';
import { placementsLabel } from '../lib/placements';
import { RectangleHorizontal, RectangleVertical, Square, Check, AlertTriangle } from 'lucide-react';

/** Orientation icon matching the frame badge (RectangleHorizontal/Vertical). */
export function OrientationIcon({ photo, size = 11 }: { photo: { width: number; height: number }; size?: number }) {
  if (photo.width > photo.height) return <RectangleHorizontal size={size} />;
  if (photo.height > photo.width) return <RectangleVertical size={size} />;
  return <Square size={size} />;
}

// ============================================================================
// Shared Photo Tooltip — used by PhotoPanel and EditorCanvas
// ============================================================================

export interface TooltipData {
  photo: EditorPhoto;
  x: number;
  y: number;
  /** Effective print resolution of this placement (canvas only) */
  printDpi?: number | null;
}

export function PhotoTooltip({ data }: { data: TooltipData }) {
  const { photo } = data;
  const captureDate = extractCaptureDate(photo.filename);
  const orientation = photo.width > photo.height ? 'Landscape' : photo.height > photo.width ? 'Portrait' : 'Square';

  // Flip near the right/bottom window edge so values are never clipped
  const TOOLTIP_W = 280;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const left = data.x + 16 + TOOLTIP_W > vw ? Math.max(8, data.x - TOOLTIP_W - 16) : data.x + 16;
  const top = Math.max(8, Math.min(data.y + 16, vh - 240));

  return (
    <div
      className="fixed z-[999] pointer-events-none bg-bg-elevated border border-border-light rounded-lg shadow-2xl p-3 max-w-[280px]"
      style={{ left, top }}
    >
      <div className="text-xs font-semibold text-text-primary mb-1.5 truncate" title={photo.filename}>
        {photo.filename}
      </div>
      <div className="space-y-1 text-[11px] text-text-secondary">
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Resolution</span>
          <span>{photo.width} × {photo.height}px</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-text-muted">Ratio</span>
          <span className="flex items-center gap-1"><OrientationIcon photo={photo} />{formatRatio(photo.aspectRatio)} · {orientation}</span>
        </div>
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
        {photo.placements.length > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-text-muted">Placed on</span>
            <span className="text-success">{placementsLabel(photo.placements)}</span>
          </div>
        )}
        {data.printDpi !== undefined && data.printDpi !== null && (
          <div className="flex justify-between gap-4">
            <span className="text-text-muted">Print</span>
            <span className={`flex items-center gap-1 ${data.printDpi < 300 ? 'text-orange-400 font-medium' : 'text-success'}`}>
              {data.printDpi < 300 ? <AlertTriangle size={11} /> : <Check size={11} />}
              {Math.round(data.printDpi)}dpi {data.printDpi < 300 ? '<' : '≥'} 300dpi
            </span>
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
