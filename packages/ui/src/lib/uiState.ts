/**
 * Persistence for editor UI state across reloads (localStorage, WKWebView-safe).
 *
 * Why: the top-bar Reload and the external-change reload banner re-open the
 * project from disk, which remounts the editor — without persistence the
 * sidebar width/tab, the current app view, and the spread/page the user was
 * on all reset to defaults. State is keyed by project path, so reloading into
 * the SAME project restores the position while opening a different project
 * starts fresh. Also restores position on app launch (last-project reopen).
 */

export type SidebarTab = 'photos' | 'pages';

export interface SidebarPrefs {
  width: number;
  tab: SidebarTab;
}

export interface UiViewState {
  projectPath: string;
  view: string;
}

export interface UiPosition {
  projectPath: string;
  spreadIndex: number;
  pageIndex: number;
}

const SIDEBAR_KEY = 'photobook:ui:sidebar';
const VIEW_KEY = 'photobook:ui:view';
const POSITION_KEY = 'photobook:ui:position';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null; // WKWebView can throw on localStorage access
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore — persistence is best-effort */
  }
}

export function loadSidebarPrefs(): SidebarPrefs | null {
  const prefs = readJson<SidebarPrefs>(SIDEBAR_KEY);
  if (!prefs || typeof prefs.width !== 'number') return null;
  return {
    // Clamp to the same bounds as the drag handle in EditorView
    width: Math.max(180, Math.min(520, prefs.width)),
    tab: prefs.tab === 'pages' ? 'pages' : 'photos',
  };
}

export function saveSidebarPrefs(prefs: SidebarPrefs): void {
  writeJson(SIDEBAR_KEY, prefs);
}

export function loadUiView(): UiViewState | null {
  const state = readJson<UiViewState>(VIEW_KEY);
  return state && typeof state.projectPath === 'string' && typeof state.view === 'string'
    ? state
    : null;
}

export function saveUiView(state: UiViewState): void {
  writeJson(VIEW_KEY, state);
}

export function loadUiPosition(): UiPosition | null {
  const pos = readJson<UiPosition>(POSITION_KEY);
  return pos &&
    typeof pos.projectPath === 'string' &&
    typeof pos.spreadIndex === 'number' &&
    typeof pos.pageIndex === 'number'
    ? pos
    : null;
}

export function saveUiPosition(pos: UiPosition): void {
  writeJson(POSITION_KEY, pos);
}
