/**
 * Shared chrome for OVERLAY action bars and info pills — frame hover
 * toolbars, the canvas info badge, and the pages-panel action bar all use
 * these exact classes. Defined ONCE here and reused everywhere: inconsistent
 * backgrounds/hover states between similar buttons were explicitly called
 * out as a defect (see the ui-ux skill). Pattern source: the pages sidebar
 * action bar (shared chrome definition).
 *
 * Usage: container gets overlayBarChrome, icon buttons get
 * overlayButtonChrome (+ overlayButtonActiveChrome when active,
 * overlayButtonDangerChrome for destructive actions), interactive info pills
 * get overlayInfoPillChrome. Icons: lucide-react, size 14.
 */

/** Pill container for a row of overlay action buttons. */
export const overlayBarChrome =
  'flex gap-0.5 bg-bg-elevated/95 rounded-md p-0.5 shadow-lg border border-border';

/** Base chrome for one icon button inside an overlay bar. */
export const overlayButtonChrome =
  'p-1 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary disabled:opacity-30 data-[disabled]:opacity-30 cursor-pointer transition-colors flex items-center justify-center rounded';

/** Destructive action variant (delete): same chrome, error-colored hover. */
export const overlayButtonDangerChrome = `${overlayButtonChrome} hover:text-error`;

/** Active/toggled-on state (menu open, aspect locked, edit mode active).
 *  The trailing `!` on hover:bg-accent is load-bearing: Tailwind emits
 *  .hover\:bg-bg-tertiary AFTER .hover\:bg-accent in the generated CSS
 *  (alphabetical candidate order), so without !important the base chrome's
 *  hover backdrop would replace the accent background while hovered. */
export const overlayButtonActiveChrome = 'bg-accent text-white hover:text-white hover:bg-accent!';

/**
 * Interactive overlay info pill (dpi/ratio badge on frames). Same bar chrome
 * and the same hover family as the action buttons — interactive overlay
 * elements share one pattern, so the badge brightens on hover like a button.
 */
export const overlayInfoPillChrome =
  'flex items-center gap-1.5 bg-bg-elevated/95 rounded-md px-1.5 py-1 shadow-lg border border-border text-[11px] font-medium text-text-secondary hover:text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors';

/**
 * Shared horizontal padding for the app's TOP chrome rows (app header and
 * editor toolbar). ONE token so the two rows' left and right edges always
 * align — they previously drifted (header px-5 vs toolbar px-3, an 8px
 * right-edge misalignment called out as a defect). px-4 (16px) sits on the
 * 4px spacing grid and splits the old difference evenly.
 */
export const topRowPaddingChrome = 'px-4';

/**
 * Shared button-gap token for the app's TOP chrome rows (app header cluster
 * and every button group in the editor toolbar row). ONE token so both rows
 * always use the same button gap — they previously drifted (header gap-2 =
 * 8px vs toolbar gap-1 = 4px, called out as a defect). Current value: gap-1
 * (4px), the toolbar row's established button gap. To retune both rows at
 * once, change this one line (e.g. 'gap-1.5' = 6px, 'gap-2' = 8px).
 * Structural separations keep their own spacing: the header's gap-5 between
 * logo/nav/project sections and the toolbar's divider margins.
 */
export const topRowGapChrome = 'gap-1';
