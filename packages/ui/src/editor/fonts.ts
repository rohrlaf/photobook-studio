/**
 * Font choices for text frames — macOS system fonts, available both in the
 * WKWebView editor and in PDF export via fontconfig (see ensureMacOSFonts in
 * core/export/pdf.ts), so WYSIWYG holds between screen and print.
 *
 * shortcut: true system-font enumeration (querying every installed face) is
 * not feasible in WKWebView — the Local Font Access API is Chromium-only and
 * no Rust enumeration command exists. Upgrade path: add a Tauri command that
 * lists fonts via core-text / fontconfig and merge them into FONT_GROUPS.
 */
export const FONT_GROUPS: { label: string; fonts: { value: string; label: string }[] }[] = [
  {
    label: 'Sans',
    fonts: [
      { value: 'Inter, sans-serif', label: 'Inter' },
      { value: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", label: 'System UI' },
      { value: "'Helvetica Neue', Helvetica, Arial, sans-serif", label: 'Helvetica Neue' },
      { value: "'Avenir Next', Avenir, 'Segoe UI', sans-serif", label: 'Avenir Next' },
      { value: "Futura, 'Century Gothic', sans-serif", label: 'Futura' },
      { value: "'Gill Sans', 'Gill Sans MT', Calibri, sans-serif", label: 'Gill Sans' },
      { value: 'Optima, Candara, sans-serif', label: 'Optima' },
      { value: "'Trebuchet MS', sans-serif", label: 'Trebuchet MS' },
      { value: 'Verdana, Geneva, sans-serif', label: 'Verdana' },
    ],
  },
  {
    label: 'Serif',
    fonts: [
      // Lora first: it is the book's title face and one of the two families
      // PDF export embeds as vector subsets (with Inter) — picking it gives
      // true vector text in the PDF, and documents generated with
      // 'Lora, Georgia, serif' match this entry exactly (no more cryptic
      // "(current)" fallback option in the picker).
      { value: 'Lora, Georgia, serif', label: 'Lora' },
      { value: 'Georgia, serif', label: 'Georgia' },
      { value: "'Times New Roman', Times, serif", label: 'Times New Roman' },
      { value: "Palatino, 'Palatino Linotype', 'Book Antiqua', serif", label: 'Palatino' },
      { value: "Baskerville, 'Baskerville Old Face', serif", label: 'Baskerville' },
      { value: "'Hoefler Text', Garamond, serif", label: 'Hoefler Text' },
      { value: "Didot, 'Bodoni MT', serif", label: 'Didot' },
    ],
  },
  {
    label: 'Mono & Display',
    fonts: [
      { value: "'Courier New', Courier, monospace", label: 'Courier New' },
      { value: 'Menlo, Monaco, monospace', label: 'Menlo' },
      { value: 'Impact, Haettenschweiler, sans-serif', label: 'Impact' },
      { value: "'Comic Sans MS', 'Comic Sans', cursive", label: 'Comic Sans MS' },
    ],
  },
];
