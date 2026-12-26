/**
 * Keyboard focus context reported to the status bar by keyboard-navigable
 * composites (photo grid, canvas frames). `card` = the composite item itself
 * is focused; `inside` = focus is stepped inside the item's actions.
 */
export interface KeyHint {
  mode: 'card' | 'inside';
  label: string;
}
