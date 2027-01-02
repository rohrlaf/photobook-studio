import type { RefAttributes } from 'react';
import { Button, Tooltip, TooltipTrigger, type ButtonProps } from 'react-aria-components';

/** Shared RAC Tooltip chrome — defined once so every tooltip in the app
 *  (buttons, selects, fields) looks identical. */
export const tooltipChrome =
  'max-w-[280px] rounded-md border border-border-light bg-bg-elevated px-2 py-1 text-xs leading-snug text-text-primary shadow-lg';

/**
 * RAC Button with an accessible RAC Tooltip label.
 *
 * Replaces the old ChromeButton, which re-applied the native `title`
 * attribute imperatively because RAC filters `title` out of the DOM props it
 * forwards. RAC Tooltip is the accessible pattern: it wires role="tooltip"
 * and aria-describedby on the trigger, and opens on keyboard focus as well
 * as hover — native title tooltips never do. The tooltip portals to
 * document.body, so it escapes panel/canvas clips; RAC positions it with its
 * own high inline z-index, above frame menus and modals. TooltipTrigger
 * renders no wrapper element, so flex/grid layouts are unaffected.
 *
 * The `title` prop name is kept so existing call sites read unchanged; it
 * now feeds the RAC Tooltip instead of the native attribute. Note: buttons
 * rendered disabled (isDisabled sets the native disabled attribute) don't
 * fire hover events, so their tooltips don't show. Refs pass through
 * (React 19 ref-as-prop) so triggers that need their DOM node (e.g. popover
 * positioning) can use TooltipButton too.
 */
export function TooltipButton({
  title,
  ...props
}: ButtonProps & { title?: string } & RefAttributes<HTMLButtonElement>) {
  const button = <Button {...props} />;
  if (!title) return button;
  return (
    <TooltipTrigger>
      {button}
      <Tooltip placement="top" offset={6} className={tooltipChrome}>
        {title}
      </Tooltip>
    </TooltipTrigger>
  );
}
