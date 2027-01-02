import {
  Button,
  Focusable,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
  Tooltip,
  TooltipTrigger,
} from 'react-aria-components';
import { ChevronDown } from 'lucide-react';
import { tooltipChrome } from './TooltipButton';

/**
 * RAC Select with an accessible RAC Tooltip on its trigger button.
 *
 * Replaces native <select title="…"> elements, whose native tooltip has
 * different timing/look from the rest of the app. Built on RAC Select
 * (Button trigger + Popover + ListBox): keyboard navigation, Escape-to-close
 * and focus management come from RAC, and the trigger's tooltip is the same
 * RAC Tooltip every TooltipButton uses (role="tooltip", aria-describedby,
 * opens on hover and keyboard focus).
 *
 * The popover is intentionally left MODAL (RAC default): like a native
 * select dropdown, it blocks other interaction while open and closes on
 * outside click via its underlay. The trigger button carries the caller's
 * className so each site keeps its exact look; a chevron is appended for
 * affordance (native selects show one too).
 */
export interface SelectOption {
  id: string;
  label: string;
}

export function TooltipSelect({
  title,
  value,
  onChange,
  options,
  ariaLabel,
  className,
  icon,
}: {
  /** Tooltip text for the trigger; omit for no tooltip. */
  title?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Accessible name for the select and its listbox. */
  ariaLabel: string;
  /** Trigger button classes — caller owns the look. */
  className?: string;
  /** Optional leading icon inside the trigger button. */
  icon?: React.ReactNode;
}) {
  const button = (
    <Button
      className={
        className ??
        'flex items-center gap-1.5 cursor-pointer rounded-md border border-border-light bg-bg-elevated px-2.5 py-[7px] text-[13px] text-white'
      }
    >
      {icon}
      <SelectValue className="flex-1 text-left" />
      <ChevronDown size={13} className="text-text-muted flex-shrink-0" />
    </Button>
  );
  return (
    <Select
      aria-label={ariaLabel}
      selectedKey={value}
      onSelectionChange={(key) => onChange(String(key ?? ''))}
      className="relative"
    >
      {title ? (
        <TooltipTrigger>
          {button}
          <Tooltip
            placement="top"
            offset={6}
            className="max-w-[280px] rounded-md border border-border-light bg-bg-elevated px-2 py-1 text-xs leading-snug text-text-primary shadow-lg"
          >
            {title}
          </Tooltip>
        </TooltipTrigger>
      ) : (
        button
      )}
      <Popover className="z-[600] w-[var(--trigger-width)] min-w-[160px] rounded-md border border-border-light bg-bg-elevated py-1 shadow-xl outline-none">
        <ListBox aria-label={ariaLabel} className="max-h-[300px] overflow-auto outline-none">
          {options.map((o) => (
            <ListBoxItem
              key={o.id}
              id={o.id}
              textValue={o.label}
              className="cursor-pointer px-3 py-1.5 text-[13px] text-text-primary outline-none data-[focused]:bg-accent data-[focused]:text-white data-[selected]:font-semibold"
            >
              {o.label}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}

/**
 * Text-toolbar select field: a native <select> carrying the same RAC
 * tooltip TooltipButton gives the toolbar buttons, plus a leading lucide
 * icon rendered as a SEPARATE flex item next to the select — never inside
 * its chrome. An icon overlaid inside a native select's chrome overlaps
 * the select text in WKWebView (the native control does not honor the
 * padding reserved for the icon), clipping the first characters of the
 * displayed value.
 *
 * The icon and the select are sibling consumers of ONE TooltipTrigger
 * (RAC's Focusable adapter passes the trigger props to native elements),
 * so hovering either one opens the same tooltip and keyboard focus on the
 * select opens it too. The icon span keeps tabIndex -1 — hover-only, never
 * a tab stop; the select keeps its own tabIndex, which wins over
 * Focusable's default (mergeProps: child props win). role="img" keeps the
 * icon out of the accessibility tree's widget roles while satisfying
 * Focusable's interactive-role dev check.
 */
export function BubbleField({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactElement<React.DOMAttributes<Element>, string>;
}) {
  return (
    <TooltipTrigger>
      <span className="flex items-center gap-1">
        <Focusable>
          <span role="img" tabIndex={-1} className="flex items-center text-text-muted">
            {icon}
          </span>
        </Focusable>
        <Focusable>{children}</Focusable>
      </span>
      <Tooltip placement="top" offset={6} className={tooltipChrome}>
        {title}
      </Tooltip>
    </TooltipTrigger>
  );
}
