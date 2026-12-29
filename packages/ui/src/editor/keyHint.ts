/**
 * Keyboard focus context reported to the status bar by keyboard-navigable
 * composites (photo grid, canvas frames). `card` = the composite item itself
 * is focused; `inside` = focus is stepped inside the item's actions.
 */
export interface KeyHint {
  mode: 'card' | 'inside';
  label: string;
  /** Which composite reported the hint — wording differs (photo grid
   *  browses with arrows, frames are cycled with Tab and repositioned with
   *  arrows). */
  source: 'photos' | 'frames';
}
