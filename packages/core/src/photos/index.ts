import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp, { type Metadata as SharpMetadata } from 'sharp';
import type { Photo, Collection, PhotoMetadata, PhotobookDocument } from '@photobook/types';
import { createCollection, addPhotoToCollection } from '../document/index.js';

const execFilePromise = promisify(execFile);

/**
 * Convert a HEIC/HEIF to a baked-orientation JPEG inside the project's
 * photos/ dir. Newer HEIC compressions decode in neither WKWebView nor
 * sharp, so importing them raw leaves unrenderable photos. macOS sips
 * (ImageIO) does the decode; sharp bakes the EXIF orientation into pixels.
 * Returns the converted file path, or null when conversion is unavailable.
 */
async function convertHeicToJpeg(
  filePath: string,
  projectRoot: string,
  outName: string,
): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  const photosDir = path.join(projectRoot, 'photos');
  await fs.promises.mkdir(photosDir, { recursive: true });
  const outPath = path.join(photosDir, outName);
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'photobook-heic-'));
  const tmpJpg = path.join(tmpDir, 'converted.jpg');
  await execFilePromise('sips', ['-s', 'format', 'jpeg', filePath, '--out', tmpJpg]);
  await sharp(tmpJpg).rotate().jpeg({ quality: 92 }).toFile(outPath);
  return outPath;
}

// ============================================================================
// Photo Import
// ============================================================================

export interface ImportOptions {
  /** Root directory to import from */
  sourceDir: string;
  /** Project root (for relative paths) */
  projectRoot: string;
  /** Collection name (default: folder name) */
  collectionName?: string;
  /** Recursively scan subdirectories */
  recursive?: boolean;
  /** File extensions to include */
  extensions?: string[];
  /** Extract EXIF metadata */
  extractMetadata?: boolean;
  /** Generate thumbnails */
  generateThumbnails?: boolean;
  /** Thumbnail output directory */
  thumbnailDir?: string;
}

export interface ImportResult {
  collection: Collection;
  imported: number;
  skipped: number;
  errors: { file: string; error: string }[];
}

const DEFAULT_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.tiff', '.tif', '.webp', '.heic', '.heif'];

/**
 * Import photos from a directory, preserving subfolder structure as collections.
 */
export async function importPhotos(options: ImportOptions): Promise<ImportResult[]> {
  const {
    sourceDir,
    projectRoot: _projectRoot,
    recursive = true,
    extensions = DEFAULT_EXTENSIONS,
    extractMetadata: _extractMetadata,
    generateThumbnails: _generateThumbnails,
    thumbnailDir: _thumbnailDir,
  } = options;

  const results: ImportResult[] = [];
  const extSet = new Set(extensions.map((e) => e.toLowerCase()));

  // Determine if source is a single folder or has subfolders
  const entries = await fs.promises.readdir(sourceDir, { withFileTypes: true });
  const hasSubfolders = entries.some((e) => e.isDirectory());
  const hasImages = entries.some(
    (e) => e.isFile() && extSet.has(path.extname(e.name).toLowerCase()),
  );

  if (hasSubfolders && recursive) {
    // Import each subfolder as a separate collection
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const subDir = path.join(sourceDir, entry.name);
        const result = await importSingleFolder({
          ...options,
          sourceDir: subDir,
          collectionName: entry.name,
          recursive: false,
        });
        results.push(result);
      }
    }

    // Also import any images in the root folder
    if (hasImages) {
      const rootResult = await importSingleFolder({
        ...options,
        collectionName: options.collectionName ?? path.basename(sourceDir),
        recursive: false,
      });
      if (rootResult.imported > 0) {
        results.unshift(rootResult);
      }
    }
  } else {
    // Single folder import
    const result = await importSingleFolder(options);
    results.push(result);
  }

  return results;
}

async function importSingleFolder(options: ImportOptions): Promise<ImportResult> {
  const {
    sourceDir,
    projectRoot,
    collectionName,
    extensions = DEFAULT_EXTENSIONS,
    extractMetadata = true,
    generateThumbnails: genThumbnails = false,
    thumbnailDir,
  } = options;

  const extSet = new Set(extensions.map((e) => e.toLowerCase()));
  const name = collectionName ?? path.basename(sourceDir);
  const relativeDir = path.relative(projectRoot, sourceDir);

  const collection = createCollection(name, relativeDir);
  const result: ImportResult = {
    collection,
    imported: 0,
    skipped: 0,
    errors: [],
  };

  const entries = await fs.promises.readdir(sourceDir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isFile()) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!extSet.has(ext)) {
      result.skipped++;
      continue;
    }

    const filePath = path.join(sourceDir, entry.name);
    let relativePath = path.relative(projectRoot, filePath);
    let effectiveName = entry.name;
    let effectiveFilePath = filePath;

    // HEIC/HEIF: convert to JPEG — newer compressions are undecodable in
    // both WKWebView and sharp, which would leave broken photos.
    if (ext === '.heic' || ext === '.heif') {
      const outName = entry.name.replace(/\.(heic|heif)$/i, '.jpg');
      const converted = await convertHeicToJpeg(filePath, projectRoot, outName).catch(() => null);
      if (converted) {
        effectiveFilePath = converted;
        effectiveName = outName;
        relativePath = path.relative(projectRoot, converted);
      } else {
        result.errors.push({
          file: entry.name,
          error: 'HEIC conversion unavailable on this platform',
        });
        continue;
      }
    }

    try {
      // Get image dimensions
      const metadata = await sharp(effectiveFilePath).metadata();
      let width = metadata.width ?? 0;
      let height = metadata.height ?? 0;

      // EXIF orientations 5-8 rotate the image by 90°/270° — the display
      // dimensions are swapped relative to the raw pixels. Browsers apply
      // EXIF orientation automatically when rendering <img>, so the stored
      // metadata must match the displayed orientation or all crop geometry
      // (cover fit, smart positioning) is computed against the wrong shape.
      const orientation = metadata.orientation ?? 1;
      if (orientation >= 5 && orientation <= 8) {
        [width, height] = [height, width];
      }

      if (width === 0 || height === 0) {
        result.errors.push({ file: entry.name, error: 'Could not read image dimensions' });
        continue;
      }

      // Extract EXIF if requested
      let photoMetadata: PhotoMetadata | undefined;
      if (extractMetadata && metadata.exif) {
        photoMetadata = extractExifMetadata(metadata);
      }

      // Generate thumbnail if requested
      if (genThumbnails && thumbnailDir) {
        await generateThumbnail(effectiveFilePath, thumbnailDir, effectiveName);
      }

      // Add photo to collection
      addPhotoToCollection(collection, {
        path: relativePath,
        filename: effectiveName,
        width,
        height,
        aspectRatio: width / height,
        metadata: photoMetadata,
      });

      result.imported++;
    } catch (error) {
      result.errors.push({
        file: entry.name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}

// ============================================================================
// EXIF Metadata Extraction
// ============================================================================

function extractExifMetadata(metadata: SharpMetadata): PhotoMetadata | undefined {
  const exif = metadata.exif;
  if (!exif) return undefined;

  // Parse EXIF buffer (simplified — sharp gives raw buffer)
  // In production, use a dedicated EXIF parser like exifr
  const result: PhotoMetadata = {};

  // These would be extracted from the EXIF buffer
  // For now, return basic structure
  if (metadata.width && metadata.height) {
    // Basic info available
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

// ============================================================================
// Thumbnail Generation
// ============================================================================

export async function generateThumbnail(
  sourcePath: string,
  outputDir: string,
  filename: string,
  size: number = 400,
): Promise<string> {
  await fs.promises.mkdir(outputDir, { recursive: true });

  const ext = path.extname(filename);
  const basename = path.basename(filename, ext);
  const outputPath = path.join(outputDir, `${basename}_thumb${ext}`);

  await sharp(sourcePath)
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toFile(outputPath);

  return outputPath;
}

export async function generateThumbnails(
  photos: Photo[],
  projectRoot: string,
  thumbnailDir: string,
  size: number = 400,
): Promise<void> {
  await fs.promises.mkdir(thumbnailDir, { recursive: true });

  for (const photo of photos) {
    const sourcePath = path.join(projectRoot, photo.path);
    try {
      await generateThumbnail(sourcePath, thumbnailDir, photo.filename, size);
    } catch (error) {
      console.error(`Failed to generate thumbnail for ${photo.filename}:`, error);
    }
  }
}

// ============================================================================
// Photo Utilities
// ============================================================================

/**
 * Scan a project's photo directories and return all photos with their status.
 */
export async function scanProjectPhotos(
  projectRoot: string,
  collections: Collection[],
): Promise<Map<string, 'ok' | 'missing' | 'moved'>> {
  const status = new Map<string, 'ok' | 'missing' | 'moved'>();

  for (const collection of collections) {
    for (const photo of collection.photos) {
      const fullPath = path.join(projectRoot, photo.path);
      try {
        await fs.promises.access(fullPath, fs.constants.F_OK);
        status.set(photo.id, 'ok');
      } catch {
        status.set(photo.id, 'missing');
      }
    }
  }

  return status;
}

/**
 * Copy photos into the project's Links/ folder for IDML portability.
 */
export async function copyPhotosToLinks(
  projectRoot: string,
  collections: Collection[],
): Promise<{ copied: number; errors: string[] }> {
  const linksDir = path.join(projectRoot, 'Links');
  await fs.promises.mkdir(linksDir, { recursive: true });

  let copied = 0;
  const errors: string[] = [];

  for (const collection of collections) {
    for (const photo of collection.photos) {
      const sourcePath = path.join(projectRoot, photo.path);
      const destPath = path.join(linksDir, photo.filename);

      try {
        await fs.promises.copyFile(sourcePath, destPath);
        copied++;
      } catch (error) {
        errors.push(`${photo.filename}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return { copied, errors };
}

/**
 * Get photo statistics for a document.
 */
export function getPhotoStats(collections: Collection[]): {
  total: number;
  used: number;
  unused: number;
  byCollection: { name: string; total: number; used: number }[];
} {
  let total = 0;
  let used = 0;
  const byCollection: { name: string; total: number; used: number }[] = [];

  for (const collection of collections) {
    const collectionTotal = collection.photos.length;
    const collectionUsed = collection.photos.filter((p) => p.placements.length > 0).length;
    total += collectionTotal;
    used += collectionUsed;
    byCollection.push({
      name: collection.name,
      total: collectionTotal,
      used: collectionUsed,
    });
  }

  return {
    total,
    used,
    unused: total - used,
    byCollection,
  };
}

// ============================================================================
// EXIF Orientation Repair
// ============================================================================

export interface OrientationFixResult {
  checked: number;
  fixed: number;
  errors: string[];
}

/**
 * Repair stored photo dimensions for EXIF-rotated images (orientation 5-8).
 * Older imports stored the raw pixel dimensions; browsers display these
 * photos rotated, so width/height (and aspectRatio) must be swapped to match
 * the displayed orientation. Only photos whose stored dims still equal the
 * raw pixel dims are changed — already-correct photos are left untouched.
 */
export async function fixPhotoOrientations(
  doc: PhotobookDocument,
  projectRoot: string,
): Promise<OrientationFixResult> {
  const result: OrientationFixResult = { checked: 0, fixed: 0, errors: [] };

  for (const collection of doc.collections) {
    for (const photo of collection.photos) {
      result.checked++;
      try {
        const abs = path.resolve(projectRoot, photo.path);
        const metadata = await sharp(abs).metadata();
        const orientation = metadata.orientation ?? 1;
        const rawW = metadata.width ?? 0;
        const rawH = metadata.height ?? 0;
        if (orientation >= 5 && orientation <= 8 && photo.width === rawW && photo.height === rawH) {
          photo.width = rawH;
          photo.height = rawW;
          photo.aspectRatio = rawH / rawW;
          result.fixed++;
        }
      } catch (e) {
        result.errors.push(`${photo.filename}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  return result;
}

// ============================================================================
// Preview Images
// ============================================================================

/**
 * Generate downscaled preview JPEGs for all photos (max dimension 2048px).
 * The editor displays previews instead of full-resolution images — full-res
 * decodes (12-50MP each) exhaust WKWebView's image cache and cause images
 * to flicker in and out of visibility. Export always uses the full-res path.
 * Sets photo.previewPath on success. Returns stats.
 */
export async function generatePreviews(
  projectPath: string,
  doc: PhotobookDocument,
  options: { maxDim?: number; quality?: number } = {},
): Promise<{ generated: number; failed: number; errors: string[] }> {
  const maxDim = options.maxDim ?? 2048;
  const quality = options.quality ?? 82;
  const previewsDir = path.join(projectPath, 'previews');
  await fs.promises.mkdir(previewsDir, { recursive: true });

  let generated = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const collection of doc.collections ?? []) {
    for (const photo of collection.photos ?? []) {
      const absPath = path.isAbsolute(photo.path)
        ? photo.path
        : path.resolve(projectPath, photo.path);
      if (!fs.existsSync(absPath)) {
        failed++;
        errors.push(`Missing source: ${photo.filename}`);
        continue;
      }
      // Stable, filesystem-safe preview name
      const outName = `${photo.id}.jpg`;
      const outPath = path.join(previewsDir, outName);
      try {
        let src: string = absPath;
        if (/\.(heic|heif)$/i.test(absPath)) {
          const converted = await convertHeicToJpeg(
            absPath,
            projectPath,
            `${photo.id}-src.jpg`,
          ).catch(() => null);
          if (!converted) throw new Error('HEIC conversion unavailable');
          src = converted;
        }
        await sharp(src)
          .rotate()
          .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality })
          .toFile(outPath);
        photo.previewPath = path.relative(projectPath, outPath);
        generated++;
      } catch (e) {
        failed++;
        errors.push(`${photo.filename}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return { generated, failed, errors };
}
