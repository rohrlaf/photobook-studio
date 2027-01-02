/**
 * Platform detection and Tauri API bindings.
 *
 * This module provides a unified interface that works both in:
 * - Tauri desktop app (native Rust backend)
 * - Browser (fallback to web APIs)
 *
 * The UI code uses these abstractions instead of calling Tauri directly,
 * so the same components work in both environments.
 */

// ============================================================================
// Platform Detection
// ============================================================================

export function isTauri(): boolean {
  return (
    typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window)
  );
}

export function isWeb(): boolean {
  return !isTauri();
}

/**
 * Resolve a photo path to a loadable URL (synchronous).
 * - In Tauri: uses the asset:// protocol
 * - In browser: uses file:// (works for exported HTML preview)
 *
 * Handles both absolute paths and paths relative to the project root.
 *
 * Cache busting: the Tauri webview caches images by URL, so a photo file that
 * changes on disk (e.g. a regenerated map PNG at the same path) keeps showing
 * the stale bitmap until the app restarts. `bustImageCache()` increments a
 * version that is appended as a query string — the asset protocol resolves
 * files by URI path only (tauri 2.13 asset.rs uses request.uri().path()), so
 * the query is ignored for file lookup but gives the webview a fresh cache
 * key. Called on every project (re)load, which covers the top-bar Reload and
 * the external-change reload banner.
 */
let imageCacheVersion = 0;

export function bustImageCache(): void {
  imageCacheVersion += 1;
}

export function resolveImageUrl(photoPath: string, projectPath: string): string {
  // Resolve relative paths against the project root
  let absolutePath = photoPath.startsWith('/') ? photoPath : `${projectPath}/${photoPath}`;

  // Normalize .. and . segments
  const parts = absolutePath.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === '..') {
      resolved.pop();
    } else if (part !== '.' && part !== '') {
      resolved.push(part);
    } else if (part === '' && resolved.length === 0) {
      resolved.push(''); // preserve leading slash
    }
  }
  absolutePath = resolved.join('/');
  if (!absolutePath.startsWith('/')) absolutePath = '/' + absolutePath;

  if (isTauri()) {
    // Tauri's asset protocol handles fully-encoded paths correctly.
    // encodeURIComponent encodes / as %2F which Tauri decodes back.
    // The ?v= query busts the webview image cache (see bustImageCache above);
    // the asset protocol resolves by URI path only, so the file lookup is
    // unaffected.
    return `asset://localhost/${encodeURIComponent(absolutePath)}?v=${imageCacheVersion}`;
  }

  return `file://${absolutePath}`;
}

// ============================================================================
// Tauri API Types
// ============================================================================

export interface ProjectInfo {
  name: string;
  path: string;
  title: string;
  created: string;
  modified: string;
  photo_count: number;
  page_count: number;
}

export interface PhotoInfo {
  id: string;
  path: string;
  filename: string;
  width: number;
  height: number;
  aspect_ratio: number;
  metadata?: PhotoMetadata;
}

export interface PhotoMetadata {
  date_taken?: string;
  camera?: string;
  lens?: string;
  focal_length?: number;
  aperture?: number;
  iso?: number;
  shutter_speed?: string;
  gps_latitude?: number;
  gps_longitude?: number;
}

export interface PhotoImportResult {
  collection_name: string;
  collection_path: string;
  imported: number;
  skipped: number;
  errors: string[];
  photos: PhotoInfo[];
}

export interface SyncStatus {
  is_repo: boolean;
  has_remote: boolean;
  remote_url?: string;
  branch: string;
  ahead: number;
  behind: number;
  has_changes: boolean;
  changed_files: string[];
}

export interface SyncLogEntry {
  hash: string;
  message: string;
  author: string;
  date: string;
}

export interface FileDialogResult {
  path?: string;
  cancelled: boolean;
}

export interface ExportResult {
  success: boolean;
  output_path: string;
  message: string;
  cover_path?: string;
  warnings?: string[];
}

// ============================================================================
// Tauri Invoke Wrapper
// ============================================================================

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri()) {
    const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
    return tauriInvoke<T>(command, args);
  }
  throw new Error(`Command '${command}' is only available in Tauri desktop app`);
}

// ============================================================================
// Project Commands
// ============================================================================

export const project = {
  async create(args: {
    name: string;
    directory: string;
    page_width: number;
    page_height: number;
    bleed: number;
    facing_pages: boolean;
    binding: string;
    author?: string;
  }): Promise<ProjectInfo> {
    return invoke<ProjectInfo>('create_project', { args });
  },

  async load(path: string): Promise<Record<string, unknown>> {
    return invoke<Record<string, unknown>>('load_project', { path });
  },

  async save(path: string, document: Record<string, unknown>): Promise<void> {
    await invoke<void>('save_project', { path, document });
    lastOwnSaveAt = Date.now();
  },

  async list(directory: string): Promise<ProjectInfo[]> {
    return invoke<ProjectInfo[]>('list_projects', { directory });
  },

  /** Start watching photobook.json for external changes (Tauri only). */
  async watch(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke<void>('watch_project', { path });
  },
};

// ============================================================================
// External Change Detection (auto-refresh banner)
// ============================================================================

let lastOwnSaveAt = 0;

/** True if this app saved the project itself within the last `ms` ms —
 *  used to ignore watcher events triggered by our own saves. */
export function isRecentOwnSave(ms = 2000): boolean {
  return Date.now() - lastOwnSaveAt < ms;
}

/** Forward a frontend diagnostic message to the Rust terminal (Tauri only). */
export function logFrontend(level: 'error' | 'warn' | 'info', message: string): void {
  if (!isTauri()) {
    console[level](message);
    return;
  }
  invoke<void>('log_frontend', { level, message }).catch(() => {});
}

/**
 * Set the native window title (Tauri only; no-op in browser mode).
 * The title bar shows the open project name, or stays empty when no
 * project is open — the app name lives in the macOS menu bar instead.
 */
export async function setWindowTitle(title: string): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTitle(title);
  } catch {
    /* ignore */
  }
}

/**
 * Subscribe to external photobook.json changes (Tauri only).
 * Returns a promise of the unlisten function, or null in browser mode.
 */
export function onProjectChanged(callback: (filePath: string) => void): Promise<() => void> | null {
  if (!isTauri()) return null;
  return import('@tauri-apps/api/event').then(({ listen }) =>
    listen<string>('project-changed', (event) => callback(event.payload)),
  );
}

// ============================================================================
// Photo Commands
// ============================================================================

export const photos = {
  async import(args: {
    source_dir: string;
    project_root: string;
    collection_name?: string;
    recursive: boolean;
    generate_thumbnails: boolean;
  }): Promise<PhotoImportResult[]> {
    return invoke<PhotoImportResult[]>('import_photos', { args });
  },

  async getMetadata(path: string): Promise<PhotoInfo> {
    return invoke<PhotoInfo>('get_photo_metadata', { path });
  },

  async generateThumbnail(sourcePath: string, outputDir: string, size?: number): Promise<string> {
    return invoke<string>('generate_thumbnail', {
      sourcePath,
      outputDir,
      size,
    });
  },

  async generateThumbnailsBatch(
    photoPaths: string[],
    outputDir: string,
    size?: number,
  ): Promise<{ success: string[]; errors: string[] }> {
    return invoke<{ success: string[]; errors: string[] }>('generate_thumbnails_batch', {
      args: { photos: photoPaths, output_dir: outputDir, size },
    });
  },
};

// ============================================================================
// Export Commands
// ============================================================================

export const export_ = {
  async pdf(args: {
    project_path: string;
    output_path?: string;
    include_bleed: boolean;
    crop_marks: boolean;
    quality?: string;
    spreads?: boolean;
  }): Promise<ExportResult> {
    return invoke<ExportResult>('export_pdf', { args });
  },

  async idml(args: {
    project_path: string;
    output_path?: string;
    include_bleed: boolean;
    crop_marks: boolean;
  }): Promise<ExportResult> {
    return invoke<ExportResult>('export_idml', { args });
  },

  async html(args: { project_path: string; output_path?: string }): Promise<ExportResult> {
    return invoke<ExportResult>('export_html', { args });
  },
};

// ============================================================================
// Sync Commands (Git-based)
// ============================================================================

export const sync = {
  async init(
    projectPath: string,
    remoteUrl?: string,
  ): Promise<{ success: boolean; message: string }> {
    return invoke<{ success: boolean; message: string }>('sync_init', {
      args: { project_path: projectPath, remote_url: remoteUrl },
    });
  },

  async status(projectPath: string): Promise<SyncStatus> {
    return invoke<SyncStatus>('sync_status', { projectPath });
  },

  async push(
    projectPath: string,
    message?: string,
  ): Promise<{ success: boolean; message: string }> {
    return invoke<{ success: boolean; message: string }>('sync_push', {
      args: { project_path: projectPath, message },
    });
  },

  async pull(projectPath: string): Promise<{ success: boolean; message: string }> {
    return invoke<{ success: boolean; message: string }>('sync_pull', { projectPath });
  },

  async log(projectPath: string, limit?: number): Promise<SyncLogEntry[]> {
    return invoke<SyncLogEntry[]>('sync_log', { projectPath, limit });
  },
};

// ============================================================================
// Dialog Commands
// ============================================================================

export const dialog = {
  async openFolder(title?: string, defaultPath?: string): Promise<FileDialogResult> {
    return invoke<FileDialogResult>('open_folder_dialog', { title, defaultPath });
  },

  async openFile(args: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
    multiple?: boolean;
  }): Promise<FileDialogResult> {
    return invoke<FileDialogResult>('open_file_dialog', { args });
  },

  async saveFile(args: {
    title?: string;
    defaultPath?: string;
    defaultName?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<FileDialogResult> {
    return invoke<FileDialogResult>('save_file_dialog', { args });
  },
};

// ============================================================================
// File System (Tauri fs plugin)
// ============================================================================

export const fs = {
  async readTextFile(path: string): Promise<string> {
    if (isTauri()) {
      const { readTextFile } = await import('@tauri-apps/plugin-fs');
      return readTextFile(path);
    }
    // Browser fallback: fetch from URL
    const response = await fetch(path);
    return response.text();
  },

  async writeTextFile(path: string, content: string): Promise<void> {
    if (isTauri()) {
      const { writeTextFile } = await import('@tauri-apps/plugin-fs');
      return writeTextFile(path, content);
    }
    throw new Error('writeTextFile is only available in Tauri');
  },

  async exists(path: string): Promise<boolean> {
    if (isTauri()) {
      const { exists } = await import('@tauri-apps/plugin-fs');
      return exists(path);
    }
    try {
      const response = await fetch(path, { method: 'HEAD' });
      return response.ok;
    } catch {
      return false;
    }
  },
};
