import { useEffect, useRef } from 'react';
import { Button, type ButtonProps } from 'react-aria-components';

/**
 * RAC Button that preserves the native `title` tooltip.
 *
 * react-aria-components filters the `title` attribute out of the DOM props
 * it forwards (verified against 1.23.0: only id, aria-*, data-* and global attrs
 * and events survive), so panel chrome buttons would silently lose their
 * hover tooltips in a plain migration. This wrapper re-applies the title
 * imperatively — React never manages the attribute (RAC filters it before
 * the DOM), so the imperative value persists across re-renders. Everything
 * else behaves exactly like RAC Button (onPress, isDisabled, className).
 */
export function ChromeButton({ title, ...props }: ButtonProps & { title?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    if (title) ref.current.title = title;
    else ref.current.removeAttribute('title');
  }, [title]);
  return <Button ref={ref} {...props} />;
}
