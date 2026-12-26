import { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  isTauri,
  project,
  photos,
  sync,
  dialog,
  onProjectChanged,
  isRecentOwnSave,
  setWindowTitle,
  bustImageCache,
  type ProjectInfo,
  type SyncStatus,
} from './lib/tauri';
import { loadUiView, saveUiView, loadUiPosition } from './lib/uiState';
import {
  listPrintServices,
  getPrintService,
  estimateCost,
  getPageSettingsForProduct,
  validatePrintConfig,
} from '@photobook/print';
import type { PrintConfiguration } from '@photobook/types';
import { EditorView as InteractiveEditorView } from './editor';
import {
  AppHeader,
  BrowserModeBanner,
  ErrorBanner,
  LoadingOverlay,
  type View,
} from './components/AppShell';
import { ProjectsView } from './components/ProjectsView';
import { Modal, DialogButton, ConfirmDialog, PromptDialog } from './components/Modal';
import { TooltipButton } from './components/TooltipButton';

// ============================================================================
// Types
// ============================================================================

interface Collection {
  id: string;
  name: string;
  path: string;
  photos: Photo[];
}

interface Photo {
  id: string;
  path: string;
  filename: string;
  width: number;
  height: number;
  aspectRatio: number;
  placements: { pageNumber: number }[];
}

interface PhotobookDoc {
  meta: { title: string; author?: string; created: string; modified: string };
  page: { width: number; height: number; bleed: number; facingPages: boolean; binding: string };
  collections: Collection[];
  spreads: { id: string; pages: Page[] }[];
  printConfig?: PrintConfiguration;
}

interface Page {
  id: string;
  number: number;
  frames: Frame[];
}

interface Frame {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  content: {
    type: string;
    photoId?: string;
    text?: string;
    fit?: string;
    src?: string;
    fontSize?: number;
    fontFamily?: string;
  };
  constraints?: { aspectRatio?: number; aspectRatioPreset?: string };
}

// ============================================================================
// App Component
// ============================================================================

// Page size presets for new projects (points; 1cm = 28.3465pt)
const PAGE_SIZE_PRESETS: Record<string, { label: string; width: number; height: number }> = {
  'saal-21x28': { label: 'Saal Fotobuch 21 × 28 (21.3 × 27.6 cm)', width: 603.78, height: 782.36 },
  'a4-portrait': { label: 'A4 portrait (21 × 29.7 cm)', width: 595.28, height: 841.89 },
  'a4-landscape': { label: 'A4 landscape (29.7 × 21 cm)', width: 841.89, height: 595.28 },
  'square-21': { label: 'Square (21 × 21 cm)', width: 595.28, height: 595.28 },
};

function App() {
  const [view, setView] = useState<View>('projects');
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [currentProject, setCurrentProject] = useState<string | null>(null);
  // External change banner (file changed on disk by MCP/CLI/git/other apps)
  const [externalChange, setExternalChange] = useState<string | null>(null);
  const currentProjectRef = useRef<string | null>(null);
  currentProjectRef.current = currentProject;
  const [doc, setDoc] = useState<PhotobookDoc | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectsDir, setProjectsDir] = useState<string>(() => {
    // Restore last used directory from localStorage
    try {
      return localStorage.getItem('photobook:projectsDir') || '';
    } catch {
      return '';
    }
  });

  // Persist projects directory to localStorage
  useEffect(() => {
    if (projectsDir) {
      try {
        localStorage.setItem('photobook:projectsDir', projectsDir);
      } catch {
        /* ignore */
      }
    }
  }, [projectsDir]);

  // Editor state (used by PhotosView for jump-to-page)
  const [, setCurrentPageIndex] = useState(0);
  // Restored spread/page passed to the editor on (re)open — set in openProject
  const [editorInitialPosition, setEditorInitialPosition] = useState<
    { spreadIndex: number; pageIndex: number } | undefined
  >(undefined);
  // Incremented on every project load; used as the editor's React key so the
  // editor REMOUNTS on Reload. Without this the editor keeps its internal
  // (stale) doc state — useEditorState has no prop-sync effect — which is why
  // a full app restart was previously needed to see updated file content.
  const [editorLoadNonce, setEditorLoadNonce] = useState(0);
  const [_zoom, _setZoom] = useState(1);
  const [_zoomMode, _setZoomMode] = useState<'manual' | 'fit-width' | 'fit-page'>('fit-page');

  const tauri = isTauri();

  // Flatten pages for navigation (includes cover panels so cover placements
  // can be jumped to)
  const allPages = doc?.spreads.flatMap((s) => s.pages) ?? [];
  // Content pages only — cover panels (number <= 0) don't add to the page
  // count or the price calculation
  const contentPageCount =
    doc?.spreads.reduce((n, s) => n + s.pages.filter((p) => p.number > 0).length, 0) ?? 0;

  // Load projects on mount
  useEffect(() => {
    if (tauri) {
      loadProjects();
    }
  }, [tauri]);

  // Native window title: the open project's name, empty when no project
  // is open (the app name lives in the macOS menu bar, not the title bar)
  useEffect(() => {
    const title = currentProject && doc ? (doc.meta?.title ?? '') : '';
    setWindowTitle(title);
  }, [currentProject, doc]);

  // Persist the current view per project so Reload / app restart returns to
  // the same view (restored in openProject when the project path matches)
  useEffect(() => {
    if (currentProject && view !== 'projects') {
      saveUiView({ projectPath: currentProject, view });
    }
  }, [view, currentProject]);

  // Restore the last opened project on launch (also starts the file watcher
  // immediately, so external changes are detected without a manual re-open)
  useEffect(() => {
    if (!tauri) return;
    try {
      const last = localStorage.getItem('photobook:lastProject');
      if (last) openProject(last);
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tauri]);

  // Listen for external photobook.json changes (MCP/CLI/git/other apps).
  // Own saves are ignored via isRecentOwnSave().
  useEffect(() => {
    const pending = onProjectChanged((filePath) => {
      const dir = filePath.replace(/[/\\]photobook\.json$/, '');
      if (dir === currentProjectRef.current && !isRecentOwnSave()) {
        setExternalChange(dir);
      }
    });
    return () => {
      pending?.then((unlisten) => unlisten());
    };
  }, []);

  const loadProjects = useCallback(async () => {
    if (!projectsDir) return;
    setLoading(true);
    try {
      const list = await project.list(projectsDir);
      setProjects(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [projectsDir]);

  const selectProjectsDirectory = async () => {
    if (!tauri) return;
    const result = await dialog.openFolder('Select Projects Directory');
    if (result.path && !result.cancelled) {
      setProjectsDir(result.path);
    }
  };

  useEffect(() => {
    if (projectsDir) {
      loadProjects();
    }
  }, [projectsDir, loadProjects]);

  const openProject = async (path: string) => {
    setLoading(true);
    setError(null);
    // Bust the webview image cache so photos whose files changed on disk
    // (e.g. a regenerated map PNG at the same path) are re-fetched instead of
    // serving the stale cached bitmap. Covers top-bar Reload, the
    // external-change reload banner, and opening a project.
    bustImageCache();
    try {
      const loadedDoc = (await project.load(path)) as unknown as PhotobookDoc;
      setDoc(loadedDoc);
      setCurrentProject(path);
      setCurrentPageIndex(0);
      // Restore persisted UI state when (re)opening the SAME project — covers
      // top-bar Reload, the external-change banner, and app-launch reopen of
      // the last project. Opening a different project starts fresh.
      const storedView = loadUiView();
      const storedPos = loadUiPosition();
      const sameProject = storedView?.projectPath === path || storedPos?.projectPath === path;
      const restorableViews: View[] = ['editor', 'photos', 'print', 'sync'];
      if (sameProject && storedView && restorableViews.includes(storedView.view as View)) {
        setView(storedView.view as View);
      } else {
        setView('editor');
      }
      setEditorInitialPosition(
        sameProject && storedPos
          ? { spreadIndex: storedPos.spreadIndex, pageIndex: storedPos.pageIndex }
          : undefined,
      );
      // Remount the editor so it picks up the freshly loaded doc and the
      // restored position (see editorLoadNonce above)
      setEditorLoadNonce((n) => n + 1);
      setExternalChange(null);

      // Watch for external changes (MCP/CLI/git) → reload banner
      project.watch(path).catch(() => {
        /* watcher unavailable */
      });

      // Persist last opened project
      try {
        localStorage.setItem('photobook:lastProject', path);
      } catch {
        /* ignore */
      }

      try {
        const status = await sync.status(path);
        setSyncStatus(status);
      } catch {
        setSyncStatus(null);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  // ── New project dialog (window.prompt doesn't work in WKWebView) ──
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectSize, setNewProjectSize] = useState('saal-21x28');

  // ── Info toast (replaces window.alert, which WKWebView ignores) ──
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const infoToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showInfoToast = (msg: string) => {
    setInfoToast(msg);
    if (infoToastTimer.current) clearTimeout(infoToastTimer.current);
    infoToastTimer.current = setTimeout(() => setInfoToast(null), 4000);
  };

  // ── Reload confirmation dialog (window.confirm doesn't work in WKWebView) ──
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);

  // ── Sync remote URL dialog ──
  const [syncUrlOpen, setSyncUrlOpen] = useState(false);

  const createNewProject = () => {
    if (!tauri || !projectsDir) return;
    setNewProjectName('');
    setNewProjectSize('saal-21x28');
    setNewProjectOpen(true);
  };

  const confirmCreateProject = async () => {
    const name = newProjectName.trim();
    if (!name || !projectsDir) return;
    const preset = PAGE_SIZE_PRESETS[newProjectSize] ?? PAGE_SIZE_PRESETS['saal-21x28'];
    setNewProjectOpen(false);
    setLoading(true);
    try {
      const info = await project.create({
        name,
        directory: projectsDir,
        page_width: preset.width,
        page_height: preset.height,
        bleed: 8.5,
        facing_pages: true,
        binding: 'layflat',
      });
      await loadProjects();
      await openProject(info.path);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const importPhotos = async () => {
    if (!tauri || !currentProject) return;

    const result = await dialog.openFolder('Select Photos Folder');
    if (!result.path || result.cancelled) return;

    setLoading(true);
    try {
      const importResults = await photos.import({
        source_dir: result.path,
        project_root: currentProject,
        recursive: true,
        generate_thumbnails: true,
      });

      const loadedDoc = (await project.load(currentProject)) as unknown as PhotobookDoc;
      setDoc(loadedDoc);

      const totalImported = importResults.reduce((n, r) => n + r.imported, 0);
      setError(null);
      showInfoToast(`Imported ${totalImported} photos from ${importResults.length} collections`);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleSyncPush = async () => {
    if (!currentProject) return;
    setLoading(true);
    try {
      const result = await sync.push(currentProject);
      showInfoToast(result.message);
      const status = await sync.status(currentProject);
      setSyncStatus(status);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleSyncPull = async () => {
    if (!currentProject) return;
    setLoading(true);
    try {
      const result = await sync.pull(currentProject);
      showInfoToast(result.message);
      const loadedDoc = (await project.load(currentProject)) as unknown as PhotobookDoc;
      setDoc(loadedDoc);
      const status = await sync.status(currentProject);
      setSyncStatus(status);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleSyncInit = () => {
    if (!currentProject) return;
    setSyncUrlOpen(true);
  };

  const confirmSyncInit = async (remoteUrl: string) => {
    setSyncUrlOpen(false);
    if (!currentProject) return;
    setLoading(true);
    try {
      const result = await sync.init(currentProject, remoteUrl || undefined);
      showInfoToast(result.message);
      const status = await sync.status(currentProject);
      setSyncStatus(status);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const saveDocument = async () => {
    if (!currentProject || !doc) return;
    setLoading(true);
    try {
      await project.save(currentProject, doc as unknown as Record<string, unknown>);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  // Top-bar Save: in the editor, delegate to the editor's own save handler
  // (registered via onRegisterSave) so unsaved internal edits are included;
  // in other views, save the app-level document directly. saveState drives
  // the button's Saving…/Saved ✓ feedback so a click always confirms.
  const editorSaveRef = useRef<(() => void | Promise<void>) | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const handleHeaderSave = async () => {
    if (saveState !== 'idle') return;
    setSaveState('saving');
    try {
      if (view === 'editor' && editorSaveRef.current) {
        await editorSaveRef.current();
      } else {
        await saveDocument();
      }
      setSaveState('saved');
      setTimeout(() => setSaveState('idle'), 2000);
    } catch {
      setSaveState('idle');
    }
  };

  // Top-bar Reload: re-read the project from disk (used to live in the
  // editor toolbar; belongs with the project-level actions in the header).
  const handleReload = () => {
    if (!currentProject) return;
    setReloadConfirmOpen(true);
  };

  const confirmReload = () => {
    setReloadConfirmOpen(false);
    setExternalChange(null);
    if (currentProject) openProject(currentProject);
  };

  const updatePrintConfig = (config: PrintConfiguration) => {
    if (!doc) return;
    setDoc({ ...doc, printConfig: config });
  };

  // ==========================================================================
  // Render
  // ==========================================================================

  return (
    <div className="flex flex-col h-full bg-bg-primary text-text-primary">
      {/* Browser mode banner */}
      {!tauri && <BrowserModeBanner />}

      {/* Header */}
      <AppHeader
        view={view}
        onViewChange={setView}
        hasProject={!!currentProject}
        projectTitle={doc?.meta.title}
        onSave={handleHeaderSave}
        onReload={handleReload}
        saveState={saveState}
        syncHasChanges={syncStatus?.has_changes}
      />

      {/* Error banner */}
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {/* External change banner — project file changed on disk */}
      {externalChange && view === 'editor' && (
        <div className="flex items-center justify-between gap-4 px-5 py-2.5 bg-bg-elevated border-b border-accent text-text-primary text-sm flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw size={16} className="text-accent flex-shrink-0" />
            <span className="truncate">
              Project changed on disk (agent, CLI, or git) — reload to see the latest version.
              Unsaved editor changes will be lost.
            </span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <TooltipButton
              onPress={() => setReloadConfirmOpen(true)}
              className="px-3 py-1 bg-accent text-white rounded text-xs font-medium cursor-pointer hover:opacity-90"
            >
              Reload
            </TooltipButton>
            <TooltipButton
              onPress={() => setExternalChange(null)}
              className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              aria-label="Dismiss"
            >
              <X size={16} />
            </TooltipButton>
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {loading && <LoadingOverlay />}

      {/* Main content */}
      <main className="flex-1 overflow-auto flex flex-col">
        {view === 'projects' && (
          <ProjectsView
            projects={projects}
            projectsDir={projectsDir}
            onSelectDirectory={selectProjectsDirectory}
            onOpenProject={openProject}
            onCreateProject={createNewProject}
          />
        )}

        {view === 'editor' && doc && currentProject && (
          <InteractiveEditorView
            key={`${currentProject}:${editorLoadNonce}`}
            doc={doc as any}
            projectPath={currentProject}
            initialPosition={editorInitialPosition}
            onSave={async (updatedDoc) => {
              const appDoc = updatedDoc as unknown as PhotobookDoc;
              setDoc(appDoc);
              await project.save(currentProject, appDoc as unknown as Record<string, unknown>);
            }}
            onImportPhotos={importPhotos}
            onRegisterSave={(fn) => {
              editorSaveRef.current = fn;
            }}
          />
        )}

        {view === 'photos' && doc && (
          <PhotosView
            doc={doc}
            onJumpToPage={(pageNum) => {
              const idx = allPages.findIndex((p) => p.number === pageNum);
              if (idx >= 0) {
                setCurrentPageIndex(idx);
                setView('editor');
              }
            }}
          />
        )}

        {view === 'print' && doc && currentProject && (
          <PrintView
            doc={doc}
            currentPageCount={contentPageCount}
            onConfigChange={updatePrintConfig}
          />
        )}

        {view === 'sync' && currentProject && (
          <SyncView
            status={syncStatus}
            onInit={handleSyncInit}
            onPush={handleSyncPush}
            onPull={handleSyncPull}
          />
        )}
      </main>

      {/* New project dialog — with agent-flow instructions */}
      {newProjectOpen && (
        <Modal
          title="New Photobook"
          onClose={() => setNewProjectOpen(false)}
          wide
          footer={
            <>
              <DialogButton onClick={() => setNewProjectOpen(false)}>Cancel</DialogButton>
              <DialogButton
                primary
                onClick={confirmCreateProject}
                disabled={!newProjectName.trim()}
              >
                Create Photobook
              </DialogButton>
            </>
          }
        >
          <div className="space-y-4">
            <div>
              <div className="text-xs text-text-muted mb-1.5">Project name</div>
              <input
                autoFocus
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="e.g. summer-2026"
                className="w-full bg-bg-tertiary border border-border rounded-md px-3 py-2 text-sm text-text-primary focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <div className="text-xs text-text-muted mb-1.5">Page size</div>
              <select
                value={newProjectSize}
                onChange={(e) => setNewProjectSize(e.target.value)}
                className="w-full bg-bg-tertiary border border-border rounded-md px-3 py-2 text-sm text-text-primary focus:border-accent focus:outline-none cursor-pointer"
              >
                {Object.entries(PAGE_SIZE_PRESETS).map(([id, p]) => (
                  <option key={id} value={id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-lg border border-accent/40 bg-accent-subtle p-3.5 text-xs leading-relaxed">
              <div className="font-semibold text-text-primary mb-1.5">
                Recommended: let your agent build the book
              </div>
              <p className="text-text-secondary">
                Photobook is agent-native — this app ships an MCP server your coding agent can
                drive. Ask your agent to create and configure the project for you:
              </p>
              <ul className="list-disc pl-4 mt-1.5 space-y-1 text-text-secondary">
                <li>
                  <code className="text-text-primary">photobook_create_project</code> — create with
                  a size preset + wrap-around cover
                </li>
                <li>
                  <code className="text-text-primary">photobook_import_photos</code> — import a
                  folder (subfolders become collections)
                </li>
                <li>
                  <code className="text-text-primary">photobook_auto_layout</code> /{' '}
                  <code className="text-text-primary">photobook_fill_spread</code> — draft the
                  layouts
                </li>
                <li>
                  <code className="text-text-primary">photobook_export_pdf</code> — print-ready PDF
                  for Saal / Pixum
                </li>
              </ul>
              <p className="mt-2 text-text-muted">
                The form above creates an empty project manually — then fill it via your agent or
                the editor.
              </p>
            </div>
          </div>
        </Modal>
      )}

      {/* Reload confirmation */}
      {reloadConfirmOpen && (
        <ConfirmDialog
          title="Reload project from disk?"
          message="Unsaved changes in the editor will be lost. The project file on disk (possibly changed by an agent, CLI, or git) will be loaded fresh."
          confirmLabel="Reload"
          danger
          onConfirm={confirmReload}
          onCancel={() => setReloadConfirmOpen(false)}
        />
      )}

      {/* Sync remote URL */}
      {syncUrlOpen && (
        <PromptDialog
          title="Connect Git remote"
          label="Remote URL (leave empty to init local-only)"
          placeholder="git@github.com:user/repo.git"
          confirmLabel="Init Sync"
          onSubmit={confirmSyncInit}
          onCancel={() => setSyncUrlOpen(false)}
        />
      )}

      {/* Info toast */}
      {infoToast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[450] bg-bg-elevated border border-accent text-text-primary text-sm px-4 py-2.5 rounded-lg shadow-2xl pointer-events-none max-w-[520px] text-center">
          {infoToast}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Photos View
// ============================================================================

function PhotosView({
  doc,
  onJumpToPage,
}: {
  doc: PhotobookDoc;
  onJumpToPage: (pageNumber: number) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'used' | 'unused'>('all');
  const [selectedCollection, setSelectedCollection] = useState<string | null>(null);

  const allPhotos = doc.collections.flatMap((c) =>
    c.photos.map((p) => ({ ...p, collectionName: c.name, collectionId: c.id })),
  );

  const filteredPhotos = allPhotos.filter((p) => {
    if (selectedCollection && p.collectionId !== selectedCollection) return false;
    if (filter === 'used') return p.placements.length > 0;
    if (filter === 'unused') return p.placements.length === 0;
    return true;
  });

  return (
    <div style={styles.viewContainer}>
      <h2>Photos</h2>

      <div style={styles.toolbar}>
        <select
          style={styles.select}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          title="Filter photos by usage"
        >
          <option value="all">All photos ({allPhotos.length})</option>
          <option value="used">
            ✅ Used ({allPhotos.filter((p) => p.placements.length > 0).length})
          </option>
          <option value="unused">
            ⏳ Unused ({allPhotos.filter((p) => p.placements.length === 0).length})
          </option>
        </select>

        <select
          style={styles.select}
          value={selectedCollection ?? ''}
          onChange={(e) => setSelectedCollection(e.target.value || null)}
          title="Filter by collection"
        >
          <option value="">All collections</option>
          {doc.collections.map((c) => (
            <option key={c.id} value={c.id}>
              📁 {c.name} ({c.photos.length})
            </option>
          ))}
        </select>
      </div>

      <div style={styles.photoList}>
        {filteredPhotos.map((photo) => (
          <div key={photo.id} style={styles.photoRow}>
            <div style={styles.photoStatus}>{photo.placements.length > 0 ? '✅' : '⏳'}</div>
            <div style={styles.photoDetails}>
              <div style={styles.photoFilename}>{photo.filename}</div>
              <div style={styles.dimText}>
                📁 {photo.collectionName} · {photo.width}×{photo.height} ·{' '}
                {photo.aspectRatio.toFixed(2)}:1
              </div>
            </div>
            <div style={styles.photoPages}>
              {photo.placements.length > 0 ? (
                <>
                  <span style={styles.dimText}>
                    On page{photo.placements.length > 1 ? 's' : ''}:
                  </span>
                  {photo.placements.map((p, i) => (
                    <TooltipButton
                      key={i}
                      style={styles.pageLink}
                      onPress={() => onJumpToPage(p.pageNumber)}
                      title={`Jump to page ${p.pageNumber}`}
                    >
                      {p.pageNumber}
                    </TooltipButton>
                  ))}
                </>
              ) : (
                <span style={styles.dimText}>Not placed</span>
              )}
            </div>
          </div>
        ))}
        {filteredPhotos.length === 0 && (
          <div style={styles.emptyState}>
            <p>No photos match the current filter.</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Print View — Service selection and cost estimation
// ============================================================================

function PrintView({
  doc,
  currentPageCount,
  onConfigChange,
}: {
  doc: PhotobookDoc;
  currentPageCount: number;
  onConfigChange: (config: PrintConfiguration) => void;
}) {
  const services = listPrintServices();
  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    doc.printConfig?.serviceId ?? services[0]?.id ?? '',
  );
  const [selectedProductId, setSelectedProductId] = useState<string>(
    doc.printConfig?.productId ?? '',
  );
  const [selectedSizeId, setSelectedSizeId] = useState<string>(doc.printConfig?.sizeId ?? '');
  const [selectedBindingId, setSelectedBindingId] = useState<string>(
    doc.printConfig?.bindingId ?? '',
  );
  const [selectedPaperId, setSelectedPaperId] = useState<string>(
    doc.printConfig?.paperTypeId ?? '',
  );
  const [selectedCoverId, setSelectedCoverId] = useState<string>(
    doc.printConfig?.coverMaterialId ?? '',
  );

  const service = getPrintService(selectedServiceId);
  const product = service?.products.find((p) => p.id === selectedProductId) ?? service?.products[0];

  // Auto-select first product when service changes
  useEffect(() => {
    if (service && !service.products.find((p) => p.id === selectedProductId)) {
      const first = service.products[0];
      if (first) {
        setSelectedProductId(first.id);
        setSelectedSizeId(first.sizes[0]?.id ?? '');
        setSelectedBindingId(first.bindings[0]?.id ?? '');
        setSelectedPaperId(first.paperTypes[0]?.id ?? '');
        setSelectedCoverId(first.coverMaterials[0]?.id ?? '');
      }
    }
  }, [selectedServiceId]);

  // Auto-select defaults when product changes
  useEffect(() => {
    if (product) {
      if (!product.sizes.find((s) => s.id === selectedSizeId)) {
        setSelectedSizeId(product.sizes[0]?.id ?? '');
      }
      if (!product.bindings.find((b) => b.id === selectedBindingId)) {
        setSelectedBindingId(product.bindings[0]?.id ?? '');
      }
      if (!product.paperTypes.find((p) => p.id === selectedPaperId)) {
        setSelectedPaperId(product.paperTypes[0]?.id ?? '');
      }
      if (!product.coverMaterials.find((c) => c.id === selectedCoverId)) {
        setSelectedCoverId(product.coverMaterials[0]?.id ?? '');
      }
    }
  }, [selectedProductId]);

  const config: PrintConfiguration = {
    serviceId: selectedServiceId,
    productId: product?.id ?? '',
    sizeId: selectedSizeId,
    bindingId: selectedBindingId,
    paperTypeId: selectedPaperId,
    coverMaterialId: selectedCoverId,
    pageCount: currentPageCount,
  };

  const estimate = product ? estimateCost(config) : null;
  const validation = product
    ? validatePrintConfig(config)
    : { valid: false, errors: ['No product selected'] };
  const pageSettings = product
    ? getPageSettingsForProduct(selectedServiceId, product.id, selectedSizeId)
    : null;

  const [applyFeedback, setApplyFeedback] = useState(false);

  const handleApply = () => {
    onConfigChange(config);
    // window.alert is ignored by WKWebView — show inline feedback instead
    setApplyFeedback(true);
    setTimeout(() => setApplyFeedback(false), 3000);
  };

  return (
    <div style={styles.viewContainer}>
      <h2>🖨️ Print & Cost Estimation</h2>
      <p style={styles.dimText}>
        Configure your print product and see an estimated cost. Export a print-ready PDF that
        matches the service's specifications.
      </p>

      <div style={styles.printLayout}>
        {/* Configuration panel */}
        <div style={styles.printConfig}>
          {/* Service selection */}
          <div style={styles.configSection}>
            <h3 style={styles.configTitle}>1. Print Service</h3>
            <div style={styles.serviceGrid}>
              {services.map((s) => (
                <div
                  key={s.id}
                  style={{
                    ...styles.serviceCard,
                    ...(s.id === selectedServiceId ? styles.serviceCardActive : {}),
                  }}
                  onClick={() => setSelectedServiceId(s.id)}
                  title={s.description}
                >
                  <div style={styles.serviceName}>{s.name}</div>
                  <div style={styles.dimText}>{s.countries.slice(0, 3).join(', ')}</div>
                  {s.hasApi && <span style={styles.apiBadge}>API</span>}
                </div>
              ))}
            </div>
          </div>

          {/* Product selection */}
          {service && (
            <div style={styles.configSection}>
              <h3 style={styles.configTitle}>2. Product</h3>
              <select
                style={styles.select}
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
              >
                {service.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {product && <p style={styles.dimText}>{product.description}</p>}
            </div>
          )}

          {/* Size selection */}
          {product && (
            <div style={styles.configSection}>
              <h3 style={styles.configTitle}>3. Size</h3>
              <div style={styles.optionGrid}>
                {product.sizes.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      ...styles.optionCard,
                      ...(s.id === selectedSizeId ? styles.optionCardActive : {}),
                    }}
                    onClick={() => setSelectedSizeId(s.id)}
                  >
                    <div>{s.name}</div>
                    {s.priceModifier !== 0 && (
                      <div style={s.priceModifier > 0 ? styles.priceUp : styles.priceDown}>
                        {s.priceModifier > 0 ? '+' : ''}
                        {s.priceModifier.toFixed(2)} €
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Binding selection */}
          {product && (
            <div style={styles.configSection}>
              <h3 style={styles.configTitle}>4. Binding</h3>
              <div style={styles.optionGrid}>
                {product.bindings.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      ...styles.optionCard,
                      ...(b.id === selectedBindingId ? styles.optionCardActive : {}),
                    }}
                    onClick={() => setSelectedBindingId(b.id)}
                    title={b.description}
                  >
                    <div>{b.name}</div>
                    {b.priceModifier !== 0 && (
                      <div style={b.priceModifier > 0 ? styles.priceUp : styles.priceDown}>
                        {b.priceModifier > 0 ? '+' : ''}
                        {b.priceModifier.toFixed(2)} €
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Paper selection */}
          {product && (
            <div style={styles.configSection}>
              <h3 style={styles.configTitle}>5. Paper</h3>
              <div style={styles.optionGrid}>
                {product.paperTypes.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      ...styles.optionCard,
                      ...(p.id === selectedPaperId ? styles.optionCardActive : {}),
                    }}
                    onClick={() => setSelectedPaperId(p.id)}
                    title={p.description}
                  >
                    <div>{p.name}</div>
                    {p.priceModifier !== 0 && (
                      <div style={p.priceModifier > 0 ? styles.priceUp : styles.priceDown}>
                        {p.priceModifier > 0 ? '+' : ''}
                        {p.priceModifier.toFixed(2)} €
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cover selection */}
          {product && (
            <div style={styles.configSection}>
              <h3 style={styles.configTitle}>6. Cover</h3>
              <div style={styles.optionGrid}>
                {product.coverMaterials.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      ...styles.optionCard,
                      ...(c.id === selectedCoverId ? styles.optionCardActive : {}),
                    }}
                    onClick={() => setSelectedCoverId(c.id)}
                    title={c.description}
                  >
                    <div>{c.name}</div>
                    {c.priceModifier !== 0 && (
                      <div style={c.priceModifier > 0 ? styles.priceUp : styles.priceDown}>
                        {c.priceModifier > 0 ? '+' : ''}
                        {c.priceModifier.toFixed(2)} €
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Cost summary panel */}
        <div style={styles.costPanel}>
          <h3 style={styles.configTitle}>📊 Cost Estimate</h3>

          {estimate ? (
            <>
              <div style={styles.costBreakdown}>
                {estimate.breakdown.map((item, i) => (
                  <div key={i} style={styles.costRow}>
                    <span>{item.label}</span>
                    <span style={item.amount < 0 ? styles.priceDown : undefined}>
                      {item.amount >= 0 ? '' : ''}
                      {item.amount.toFixed(2)} {estimate.currency}
                    </span>
                  </div>
                ))}
              </div>
              <div style={styles.costTotal}>
                <span style={styles.costTotalLabel}>Estimated Total</span>
                <span style={styles.costTotalValue}>
                  {estimate.total.toFixed(2)} {estimate.currency}
                </span>
              </div>
              <p style={styles.dimText}>
                * Estimate only. Final price may vary. Shipping not included.
              </p>
            </>
          ) : (
            <p style={styles.dimText}>Select a product to see pricing.</p>
          )}

          {/* Validation */}
          {!validation.valid && (
            <div style={styles.validationErrors}>
              <h4>⚠️ Issues:</h4>
              <ul>
                {validation.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Page count info */}
          {product && (
            <div style={styles.pageCountInfo}>
              <h4>📄 Page Count</h4>
              <p>
                Your book: <strong>{currentPageCount} pages</strong>
              </p>
              <p style={styles.dimText}>
                Required: {product.pageCount.min}–{product.pageCount.max} pages (step:{' '}
                {product.pageCount.step})
              </p>
              {currentPageCount < product.pageCount.min && (
                <p style={styles.warningText}>
                  ⚠️ Need {product.pageCount.min - currentPageCount} more pages
                </p>
              )}
            </div>
          )}

          {/* Export spec */}
          {service && (
            <div style={styles.exportSpec}>
              <h4>📋 Export Requirements</h4>
              <table style={styles.specTable}>
                <tbody>
                  <tr>
                    <td>Format</td>
                    <td>{service.exportSpec.format.toUpperCase()}</td>
                  </tr>
                  <tr>
                    <td>Color</td>
                    <td>{service.exportSpec.colorSpace}</td>
                  </tr>
                  <tr>
                    <td>Min DPI</td>
                    <td>{service.exportSpec.minDpi}</td>
                  </tr>
                  <tr>
                    <td>Bleed</td>
                    <td>{service.exportSpec.bleedMm} mm</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Page settings */}
          {pageSettings && (
            <div style={styles.exportSpec}>
              <h4>📐 Page Settings</h4>
              <p style={styles.dimText}>
                {pageSettings.width.toFixed(0)} × {pageSettings.height.toFixed(0)} pt (bleed:{' '}
                {pageSettings.bleed.toFixed(1)} pt)
              </p>
            </div>
          )}

          <TooltipButton
            style={{ ...styles.button, ...styles.primaryButton, ...styles.applyButton }}
            onPress={handleApply}
            isDisabled={!validation.valid}
            title="Save this print configuration to the project"
          >
            ✓ Apply Print Configuration
          </TooltipButton>
          {applyFeedback && (
            <span style={{ ...styles.secondaryText, color: '#5b8def', marginLeft: 12 }}>
              ✓ Print configuration saved to project
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Sync View
// ============================================================================

function SyncView({
  status,
  onInit,
  onPush,
  onPull,
}: {
  status: SyncStatus | null;
  onInit: () => void;
  onPush: () => void;
  onPull: () => void;
}) {
  return (
    <div style={styles.viewContainer}>
      <h2>🔄 Sync & Version Control</h2>
      <p style={styles.dimText}>
        Projects use Git for syncing between devices. Push from one device, pull on another.
      </p>

      {!status?.is_repo ? (
        <div style={styles.syncCard}>
          <h3>Initialize Git Sync</h3>
          <p style={styles.dimText}>
            This project is not yet a Git repository. Initialize it to enable syncing between your
            Mac, iPhone, and iPad.
          </p>
          <TooltipButton style={{ ...styles.button, ...styles.primaryButton }} onPress={onInit}>
            Initialize Git Repository
          </TooltipButton>
        </div>
      ) : (
        <>
          <div style={styles.syncCard}>
            <h3>Repository Status</h3>
            <table style={styles.statusTable}>
              <tbody>
                <tr>
                  <td style={styles.statusLabel}>Branch</td>
                  <td>{status.branch}</td>
                </tr>
                <tr>
                  <td style={styles.statusLabel}>Remote</td>
                  <td>{status.remote_url ?? <em>Not configured</em>}</td>
                </tr>
                <tr>
                  <td style={styles.statusLabel}>Status</td>
                  <td>
                    {status.has_changes ? (
                      <span style={styles.warningText}>
                        ● {status.changed_files.length} uncommitted changes
                      </span>
                    ) : (
                      <span style={styles.successText}>✓ Clean</span>
                    )}
                  </td>
                </tr>
                {status.has_remote && (
                  <tr>
                    <td style={styles.statusLabel}>Sync</td>
                    <td>
                      {status.ahead > 0 && <span>↑ {status.ahead} ahead </span>}
                      {status.behind > 0 && <span>↓ {status.behind} behind</span>}
                      {status.ahead === 0 && status.behind === 0 && <span>✓ Up to date</span>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div style={styles.toolbar}>
            <TooltipButton
              style={{ ...styles.button, ...styles.primaryButton }}
              onPress={onPush}
              isDisabled={!status.has_remote}
              title="Commit and push changes to remote"
            >
              ↑ Push Changes
            </TooltipButton>
            <TooltipButton
              style={styles.button}
              onPress={onPull}
              isDisabled={!status.has_remote}
              title="Pull latest changes from remote"
            >
              ↓ Pull Changes
            </TooltipButton>
          </div>

          {status.changed_files.length > 0 && (
            <div style={styles.syncCard}>
              <h3>Changed Files</h3>
              <ul style={styles.fileList}>
                {status.changed_files.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ============================================================================
// Styles
// ============================================================================

const styles: Record<string, React.CSSProperties> = {
  container: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    backgroundColor: '#1a1a1a',
    color: '#e0e0e0',
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    padding: '0 20px',
    height: '52px',
    backgroundColor: '#252525',
    borderBottom: '1px solid #333',
    gap: '20px',
    flexShrink: 0,
  },
  logo: {
    fontSize: '17px',
    fontWeight: 600,
    margin: 0,
    color: '#fff',
    whiteSpace: 'nowrap',
  },
  nav: {
    display: 'flex',
    gap: '2px',
    flex: 1,
  },
  navButton: {
    background: 'transparent',
    border: 'none',
    color: '#999',
    padding: '6px 14px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '13px',
    position: 'relative',
    whiteSpace: 'nowrap',
  },
  navButtonActive: {
    backgroundColor: '#333',
    color: '#fff',
  },
  badge: {
    color: '#E63946',
    marginLeft: '4px',
    fontSize: '10px',
  },
  projectInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    fontSize: '13px',
    color: '#999',
  },
  projectTitle: {
    maxWidth: '200px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  smallButton: {
    background: '#333',
    border: 'none',
    color: '#fff',
    padding: '4px 10px',
    borderRadius: '4px',
    cursor: 'pointer',
    fontSize: '12px',
    whiteSpace: 'nowrap',
  },
  main: {
    flex: 1,
    overflow: 'auto',
    display: 'flex',
    flexDirection: 'column',
  },
  viewContainer: {
    maxWidth: '1200px',
    margin: '0 auto',
    padding: '24px',
    width: '100%',
    overflow: 'auto',
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    marginBottom: '16px',
    flexWrap: 'wrap',
  },
  button: {
    background: '#333',
    border: '1px solid #444',
    color: '#fff',
    padding: '8px 14px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '13px',
    whiteSpace: 'nowrap',
  },
  primaryButton: {
    background: '#E63946',
    borderColor: '#E63946',
  },
  dimText: {
    color: '#888',
    fontSize: '12px',
  },
  emptyState: {
    textAlign: 'center',
    padding: '40px 20px',
    color: '#666',
  },
  code: {
    background: '#333',
    padding: '2px 6px',
    borderRadius: '4px',
    fontSize: '12px',
    display: 'inline-block',
    marginTop: '8px',
  },

  // Projects view
  projectGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
    gap: '14px',
    marginTop: '16px',
  },
  projectCard: {
    background: '#252525',
    border: '1px solid #333',
    borderRadius: '10px',
    padding: '18px',
    cursor: 'pointer',
    transition: 'border-color 0.2s, transform 0.1s',
  },
  projectCardIcon: {
    fontSize: '28px',
    marginBottom: '10px',
  },
  projectCardTitle: {
    margin: '0 0 6px 0',
    fontSize: '15px',
  },

  // Editor layout
  editorLayout: {
    display: 'flex',
    flex: 1,
    overflow: 'hidden',
    height: '100%',
  },
  thumbnailSidebar: {
    width: '200px',
    backgroundColor: '#202020',
    borderRight: '1px solid #333',
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    overflow: 'hidden',
  },
  sidebarHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 12px',
    borderBottom: '1px solid #333',
  },
  sidebarTitle: {
    fontSize: '12px',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    color: '#999',
  },
  sidebarSection: {
    borderTop: '1px solid #333',
    marginTop: 'auto',
  },
  thumbnailList: {
    flex: 1,
    overflow: 'auto',
    padding: '8px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  thumbnailItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px',
    borderRadius: '6px',
    cursor: 'pointer',
    border: '2px solid transparent',
    transition: 'border-color 0.15s',
  },
  thumbnailItemActive: {
    borderColor: '#E63946',
    backgroundColor: '#2a2a2a',
  },
  thumbnailNumber: {
    fontSize: '11px',
    fontWeight: 600,
    color: '#888',
    width: '20px',
    textAlign: 'center',
    flexShrink: 0,
  },
  thumbnailPreview: {
    position: 'relative',
    width: '60px',
    height: '60px',
    backgroundColor: '#1a1a1a',
    borderRadius: '3px',
    overflow: 'hidden',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnailEmpty: {
    fontSize: '9px',
    color: '#555',
  },
  collectionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 12px',
    fontSize: '11px',
  },
  collectionName: {
    flex: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  collectionCount: {
    color: '#666',
    fontSize: '10px',
    flexShrink: 0,
  },
  progressBar: {
    width: '40px',
    height: '4px',
    background: '#333',
    borderRadius: '2px',
    overflow: 'hidden',
    flexShrink: 0,
  },
  progressFill: {
    height: '100%',
    background: '#E63946',
    borderRadius: '2px',
  },

  // Canvas area
  canvasArea: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  editorToolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 12px',
    backgroundColor: '#252525',
    borderBottom: '1px solid #333',
    flexWrap: 'wrap',
    flexShrink: 0,
  },
  toolbarGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  toolbarDivider: {
    width: '1px',
    height: '24px',
    backgroundColor: '#444',
    margin: '0 4px',
  },
  toolbarSpacer: {
    flex: 1,
  },
  toolButton: {
    background: '#333',
    border: '1px solid #444',
    color: '#fff',
    padding: '5px 10px',
    borderRadius: '5px',
    cursor: 'pointer',
    fontSize: '12px',
    whiteSpace: 'nowrap',
  },
  pageIndicator: {
    fontSize: '12px',
    color: '#ccc',
    minWidth: '60px',
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
  },
  zoomSelect: {
    background: '#333',
    border: '1px solid #444',
    color: '#fff',
    padding: '5px 8px',
    borderRadius: '5px',
    fontSize: '12px',
    cursor: 'pointer',
  },
  statBadge: {
    fontSize: '11px',
    color: '#999',
    background: '#2a2a2a',
    padding: '3px 8px',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
  },
  canvas: {
    flex: 1,
    overflow: 'auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '40px',
    backgroundColor: '#151515',
    backgroundImage: 'radial-gradient(circle, #222 1px, transparent 1px)',
    backgroundSize: '20px 20px',
  },
  pageCanvas: {
    backgroundColor: '#fff',
    position: 'relative',
    boxShadow: '0 4px 24px rgba(0,0,0,0.5)',
    flexShrink: 0,
    transition: 'width 0.15s, height 0.15s',
  },
  emptyPage: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    textAlign: 'center',
    color: '#999',
  },
  pageNumberBadge: {
    position: 'absolute',
    bottom: '8px',
    right: '12px',
    fontSize: '11px',
    color: '#999',
    background: 'rgba(255,255,255,0.8)',
    padding: '2px 6px',
    borderRadius: '3px',
  },
  statusBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 12px',
    backgroundColor: '#252525',
    borderTop: '1px solid #333',
    fontSize: '11px',
    color: '#888',
    flexShrink: 0,
  },
  statusBarSpacer: {
    flex: 1,
  },

  // Photos view
  photoList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  photoRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    background: '#252525',
    padding: '8px 12px',
    borderRadius: '6px',
  },
  photoStatus: {
    fontSize: '16px',
    width: '24px',
    textAlign: 'center',
    flexShrink: 0,
  },
  photoDetails: {
    flex: 1,
    minWidth: 0,
  },
  photoFilename: {
    fontSize: '13px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  photoPages: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flexShrink: 0,
  },
  pageLink: {
    background: '#2a4a6a',
    border: 'none',
    color: '#8ecbff',
    padding: '2px 8px',
    borderRadius: '4px',
    cursor: 'pointer',
    fontSize: '11px',
    fontWeight: 600,
  },
  select: {
    background: '#333',
    border: '1px solid #444',
    color: '#fff',
    padding: '7px 10px',
    borderRadius: '6px',
    fontSize: '13px',
    cursor: 'pointer',
  },

  // Print view
  printLayout: {
    display: 'grid',
    gridTemplateColumns: '1fr 360px',
    gap: '24px',
    alignItems: 'start',
  },
  printConfig: {
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
  },
  configSection: {
    background: '#252525',
    border: '1px solid #333',
    borderRadius: '10px',
    padding: '16px',
  },
  configTitle: {
    margin: '0 0 12px 0',
    fontSize: '14px',
    fontWeight: 600,
  },
  serviceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
    gap: '8px',
  },
  serviceCard: {
    background: '#1e1e1e',
    border: '2px solid #333',
    borderRadius: '8px',
    padding: '12px',
    cursor: 'pointer',
    position: 'relative',
    transition: 'border-color 0.15s',
  },
  serviceCardActive: {
    borderColor: '#E63946',
  },
  serviceName: {
    fontWeight: 600,
    fontSize: '14px',
    marginBottom: '4px',
  },
  apiBadge: {
    position: 'absolute',
    top: '8px',
    right: '8px',
    background: '#2a4a6a',
    color: '#8ecbff',
    fontSize: '9px',
    padding: '2px 6px',
    borderRadius: '3px',
    fontWeight: 600,
  },
  optionGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
    gap: '8px',
  },
  optionCard: {
    background: '#1e1e1e',
    border: '2px solid #333',
    borderRadius: '8px',
    padding: '10px 12px',
    cursor: 'pointer',
    fontSize: '13px',
    transition: 'border-color 0.15s',
  },
  optionCardActive: {
    borderColor: '#E63946',
  },
  priceUp: {
    color: '#FFB74D',
    fontSize: '11px',
    marginTop: '2px',
  },
  priceDown: {
    color: '#4CAF50',
    fontSize: '11px',
    marginTop: '2px',
  },
  costPanel: {
    background: '#252525',
    border: '1px solid #333',
    borderRadius: '10px',
    padding: '20px',
    position: 'sticky',
    top: '24px',
  },
  costBreakdown: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    marginBottom: '12px',
  },
  costRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '13px',
    color: '#ccc',
  },
  costTotal: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTop: '1px solid #444',
    paddingTop: '12px',
    marginTop: '4px',
  },
  costTotalLabel: {
    fontWeight: 600,
    fontSize: '14px',
  },
  costTotalValue: {
    fontWeight: 700,
    fontSize: '22px',
    color: '#E63946',
  },
  validationErrors: {
    background: '#3d1a1a',
    border: '1px solid #E63946',
    borderRadius: '8px',
    padding: '12px',
    marginTop: '12px',
    fontSize: '12px',
  },
  warningText: {
    color: '#FFB74D',
  },
  successText: {
    color: '#4CAF50',
  },
  pageCountInfo: {
    marginTop: '16px',
    padding: '12px',
    background: '#1e1e1e',
    borderRadius: '8px',
    fontSize: '13px',
  },
  exportSpec: {
    marginTop: '16px',
    padding: '12px',
    background: '#1e1e1e',
    borderRadius: '8px',
    fontSize: '12px',
  },
  specTable: {
    width: '100%',
    fontSize: '12px',
    borderCollapse: 'collapse',
  },
  applyButton: {
    width: '100%',
    marginTop: '16px',
    padding: '12px',
    fontSize: '14px',
  },

  // Sync view
  syncCard: {
    background: '#252525',
    border: '1px solid #333',
    borderRadius: '10px',
    padding: '18px',
    marginBottom: '14px',
  },
  statusTable: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '13px',
  },
  statusLabel: {
    color: '#888',
    padding: '6px 16px 6px 0',
    width: '100px',
    verticalAlign: 'top',
  },
  fileList: {
    margin: '8px 0',
    paddingLeft: '20px',
    fontSize: '12px',
    color: '#888',
  },

  // Overlays
  errorBanner: {
    background: '#3d1a1a',
    borderBottom: '1px solid #E63946',
    color: '#ff8a80',
    padding: '10px 20px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: '13px',
    flexShrink: 0,
  },
  errorClose: {
    background: 'none',
    border: 'none',
    color: '#ff8a80',
    fontSize: '18px',
    cursor: 'pointer',
  },
  loadingOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(0,0,0,0.7)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '12px',
    color: '#fff',
    fontSize: '16px',
    zIndex: 1000,
  },
  spinner: {
    width: '20px',
    height: '20px',
    border: '2px solid #444',
    borderTopColor: '#E63946',
    borderRadius: '50%',
    animation: 'spin 0.8s linear infinite',
  },
};

// Add keyframe animation for spinner
const styleSheet = document.createElement('style');
styleSheet.textContent = `
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
`;
document.head.appendChild(styleSheet);

export default App;
