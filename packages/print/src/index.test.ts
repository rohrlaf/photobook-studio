import { describe, it, expect } from 'vitest';
import { getPreferredPdfMode, getPrintService } from './index.js';

describe('getPreferredPdfMode', () => {
  it('returns spreads for Saal Digital (their importer maps one PDF page to one spread)', () => {
    expect(getPreferredPdfMode('saal-digital')).toBe('spreads');
  });

  it('returns pages for Pixum', () => {
    expect(getPreferredPdfMode('pixum')).toBe('pages');
  });

  it('returns pages for WhiteWall', () => {
    expect(getPreferredPdfMode('whitewall')).toBe('pages');
  });

  it('defaults to pages for unknown service IDs', () => {
    expect(getPreferredPdfMode('nonexistent')).toBe('pages');
  });

  it('defaults to pages for undefined', () => {
    expect(getPreferredPdfMode(undefined)).toBe('pages');
  });

  it('reads the preference from the service definition (data-driven)', () => {
    const saal = getPrintService('saal-digital');
    expect(saal?.preferredPdfMode).toBe('spreads');
  });
});
