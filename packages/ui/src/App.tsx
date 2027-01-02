import { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  isTauri,
  project,
  photos,
  sync,
  dialog,
  export_,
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
import { TooltipSelect } from './components/TooltipSelect';
import { ExportDialog } from './components/ExportDialog';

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

  // ── Export dialog ──
  const [exportOpen, setExportOpen] = useState(false);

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

  // Export: save the current doc to disk first (the CLI reads photobook.json),
  // then invoke the Tauri export command which spawns the CLI subprocess.
  const handleExport = async (options: {
    spreads: boolean;
    includeBleed: boolean;
    cropMarks: boolean;
  }): Promise<{ innerPath: string; coverPath?: string; warnings?: string[] }> => {
    if (!currentProject || !doc) throw new Error('No project open');
    // Persist the latest doc so the CLI sees current state
    await project.save(currentProject, doc as unknown as Record<string, unknown>);
    const result = await export_.pdf({
      project_path: currentProject,
      include_bleed: options.includeBleed,
      crop_marks: options.cropMarks,
      spreads: options.spreads,
    });
    return {
      innerPath: result.output_path,
      coverPath: result.cover_path,
      warnings: result.warnings,
    };
  };

  // Top-bar Save: in the editor, delegate to the editor's own save handler
  // (registered via onRegisterSave) so unsaved internal edits are included;
  // in other views, save the app-level document directly. saveState drives
  // the button's Saving…/Saved ✓ feedback so a click always confirms.
  const editorSaveRef = useRef<(() => void | Promise<void>) | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  // Editor reports unsaved internal changes here (review actions auto-save
  // and clear it; photo/spread edits keep it set until explicit Save).
  const [editorDirty, setEditorDirty] = useState(false);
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
        onExport={currentProject && doc ? () => setExportOpen(true) : undefined}
        saveState={saveState}
        syncHasChanges={syncStatus?.has_changes}
        dirty={view === 'editor' && editorDirty}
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
            onDirtyChange={setEditorDirty}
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
                className="w-full bg-bg-tertiary border border-border rounded-md px-3 py-2 text-sm text-text-primary"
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

      {/* Export dialog */}
      {exportOpen && doc && currentProject && (
        <ExportDialog
          doc={doc as any}
          projectPath={currentProject}
          onClose={() => setExportOpen(false)}
          onExport={handleExport}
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
    <div className="mx-auto w-full max-w-[1200px] overflow-auto p-6">
      <h2 className="mb-6 text-2xl font-bold text-text-primary">Photos</h2>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <TooltipSelect
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
          options={[
            { id: 'all', label: `All photos (${allPhotos.length})` },
            {
              id: 'used',
              label: `✅ Used (${allPhotos.filter((p) => p.placements.length > 0).length})`,
            },
            {
              id: 'unused',
              label: `⏳ Unused (${allPhotos.filter((p) => p.placements.length === 0).length})`,
            },
          ]}
          title="Filter photos by usage"
          ariaLabel="Filter photos by usage"
        />

        <TooltipSelect
          value={selectedCollection ?? ''}
          onChange={(v) => setSelectedCollection(v || null)}
          options={[
            { id: '', label: 'All collections' },
            ...doc.collections.map((c) => ({
              id: c.id,
              label: `📁 ${c.name} (${c.photos.length})`,
            })),
          ]}
          title="Filter by collection"
          ariaLabel="Filter by collection"
        />
      </div>

      <div className="flex flex-col gap-0.5">
        {filteredPhotos.map((photo) => (
          <div
            key={photo.id}
            className="flex items-center gap-3 rounded-md bg-bg-secondary px-3 py-2"
          >
            <div className="w-6 shrink-0 text-center text-base">
              {photo.placements.length > 0 ? '✅' : '⏳'}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px]">{photo.filename}</div>
              <div className="text-xs text-text-dim">
                📁 {photo.collectionName} · {photo.width}×{photo.height} ·{' '}
                {photo.aspectRatio.toFixed(2)}:1
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {photo.placements.length > 0 ? (
                <>
                  <span className="text-xs text-text-dim">
                    On page{photo.placements.length > 1 ? 's' : ''}:
                  </span>
                  {photo.placements.map((p, i) => (
                    <TooltipButton
                      key={i}
                      className="cursor-pointer whitespace-nowrap rounded border-none bg-info-bg px-2 py-0.5 text-[11px] font-semibold text-info-text"
                      onPress={() => onJumpToPage(p.pageNumber)}
                      title={`Jump to page ${p.pageNumber}`}
                    >
                      {p.pageNumber}
                    </TooltipButton>
                  ))}
                </>
              ) : (
                <span className="text-xs text-text-dim">Not placed</span>
              )}
            </div>
          </div>
        ))}
        {filteredPhotos.length === 0 && (
          <div className="px-5 py-10 text-center text-text-muted">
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
    <div className="mx-auto w-full max-w-[1200px] overflow-auto p-6">
      <h2 className="mb-6 text-2xl font-bold text-text-primary">🖨️ Print & Cost Estimation</h2>
      <p className="text-xs text-text-dim">
        Configure your print product and see an estimated cost. Export a print-ready PDF that
        matches the service's specifications.
      </p>

      <div className="grid grid-cols-[1fr_360px] items-start gap-6">
        {/* Configuration panel */}
        <div className="flex flex-col gap-5">
          {/* Service selection */}
          <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
            <h3 className="mb-3 text-sm font-semibold text-text-primary">1. Print Service</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2">
              {services.map((s) => (
                <div
                  key={s.id}
                  className={`relative cursor-pointer rounded-lg border-2 border-border bg-bg-inset p-3 transition-colors${s.id === selectedServiceId ? ' border-error' : ''}`}
                  onClick={() => setSelectedServiceId(s.id)}
                  title={s.description}
                >
                  <div className="mb-1 text-sm font-semibold">{s.name}</div>
                  <div className="text-xs text-text-dim">{s.countries.slice(0, 3).join(', ')}</div>
                  {s.hasApi && (
                    <span className="absolute right-2 top-2 rounded-[3px] bg-info-bg px-1.5 py-0.5 text-[9px] font-semibold text-info-text">
                      API
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Product selection */}
          {service && (
            <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
              <h3 className="mb-3 text-sm font-semibold text-text-primary">2. Product</h3>
              <select
                className="cursor-pointer rounded-md border border-border-light bg-bg-elevated px-2.5 py-[7px] text-[13px] text-white"
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
              >
                {service.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {product && <p className="text-xs text-text-dim">{product.description}</p>}
            </div>
          )}

          {/* Size selection */}
          {product && (
            <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
              <h3 className="mb-3 text-sm font-semibold text-text-primary">3. Size</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                {product.sizes.map((s) => (
                  <div
                    key={s.id}
                    className={`cursor-pointer rounded-lg border-2 border-border bg-bg-inset px-3 py-2.5 text-[13px] transition-colors${s.id === selectedSizeId ? ' border-error' : ''}`}
                    onClick={() => setSelectedSizeId(s.id)}
                  >
                    <div>{s.name}</div>
                    {s.priceModifier !== 0 && (
                      <div
                        className={
                          s.priceModifier > 0
                            ? 'mt-0.5 text-[11px] text-warning'
                            : 'mt-0.5 text-[11px] text-success'
                        }
                      >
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
            <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
              <h3 className="mb-3 text-sm font-semibold text-text-primary">4. Binding</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                {product.bindings.map((b) => (
                  <div
                    key={b.id}
                    className={`cursor-pointer rounded-lg border-2 border-border bg-bg-inset px-3 py-2.5 text-[13px] transition-colors${b.id === selectedBindingId ? ' border-error' : ''}`}
                    onClick={() => setSelectedBindingId(b.id)}
                    title={b.description}
                  >
                    <div>{b.name}</div>
                    {b.priceModifier !== 0 && (
                      <div
                        className={
                          b.priceModifier > 0
                            ? 'mt-0.5 text-[11px] text-warning'
                            : 'mt-0.5 text-[11px] text-success'
                        }
                      >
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
            <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
              <h3 className="mb-3 text-sm font-semibold text-text-primary">5. Paper</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                {product.paperTypes.map((p) => (
                  <div
                    key={p.id}
                    className={`cursor-pointer rounded-lg border-2 border-border bg-bg-inset px-3 py-2.5 text-[13px] transition-colors${p.id === selectedPaperId ? ' border-error' : ''}`}
                    onClick={() => setSelectedPaperId(p.id)}
                    title={p.description}
                  >
                    <div>{p.name}</div>
                    {p.priceModifier !== 0 && (
                      <div
                        className={
                          p.priceModifier > 0
                            ? 'mt-0.5 text-[11px] text-warning'
                            : 'mt-0.5 text-[11px] text-success'
                        }
                      >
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
            <div className="rounded-[10px] border border-border bg-bg-secondary p-4">
              <h3 className="mb-3 text-sm font-semibold text-text-primary">6. Cover</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                {product.coverMaterials.map((c) => (
                  <div
                    key={c.id}
                    className={`cursor-pointer rounded-lg border-2 border-border bg-bg-inset px-3 py-2.5 text-[13px] transition-colors${c.id === selectedCoverId ? ' border-error' : ''}`}
                    onClick={() => setSelectedCoverId(c.id)}
                    title={c.description}
                  >
                    <div>{c.name}</div>
                    {c.priceModifier !== 0 && (
                      <div
                        className={
                          c.priceModifier > 0
                            ? 'mt-0.5 text-[11px] text-warning'
                            : 'mt-0.5 text-[11px] text-success'
                        }
                      >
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
        <div className="sticky top-6 rounded-[10px] border border-border bg-bg-secondary p-5">
          <h3 className="mb-3 text-sm font-semibold text-text-primary">📊 Cost Estimate</h3>

          {estimate ? (
            <>
              <div className="mb-3 flex flex-col gap-1.5">
                {estimate.breakdown.map((item, i) => (
                  <div key={i} className="flex justify-between text-[13px] text-[#ccc]">
                    <span>{item.label}</span>
                    <span
                      className={item.amount < 0 ? 'mt-0.5 text-[11px] text-success' : undefined}
                    >
                      {item.amount >= 0 ? '' : ''}
                      {item.amount.toFixed(2)} {estimate.currency}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-border-light pt-3">
                <span className="text-sm font-semibold">Estimated Total</span>
                <span className="text-[22px] font-bold text-error">
                  {estimate.total.toFixed(2)} {estimate.currency}
                </span>
              </div>
              <p className="text-xs text-text-dim">
                * Estimate only. Final price may vary. Shipping not included.
              </p>
            </>
          ) : (
            <p className="text-xs text-text-dim">Select a product to see pricing.</p>
          )}

          {/* Validation */}
          {!validation.valid && (
            <div className="mt-3 rounded-lg border border-error bg-error-bg p-3 text-xs">
              <h4 className="mb-1.5 text-xs font-semibold text-text-secondary">⚠️ Issues:</h4>
              <ul>
                {validation.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Page count info */}
          {product && (
            <div className="mt-4 rounded-lg bg-bg-inset p-3 text-[13px]">
              <h4 className="mb-1.5 text-xs font-semibold text-text-secondary">📄 Page Count</h4>
              <p>
                Your book: <strong>{currentPageCount} pages</strong>
              </p>
              <p className="text-xs text-text-dim">
                Required: {product.pageCount.min}–{product.pageCount.max} pages (step:{' '}
                {product.pageCount.step})
              </p>
              {currentPageCount < product.pageCount.min && (
                <p className="text-warning">
                  ⚠️ Need {product.pageCount.min - currentPageCount} more pages
                </p>
              )}
            </div>
          )}

          {/* Export spec */}
          {service && (
            <div className="mt-4 rounded-lg bg-bg-inset p-3 text-xs">
              <h4 className="mb-1.5 text-xs font-semibold text-text-secondary">
                📋 Export Requirements
              </h4>
              <table className="w-full border-collapse text-xs">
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
            <div className="mt-4 rounded-lg bg-bg-inset p-3 text-xs">
              <h4 className="mb-1.5 text-xs font-semibold text-text-secondary">📐 Page Settings</h4>
              <p className="text-xs text-text-dim">
                {pageSettings.width.toFixed(0)} × {pageSettings.height.toFixed(0)} pt (bleed:{' '}
                {pageSettings.bleed.toFixed(1)} pt)
              </p>
            </div>
          )}

          <TooltipButton
            className="mt-4 w-full cursor-pointer whitespace-nowrap rounded-md border border-error bg-error p-3 text-sm text-white"
            onPress={handleApply}
            isDisabled={!validation.valid}
            title="Save this print configuration to the project"
          >
            ✓ Apply Print Configuration
          </TooltipButton>
          {applyFeedback && (
            <span className="ml-3 text-accent">✓ Print configuration saved to project</span>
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
    <div className="mx-auto w-full max-w-[1200px] overflow-auto p-6">
      <h2 className="mb-6 text-2xl font-bold text-text-primary">🔄 Sync & Version Control</h2>
      <p className="text-xs text-text-dim">
        Projects use Git for syncing between devices. Push from one device, pull on another.
      </p>

      {!status?.is_repo ? (
        <div className="mb-3.5 rounded-[10px] border border-border bg-bg-secondary p-[18px]">
          <h3 className="mb-2 text-base font-semibold text-text-primary">Initialize Git Sync</h3>
          <p className="text-xs text-text-dim">
            This project is not yet a Git repository. Initialize it to enable syncing between your
            Mac, iPhone, and iPad.
          </p>
          <TooltipButton
            className="cursor-pointer whitespace-nowrap rounded-md border border-error bg-error px-3.5 py-2 text-[13px] text-white"
            onPress={onInit}
          >
            Initialize Git Repository
          </TooltipButton>
        </div>
      ) : (
        <>
          <div className="mb-3.5 rounded-[10px] border border-border bg-bg-secondary p-[18px]">
            <h3 className="mb-2 text-base font-semibold text-text-primary">Repository Status</h3>
            <table className="w-full border-collapse text-[13px]">
              <tbody>
                <tr>
                  <td className="w-[100px] py-1.5 pr-4 align-top text-text-dim">Branch</td>
                  <td>{status.branch}</td>
                </tr>
                <tr>
                  <td className="w-[100px] py-1.5 pr-4 align-top text-text-dim">Remote</td>
                  <td>{status.remote_url ?? <em>Not configured</em>}</td>
                </tr>
                <tr>
                  <td className="w-[100px] py-1.5 pr-4 align-top text-text-dim">Status</td>
                  <td>
                    {status.has_changes ? (
                      <span className="text-warning">
                        ● {status.changed_files.length} uncommitted changes
                      </span>
                    ) : (
                      <span className="text-success">✓ Clean</span>
                    )}
                  </td>
                </tr>
                {status.has_remote && (
                  <tr>
                    <td className="w-[100px] py-1.5 pr-4 align-top text-text-dim">Sync</td>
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

          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <TooltipButton
              className="cursor-pointer whitespace-nowrap rounded-md border border-error bg-error px-3.5 py-2 text-[13px] text-white"
              onPress={onPush}
              isDisabled={!status.has_remote}
              title="Commit and push changes to remote"
            >
              ↑ Push Changes
            </TooltipButton>
            <TooltipButton
              className="cursor-pointer whitespace-nowrap rounded-md border border-border-light bg-bg-elevated px-3.5 py-2 text-[13px] text-white"
              onPress={onPull}
              isDisabled={!status.has_remote}
              title="Pull latest changes from remote"
            >
              ↓ Pull Changes
            </TooltipButton>
          </div>

          {status.changed_files.length > 0 && (
            <div className="mb-3.5 rounded-[10px] border border-border bg-bg-secondary p-[18px]">
              <h3 className="mb-2 text-base font-semibold text-text-primary">Changed Files</h3>
              <ul className="my-2 pl-5 text-xs text-text-dim">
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

export default App;
