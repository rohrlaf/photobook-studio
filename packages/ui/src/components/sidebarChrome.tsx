import type { ReactNode } from 'react';
import { Images, LayoutList, type LucideIcon } from 'lucide-react';
import { TooltipButton } from './TooltipButton';
import type { SidebarTab } from '../lib/uiState';

/**
 * Shared chrome for the editor sidebar — the Photos/Pages tab toggle and the
 * panel header rows. Defined ONCE here and reused by both panels: the two
 * headers previously drifted apart (padding-driven heights let trailing icon
 * buttons stretch the Photos header to 42px while the Pages header stayed at
 * 37px), which was called out as a defect. Fixed heights below make drift
 * impossible: every chrome row is h-9 (36px) + 1px border-b = 37px.
 */

/** Height of the tab bar: h-9 buttons (36px, border-box — includes the 2px
 *  active underline) + the container's 1px border-b. Panel content is
 *  absolutely positioned below the bar and offsets by exactly this. */
export const SIDEBAR_TAB_BAR_HEIGHT_PX = 37;

// ============================================================================
// Tab toggle — ONE definition renders both tabs so they cannot drift
// ============================================================================

const SIDEBAR_TABS: { id: SidebarTab; label: string; icon: LucideIcon }[] = [
  { id: 'photos', label: 'Photos', icon: Images },
  { id: 'pages', label: 'Pages', icon: LayoutList },
];

const sidebarTabChrome =
  'flex-1 flex h-9 items-center justify-center gap-1.5 px-3 text-xs font-medium cursor-pointer border-b-2 transition-colors';

interface SidebarTabToggleProps {
  value: SidebarTab;
  onChange: (tab: SidebarTab) => void;
}

export function SidebarTabToggle({ value, onChange }: SidebarTabToggleProps) {
  return (
    <div className="absolute top-0 left-0 right-0 z-10 flex border-b border-border bg-bg-secondary">
      {SIDEBAR_TABS.map(({ id, label, icon: Icon }) => (
        <TooltipButton
          key={id}
          onPress={() => onChange(id)}
          className={`${sidebarTabChrome} ${
            value === id
              ? 'border-accent text-text-primary bg-bg-tertiary'
              : 'border-transparent text-text-muted hover:text-text-secondary'
          }`}
        >
          <Icon size={14} />
          {label}
        </TooltipButton>
      ))}
    </div>
  );
}

// ============================================================================
// Panel header — fixed height so trailing icon buttons cannot stretch the row
// ============================================================================

interface SidebarPanelHeaderProps {
  label: string;
  /** Right-side content: counts, status text, icon buttons. */
  children?: ReactNode;
}

export function SidebarPanelHeader({ label, children }: SidebarPanelHeaderProps) {
  return (
    <div className="flex h-9 flex-shrink-0 items-center justify-between border-b border-border px-3">
      <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
        {label}
      </span>
      {children !== undefined && children !== null && (
        <span className="flex items-center gap-1.5 text-xs text-text-muted">{children}</span>
      )}
    </div>
  );
}
