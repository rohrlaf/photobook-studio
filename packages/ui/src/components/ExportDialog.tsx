import { useState, useEffect } from 'react';
import { FileDown, Loader2 } from 'lucide-react';
import { Modal, DialogButton } from './Modal';
import { getPreferredPdfMode } from '@photobook/print';
import type { PhotobookDocument } from '@photobook/types';

/**
 * Sanitize a document title for use as an export filename.
 * Mirrors core's sanitizeFilename (packages/core/src/export/pdf.ts) — kept
 * inline here because core's export module pulls in Node.js-only dependencies
 * (sharp, fs) that cannot load in the webview. The authoritative sanitization
 * happens CLI-side at export time; this is display-only.
 */
function displaySanitizeFilename(raw: string): string {
  let out = '';
  let inInvalidRun = false;
  for (const ch of raw) {
    const code = ch.codePointAt(0)!;
    const isWord =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      code === 0x5f;
    if (isWord || code === 0x2d) {
      out += ch;
      inInvalidRun = false;
    } else if (!inInvalidRun) {
      out += '-';
      inInvalidRun = true;
    }
  }
  let start = 0;
  while (start < out.length && out[start] === '-') start++;
  let end = out.length;
  while (end > start && out[end - 1] === '-') end--;
  return out.slice(start, end) || 'photobook';
}

export interface ExportDialogProps {
  doc: PhotobookDocument;
  projectPath: string;
  onClose: () => void;
  onExport: (options: {
    spreads: boolean;
    includeBleed: boolean;
    cropMarks: boolean;
  }) => Promise<{ innerPath: string; coverPath?: string; warnings?: string[] }>;
}

export function ExportDialog({ doc, projectPath, onClose, onExport }: ExportDialogProps) {
  const serviceId = doc.printConfig?.serviceId;
  const defaultSpreads = getPreferredPdfMode(serviceId) === 'spreads';

  const [spreads, setSpreads] = useState(defaultSpreads);
  const [includeBleed, setIncludeBleed] = useState(true);
  const [cropMarks, setCropMarks] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<{
    innerPath: string;
    coverPath?: string;
    warnings?: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const title = displaySanitizeFilename(doc.meta?.title ?? 'photobook');
  const innerFilename = spreads ? `${title}-inner-spreads.pdf` : `${title}-inner.pdf`;
  const coverFilename = `${title}-cover.pdf`;
  const exportsDir = `${projectPath}/exports`;

  // Reset the toggle default if the print service changes while open
  useEffect(() => {
    setSpreads(getPreferredPdfMode(serviceId) === 'spreads');
  }, [serviceId]);

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    setResult(null);
    try {
      const res = await onExport({ spreads, includeBleed, cropMarks });
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      title="Export PDF"
      onClose={onClose}
      footer={
        result ? (
          <DialogButton primary onClick={onClose}>
            Done
          </DialogButton>
        ) : (
          <>
            <DialogButton onClick={onClose} disabled={exporting}>
              Cancel
            </DialogButton>
            <DialogButton primary onClick={handleExport} disabled={exporting}>
              {exporting ? (
                <span className="flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin" />
                  Exporting…
                </span>
              ) : (
                'Export'
              )}
            </DialogButton>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-success">
            <FileDown size={18} />
            <span className="font-semibold">Export complete</span>
          </div>
          <div className="rounded-lg bg-bg-inset p-3 text-xs space-y-1.5">
            <div>
              <span className="text-text-muted">Inner pages: </span>
              <span className="text-text-primary font-mono">{result.innerPath}</span>
            </div>
            {result.coverPath && (
              <div>
                <span className="text-text-muted">Cover: </span>
                <span className="text-text-primary font-mono">{result.coverPath}</span>
              </div>
            )}
          </div>
          {result.warnings && result.warnings.length > 0 && (
            <div className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-xs">
              <div className="font-semibold text-warning mb-1">
                {result.warnings.length} warning(s):
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-text-secondary">
                {result.warnings.slice(0, 10).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
                {result.warnings.length > 10 && (
                  <li className="text-text-muted">…and {result.warnings.length - 10} more</li>
                )}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Spreads vs single pages toggle */}
          <div>
            <div className="text-xs text-text-muted mb-1.5">Page layout</div>
            <div className="flex rounded-md border border-border overflow-hidden">
              <button
                onClick={() => setSpreads(false)}
                className={`flex-1 px-3 py-2 text-sm cursor-pointer transition-colors ${
                  !spreads
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                Single pages
              </button>
              <button
                onClick={() => setSpreads(true)}
                className={`flex-1 px-3 py-2 text-sm cursor-pointer transition-colors ${
                  spreads
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                Spreads
              </button>
            </div>
            <p className="mt-1.5 text-xs text-text-dim">
              {spreads
                ? 'One PDF page per spread (continuous layflat across the gutter).'
                : 'One PDF page per single page, in reading order.'}
              {serviceId && getPreferredPdfMode(serviceId) === 'spreads' && (
                <span className="text-text-muted">
                  {' '}
                  — default for {doc.printConfig?.serviceId}.
                </span>
              )}
            </p>
          </div>

          {/* Bleed + crop marks */}
          <div className="space-y-2">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeBleed}
                onChange={(e) => setIncludeBleed(e.target.checked)}
                className="w-4 h-4 rounded border-border accent-accent cursor-pointer"
              />
              <span className="text-sm text-text-primary">Include bleed</span>
              <span className="text-xs text-text-dim">(3mm on all cut edges)</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cropMarks}
                onChange={(e) => setCropMarks(e.target.checked)}
                className="w-4 h-4 rounded border-border accent-accent cursor-pointer"
              />
              <span className="text-sm text-text-primary">Crop marks</span>
            </label>
          </div>

          {/* Output location + filename preview */}
          <div className="rounded-lg bg-bg-inset p-3 text-xs space-y-1.5">
            <div>
              <span className="text-text-muted">Location: </span>
              <span className="text-text-secondary font-mono">{exportsDir}/</span>
            </div>
            <div>
              <span className="text-text-muted">Files: </span>
              <span className="text-text-primary font-mono">{innerFilename}</span>
              <span className="text-text-secondary font-mono">, {coverFilename}</span>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-error/40 bg-error-bg p-3 text-xs text-error-text">
              {error}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
