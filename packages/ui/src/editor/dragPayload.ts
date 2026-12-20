/**
 * Drag payload channel for sidebar → canvas photo drags.
 *
 * HTML5 dataTransfer custom MIME types are unreliable in WKWebView
 * (getData() can come back empty at drop time), so the dragged photo id is
 * also carried in this module-level slot as a fallback. Set on dragstart,
 * cleared on dragend/drop.
 */
export const dragPayload: { photoId: string | null } = { photoId: null };
