/**
 * Keyboard key chip for hint/tooltip text — a small bordered rounded box so
 * keys stand out from prose so they are recognizable as keyboard input. Use with the platform-correct labels from
 * ../lib/platform (ALT_KEY_LABEL / MOD_KEY_LABEL).
 */
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center rounded border border-border-light bg-bg-tertiary px-1 py-px text-[10px] font-medium leading-tight text-text-secondary">
      {children}
    </kbd>
  );
}
