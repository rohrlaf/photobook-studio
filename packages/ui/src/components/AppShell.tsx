import {
  BookOpen,
  Save,
  FolderOpen,
  Printer,
  RefreshCw,
  AlertCircle,
  X,
  Loader2,
  Check,
  FileDown,
} from 'lucide-react';
import { Button } from 'react-aria-components';
import { TooltipButton } from './TooltipButton';
import { topRowGapChrome, topRowPaddingChrome } from './overlayChrome';

// ============================================================================
// Types
// ============================================================================

export type View = 'projects' | 'editor' | 'print' | 'sync';

interface NavItem {
  id: View;
  label: string;
  icon: React.ReactNode;
  badge?: boolean;
}

// ============================================================================
// App Header
// ============================================================================

interface AppHeaderProps {
  view: View;
  onViewChange: (view: View) => void;
  hasProject: boolean;
  projectTitle?: string;
  onSave?: () => void;
  onReload?: () => void;
  onExport?: () => void;
  saveState?: 'idle' | 'saving' | 'saved';
  syncHasChanges?: boolean;
  /** Unsaved editor changes — highlights the Save button (orange = attention) */
  dirty?: boolean;
}

export function AppHeader({
  view,
  onViewChange,
  hasProject,
  projectTitle,
  onSave,
  onReload,
  onExport,
  saveState = 'idle',
  syncHasChanges,
  dirty = false,
}: AppHeaderProps) {
  const navItems: NavItem[] = [
    { id: 'projects', label: 'Projects', icon: <FolderOpen size={18} /> },
    ...(hasProject
      ? [
          { id: 'editor' as View, label: 'Editor', icon: <BookOpen size={18} /> },
          { id: 'print' as View, label: 'Print & Cost', icon: <Printer size={18} /> },
          {
            id: 'sync' as View,
            label: 'Sync',
            icon: <RefreshCw size={18} />,
            badge: syncHasChanges,
          },
        ]
      : []),
  ];

  return (
    <header
      className={`flex items-center h-14 ${topRowPaddingChrome} bg-bg-secondary border-b border-border gap-5 flex-shrink-0`}
    >
      {/* Logo — book icon with two-line wordmark, text block aligned to the
          icon height: Photobook bold, Studio regular tight underneath */}
      <div className="flex items-center gap-2.5">
        <BookOpen size={30} className="text-accent" strokeWidth={1.75} />
        <div className="flex flex-col justify-center">
          <div className="text-lg font-bold leading-none text-text-primary">Photobook</div>
          <div className="text-[11px] font-normal leading-none text-text-muted mt-[3px]">
            Studio
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <nav className="flex items-center gap-1 flex-1" role="tablist" aria-label="Main navigation">
        {navItems.map((item) => (
          // NOT migrated to TooltipButton: RAC Button filters `role` and
          // `aria-selected` out of the DOM props (verified against 1.23.0),
          // which would silently drop this tab's semantics. Needs RAC Tabs
          // or a TooltipButton extension before it can be migrated.
          <button
            key={item.id}
            role="tab"
            aria-selected={view === item.id}
            onClick={() => onViewChange(item.id)}
            className={`
              flex items-center gap-2 px-4 h-9 rounded-md text-sm font-medium
              transition-colors cursor-pointer border-none
              ${
                view === item.id
                  ? 'bg-accent text-white'
                  : 'bg-transparent text-text-secondary hover:bg-bg-tertiary hover:text-text-primary'
              }
            `}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge && (
              <span
                className="w-2 h-2 rounded-full bg-warning flex-shrink-0"
                aria-label="Has changes"
              />
            )}
          </button>
        ))}
      </nav>

      {/* Project info + Reload / Save / Export (workflow order). One shared
          button-gap token across the whole cluster — title included — the
          same token the editor toolbar row below uses, so the two top rows
          never drift apart. */}
      {hasProject && projectTitle && (
        <div className={`flex items-center ${topRowGapChrome}`}>
          <span className="text-sm text-text-secondary max-w-[200px] truncate">{projectTitle}</span>
          <div className={`flex items-center ${topRowGapChrome}`}>
            {onReload && (
              <Button
                onPress={onReload}
                className="flex items-center gap-2 px-3 h-9 bg-bg-elevated border border-border-light rounded-md text-sm text-text-primary cursor-pointer hover:bg-border-light transition-colors"
              >
                <RefreshCw size={16} />
                <span>Reload</span>
              </Button>
            )}
            {onSave && (
              <Button
                onPress={onSave}
                isDisabled={saveState === 'saving'}
                className={`flex items-center gap-2 px-3 h-9 rounded-md text-sm cursor-pointer transition-colors ${
                  saveState === 'saved'
                    ? 'bg-accent/20 border border-accent text-accent'
                    : dirty
                      ? 'bg-orange-500/10 border border-orange-400 text-orange-400 hover:bg-orange-500/20'
                      : 'bg-bg-elevated border border-border-light text-text-primary hover:bg-border-light'
                }`}
              >
                {saveState === 'saving' ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : saveState === 'saved' ? (
                  <Check size={16} />
                ) : (
                  <Save size={16} />
                )}
                <span>
                  {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : 'Save'}
                </span>
                {dirty && saveState === 'idle' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-orange-400 flex-shrink-0" />
                )}
              </Button>
            )}
            {onExport && (
              <Button
                onPress={onExport}
                className="flex items-center gap-2 px-3 h-9 bg-bg-elevated border border-border-light rounded-md text-sm text-text-primary cursor-pointer hover:bg-border-light transition-colors"
              >
                <FileDown size={16} />
                <span>Export</span>
              </Button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

// ============================================================================
// Browser Mode Banner
// ============================================================================

export function BrowserModeBanner() {
  return (
    <div className="flex items-center gap-2 px-5 py-2 bg-warning-bg border-b border-accent text-warning text-sm flex-shrink-0">
      <AlertCircle size={16} />
      <span>
        Browser mode — limited functionality. For full features (file dialogs, native export, Git
        sync), run the Tauri desktop app.
      </span>
    </div>
  );
}

// ============================================================================
// Error Banner
// ============================================================================

interface ErrorBannerProps {
  message: string;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  return (
    <div className="flex items-center justify-between px-5 py-2.5 bg-error-bg border-b border-accent text-error-text text-sm flex-shrink-0">
      <div className="flex items-center gap-2">
        <AlertCircle size={16} />
        <span>{message}</span>
      </div>
      <TooltipButton
        onPress={onDismiss}
        className="bg-transparent border-none text-error-text cursor-pointer p-1 hover:bg-white/10 rounded"
        aria-label="Dismiss error"
      >
        <X size={18} />
      </TooltipButton>
    </div>
  );
}

// ============================================================================
// Loading Overlay
// ============================================================================

export function LoadingOverlay({ message = 'Loading...' }: { message?: string }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center gap-3 text-white text-base z-50">
      <Loader2 size={24} className="animate-spin text-accent" />
      <span>{message}</span>
    </div>
  );
}
