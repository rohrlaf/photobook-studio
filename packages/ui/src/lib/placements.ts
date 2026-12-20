/**
 * Placement labels for the UI. Cover panels (pageNumber <= 0) are named,
 * never numbered — "page 0" should not exist as a concept for the user.
 * Content pages and cover are separate concerns: a photo can legitimately be
 * placed on the cover while still belonging to its timeline collection.
 */

/** Compact badge for photo cards: just the number for content pages, "C" for cover panels. */
export function placementBadge(pageNumber: number): string {
  return pageNumber > 0 ? String(pageNumber) : 'C';
}

/** Full label for tooltips: "Page 12", "Back cover", "Spine", "Front cover". */
export function placementLabel(pageNumber: number): string {
  if (pageNumber > 0) return `Page ${pageNumber}`;
  if (pageNumber === 0) return 'Back cover';
  if (pageNumber === -1) return 'Spine';
  if (pageNumber === -2) return 'Front cover';
  return 'Cover';
}

export function placementsBadge(placements: { pageNumber: number }[]): string {
  return placements.map((p) => placementBadge(p.pageNumber)).join(', ');
}

export function placementsLabel(placements: { pageNumber: number }[]): string {
  return placements.map((p) => placementLabel(p.pageNumber)).join(', ');
}
