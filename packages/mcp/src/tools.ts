import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
  createDocument,
  PAGE_PRESETS,
  importPhotos,
  applyLayout,
  autoLayout,
  listTemplates,
  getTemplate,
  validateDocument,
  saveProject,
  loadProject,
  isProject,
  initProject,
  exportHTML,
  getPhotoStats,
  loadAllSkills,
  loadPreferences,
  ensurePhotobookHome,
  buildAgentContext,
  deletePages,
  movePageFrames,
  countContentPages,
  formatPlacements,
  moveSpread,
  insertSpread,
  fillSpread,
  fixPhotoOrientations,
  exportPdf,
  effectivePrintDpi,
  generatePreviews,
  auditDocument,
  formatAuditReport,
  parseLocationMapping,
  buildSpreadViewData,
  photoToDataUri,
} from '@photobook/core';

import { listPrintServices, estimateCost } from '@photobook/print';
import type { PhotobookDocument } from '@photobook/types';

/** MCP Apps UI resource URI for the spread viewer card (served by resources.ts) */
export const SPREAD_VIEWER_RESOURCE_URI = 'ui://photobook/spread-viewer';

// Shared state (set by index.ts)
export interface McpContext {
  getProjectPath: () => string | null;
  getDocument: () => PhotobookDocument | null;
  setProject: (path: string, doc: PhotobookDocument) => void;
}

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function jsonResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true };
}

export function registerTools(server: McpServer, ctx: McpContext) {
  async function ensureProject(): Promise<{ path: string; doc: PhotobookDocument }> {
    const p = ctx.getProjectPath();
    const d = ctx.getDocument();
    if (!p || !d) {
      const cwd = process.cwd();
      if (await isProject(cwd)) {
        const doc = await loadProject(cwd);
        ctx.setProject(cwd, doc);
        return { path: cwd, doc };
      }
      throw new Error(
        'No project open. Use photobook_create_project or photobook_open_project first.',
      );
    }
    return { path: p, doc: d };
  }

  async function persist(): Promise<void> {
    const p = ctx.getProjectPath();
    const d = ctx.getDocument();
    if (p && d) await saveProject(p, d);
  }

  // ── Project Management ──

  server.registerTool(
    'photobook_create_project',
    {
      title: 'Create Photobook Project',
      description:
        'Create a new photobook project with page size, binding, and metadata. Every book includes a mandatory wrap-around cover (back cover + spine + front cover); cover panels are not counted toward the page count.',
      inputSchema: {
        name: z.string().describe('Project name'),
        directory: z.string().optional().describe('Parent directory (default: cwd)'),
        size: z
          .string()
          .optional()
          .describe(`Page size: ${Object.keys(PAGE_PRESETS).join(', ')} (default: 30x30cm)`),
        author: z.string().optional().describe('Author name'),
        binding: z
          .enum(['perfect', 'layflat', 'spiral', 'saddle'])
          .optional()
          .describe('Binding (default: layflat)'),
        facingPages: z.boolean().optional().describe('Facing pages/spreads (default: true)'),
      },
    },
    async ({ name, directory, size, author, binding, facingPages }) => {
      try {
        const dir = directory ?? process.cwd();
        const projectDir = path.resolve(dir, name);
        if (await isProject(projectDir)) return errorResult(`Already a project: ${projectDir}`);

        const preset = PAGE_PRESETS[size ?? '30x30cm'];
        if (!preset)
          return errorResult(
            `Unknown size: ${size}. Available: ${Object.keys(PAGE_PRESETS).join(', ')}`,
          );

        const doc = createDocument({
          title: name,
          author,
          pageWidth: preset.width,
          pageHeight: preset.height,
          facingPages: facingPages ?? true,
          binding: binding ?? 'layflat',
        });
        await initProject(projectDir, doc);
        ctx.setProject(projectDir, doc);

        return textResult(
          `Created "${name}" at ${projectDir}\nSize: ${preset.name}\nIncluded: wrap-around cover (back + spine + front)\nNext: photobook_import_photos`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_open_project',
    {
      title: 'Open Photobook Project',
      description: 'Open an existing photobook project by path.',
      inputSchema: { path: z.string().describe('Path to project directory') },
    },
    async ({ path: projectPath }) => {
      try {
        const resolved = path.resolve(projectPath);
        if (!(await isProject(resolved))) return errorResult(`Not a project: ${resolved}`);
        const doc = await loadProject(resolved);
        ctx.setProject(resolved, doc);
        const stats = getPhotoStats(doc.collections);
        const pages = countContentPages(doc);
        return textResult(
          `Opened "${doc.meta.title}"\nPhotos: ${stats.total} (${stats.used} placed)\nCollections: ${doc.collections.length}\nPages: ${pages}${doc.hasCover ? ' (+ wrap-around cover)' : ''}`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_get_status',
    {
      title: 'Get Project Status',
      description: 'Get detailed status: photos, collections, pages, validation.',
      inputSchema: {},
    },
    async () => {
      try {
        const { doc } = await ensureProject();
        const stats = getPhotoStats(doc.collections);
        const validation = validateDocument(doc);
        const pages = countContentPages(doc);
        const lines = [
          `📖 ${doc.meta.title}`,
          `📐 ${(doc.page.width * 0.3528).toFixed(0)}×${(doc.page.height * 0.3528).toFixed(0)} mm, ${doc.page.binding}`,
          ``,
          `📁 Collections:`,
          ...stats.byCollection.map((c) => {
            const pct = c.total > 0 ? Math.round((c.used / c.total) * 100) : 0;
            return `   ${c.name}: ${c.used}/${c.total} (${pct}%)`;
          }),
          ``,
          `📊 ${stats.total} photos, ${stats.used} placed, ${stats.unused} unused`,
          `📄 ${pages} pages in ${doc.spreads.length} spreads${doc.hasCover ? ' (+ wrap-around cover)' : ''}`,
          validation.valid ? `✅ Valid` : `❌ ${validation.errors.length} errors`,
        ];
        if (validation.warnings.length > 0) {
          lines.push(`⚠️ ${validation.warnings.length} warnings`);
          validation.warnings.forEach((w) => lines.push(`   ${w.message}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Cover & Page Management ──
  // Note: the wrap-around cover is mandatory — every project has one
  // (created by default, migrated on load), so there is no set_cover tool.

  server.registerTool(
    'photobook_delete_pages',
    {
      title: 'Delete Pages',
      description:
        "Delete content pages by page number (e.g. [1, 2]). Spreads that become empty are removed, remaining pages are renumbered from 1, photo placements are updated, and the spine width is recalculated. Cover panels are never deleted. To remove a page's content but keep the design elsewhere, move its frames first with photobook_move_page_frames.",
      inputSchema: {
        pages: z.array(z.number()).min(1).describe('Content page numbers to delete, e.g. [1, 2]'),
      },
    },
    async ({ pages }) => {
      try {
        const { doc } = await ensureProject();
        const result = deletePages(doc, pages);
        await persist();
        return textResult(
          `✅ Deleted pages: ${result.deleted.join(', ') || '(none found)'}\n📄 ${result.remaining} content pages remaining`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_move_page_frames',
    {
      title: 'Move Page Frames',
      description:
        'Move all frames (photos, text) from a content page to another content page or to a cover panel. Use this to transfer a pseudo-cover page\'s design onto the real cover before deleting the page. Target: "front-cover", "back-cover", "spine", or a content page number. Frame positions transfer unchanged; photo placements are updated.',
      inputSchema: {
        fromPage: z.number().describe('Content page number to move frames from'),
        to: z
          .union([z.enum(['front-cover', 'back-cover', 'spine']), z.number()])
          .describe('Target: cover panel name or content page number'),
      },
    },
    async ({ fromPage, to }) => {
      try {
        const { doc } = await ensureProject();
        const result = movePageFrames(doc, fromPage, to);
        await persist();
        const targetLabel = typeof to === 'number' ? `page ${to}` : to;
        return textResult(
          `✅ Moved ${result.moved} frame(s) from page ${result.fromPage} to ${targetLabel}`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_move_spread',
    {
      title: 'Move Spread',
      description:
        'Move a content spread to a new position in the book. Indices are absolute spread positions as shown in the UI sidebar (the cover spread is index 0 when present). The cover is pinned at 0 and cannot be moved; content spreads cannot be moved above it. Pages are renumbered and photo placements updated afterwards.',
      inputSchema: {
        from: z.number().describe('Current absolute spread index'),
        to: z.number().describe('Target absolute spread index'),
      },
    },
    async ({ from, to }) => {
      try {
        const { doc } = await ensureProject();
        const result = moveSpread(doc, from, to);
        await persist();
        return textResult(
          result.moved
            ? `✅ Moved spread from index ${result.from} to ${result.to}\n📄 ${countContentPages(doc)} content pages`
            : `ℹ️ Spread already at index ${to}`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_insert_spread',
    {
      title: 'Insert Spread',
      description:
        'Insert a new empty content spread at an absolute index (as shown in the UI sidebar; the cover is index 0 when present). Use photobook_fill_spread afterwards to place photos on it. Pages are renumbered afterwards.',
      inputSchema: {
        at: z.number().describe('Absolute spread index to insert at'),
        pages: z.number().optional().describe('Pages per spread (default: 2 for facing pages)'),
      },
    },
    async ({ at, pages }) => {
      try {
        const { doc } = await ensureProject();
        const result = insertSpread(doc, at, pages);
        await persist();
        return textResult(
          `✅ Inserted empty spread at index ${result.index} (pages ${result.pageNumbers.join(', ')})\n📄 ${countContentPages(doc)} content pages`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_fill_spread',
    {
      title: 'Fill Spread',
      description:
        "Fill the pages of an existing content spread with unused photos from a collection using a layout template. Spread-level templates (category 'spread') define per-page geometry so facing pages are designed as one unit. Placement is orientation-aware (portrait photos get portrait slots) and DPI-guarded: photos that would print below minDpi are skipped, never placed blurry. Use photobook_list_templates for template IDs. Only unused photos are placed; placements are tracked.",
      inputSchema: {
        spread: z.number().describe('Absolute spread index to fill'),
        collection: z
          .string()
          .optional()
          .describe('Collection name filter (case-insensitive substring)'),
        template: z
          .string()
          .describe('Layout template ID, e.g. grid-2x2-spaced or spread-hero-stack'),
        maxPhotos: z.number().optional().describe('Maximum photos to place'),
        mirror: z
          .boolean()
          .optional()
          .describe(
            'Mirror horizontally (default: false). For spread templates this SWAPS the page sides; for page templates it mirrors within the page',
          ),
        mirrorY: z
          .boolean()
          .optional()
          .describe(
            'Flip vertically within each page (default: false); composes with mirror for 180° rotation',
          ),
        gapSize: z
          .enum(['small', 'medium', 'large'])
          .optional()
          .describe(
            "Gap size preset (default: 'medium'). 'small' tightens gaps between photos, 'large' adds breathing room",
          ),
        maxCrop: z
          .number()
          .optional()
          .describe(
            'Maximum fill-crop per placement as a fraction (default: 0 = disabled; e.g. 0.08 for strict flows)',
          ),
        minDpi: z
          .number()
          .optional()
          .describe(
            'Minimum effective print dpi per placement (default: 300; 0 disables the guard)',
          ),
      },
    },
    async ({
      spread,
      collection,
      template,
      maxPhotos,
      mirror,
      mirrorY,
      gapSize,
      minDpi,
      maxCrop,
    }) => {
      try {
        const { doc } = await ensureProject();
        let photos = doc.collections.flatMap((c) => c.photos);
        if (collection) {
          photos = doc.collections
            .filter((c) => c.name.toLowerCase().includes(collection.toLowerCase()))
            .flatMap((c) => c.photos);
          if (photos.length === 0) return errorResult(`No collection matching "${collection}"`);
        }
        const result = fillSpread(doc, spread, photos, {
          templateId: template,
          maxPhotos,
          mirror,
          mirrorY,
          gapSize,
          minDpi,
          maxCrop,
        });
        await persist();
        const lines = [
          `✅ Placed ${result.photosPlaced} photo(s) on spread ${spread} (template: ${template})`,
        ];
        if (result.photosSkipped > 0) lines.push(`ℹ️ ${result.photosSkipped} photo(s) did not fit`);
        if (result.warnings && result.warnings.length > 0) {
          lines.push(`⚠️ ${result.warnings.length} resolution warning(s):`);
          result.warnings.forEach((w) => lines.push(`   ${w}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_fix_orientations',
    {
      title: 'Fix Photo Orientations',
      description:
        'Repair stored dimensions for EXIF-rotated photos (orientation 5-8, common for phone photos). Older imports stored raw pixel dimensions while browsers display these photos rotated, which breaks crop geometry. Swaps width/height/aspectRatio where needed. Run after importing photos from phones.',
      inputSchema: {},
    },
    async () => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        const result = await fixPhotoOrientations(doc, projectPath);
        if (result.fixed > 0) await persist();
        const lines = [`🔍 Checked ${result.checked} photos, fixed ${result.fixed}`];
        if (result.errors.length > 0) {
          lines.push(`⚠️ ${result.errors.length} error(s):`);
          result.errors.slice(0, 5).forEach((e) => lines.push(`   ${e}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Photo Management ──

  server.registerTool(
    'photobook_import_photos',
    {
      title: 'Import Photos',
      description: 'Import photos from a folder. Subfolders become separate collections.',
      inputSchema: {
        folder: z.string().describe('Path to photo folder'),
        collection: z.string().optional().describe('Collection name (default: folder name)'),
        recursive: z
          .boolean()
          .optional()
          .describe('Scan subfolders as collections (default: true)'),
      },
    },
    async ({ folder, collection, recursive }) => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        const sourceDir = path.resolve(folder);
        if (!fs.existsSync(sourceDir)) return errorResult(`Not found: ${sourceDir}`);

        const results = await importPhotos({
          sourceDir,
          projectRoot: projectPath,
          collectionName: collection,
          recursive: recursive ?? true,
          extractMetadata: true,
        });

        let total = 0;
        const lines: string[] = [];
        for (const r of results) {
          if (r.imported > 0) {
            doc.collections.push(r.collection);
            total += r.imported;
            lines.push(`  📁 ${r.collection.name}: ${r.imported} photos`);
          }
        }
        await persist();
        return textResult(`Imported ${total} photos:\n${lines.join('\n')}`);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_list_photos',
    {
      title: 'List Photos',
      description: 'List photos with usage status and page locations.',
      inputSchema: {
        filter: z.enum(['all', 'used', 'unused']).optional().describe('Filter (default: all)'),
        collection: z.string().optional().describe('Filter by collection name'),
        limit: z.number().optional().describe('Max results (default: 50)'),
      },
    },
    async ({ filter, collection, limit }) => {
      try {
        const { doc } = await ensureProject();
        const max = limit ?? 50;
        const lines: string[] = [];
        let count = 0;

        for (const col of doc.collections) {
          if (collection && !col.name.toLowerCase().includes(collection.toLowerCase())) continue;
          const photos = col.photos.filter((p) => {
            if (filter === 'used') return p.placements.length > 0;
            if (filter === 'unused') return p.placements.length === 0;
            return true;
          });
          if (photos.length === 0) continue;
          lines.push(`\n📁 ${col.name} (${photos.length}):`);
          for (const photo of photos) {
            if (count >= max) {
              lines.push(`   ... more`);
              break;
            }
            count++;
            const status =
              photo.placements.length > 0
                ? `✅ ${formatPlacements(photo.placements)}`
                : `⬜ unused`;
            lines.push(`   ${status} ${photo.filename} (${photo.width}×${photo.height})`);
          }
        }
        if (lines.length === 0) return textResult('No photos match.');
        const stats = getPhotoStats(doc.collections);
        lines.push(`\n📊 ${stats.total} total, ${stats.used} placed, ${stats.unused} unused`);
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Layout ──

  server.registerTool(
    'photobook_list_templates',
    {
      title: 'List Layout Templates',
      description:
        'List available layout templates. Spread-level templates (category "spread") define per-page geometry for both facing pages and are mirrorable.',
      inputSchema: {
        category: z
          .enum(['grid', 'editorial', 'component', 'spread'])
          .optional()
          .describe('Filter by category'),
      },
    },
    async ({ category }) => {
      const templates = category ? listTemplates(category) : listTemplates();
      const lines = templates.map((t) => {
        const kind = t.pages
          ? `spread: ${t.pages.map((p) => p.filter((f) => f.type === 'image').length).join('+')} photos`
          : `${t.photoCount} photos/page`;
        return `  ${t.id.padEnd(28)} [${t.category}] ${t.name} (${kind}) — ${t.description}`;
      });
      return textResult(`Templates:\n${lines.join('\n')}`);
    },
  );

  server.registerTool(
    'photobook_apply_layout',
    {
      title: 'Apply Layout',
      description: 'Apply a layout template to place photos on pages.',
      inputSchema: {
        template: z.string().describe('Template ID'),
        collection: z.string().optional().describe('Only this collection'),
        includeUsed: z.boolean().optional().describe('Include placed photos (default: false)'),
        mirror: z
          .boolean()
          .optional()
          .describe('Mirror the template horizontally within the page (default: false)'),
        mirrorY: z
          .boolean()
          .optional()
          .describe('Flip the template vertically within the page (default: false)'),
        gapSize: z
          .enum(['small', 'medium', 'large'])
          .optional()
          .describe(
            "Gap size preset (default: 'medium'). 'small' tightens gaps, 'large' adds breathing room",
          ),
        maxCrop: z
          .number()
          .optional()
          .describe('Maximum fill-crop per placement as a fraction (default: 0 = disabled)'),
        minDpi: z
          .number()
          .optional()
          .describe(
            'Minimum effective print dpi per placement (default: 300; 0 disables the guard)',
          ),
      },
    },
    async ({ template, collection, includeUsed, mirror, mirrorY, gapSize, minDpi, maxCrop }) => {
      try {
        const { doc } = await ensureProject();
        const tmpl = getTemplate(template);
        if (!tmpl) return errorResult(`Template not found: ${template}`);

        let photos = doc.collections.flatMap((c) => c.photos);
        if (collection) {
          const col = doc.collections.find((c) =>
            c.name.toLowerCase().includes(collection.toLowerCase()),
          );
          if (!col) return errorResult(`Collection not found: ${collection}`);
          photos = col.photos;
        }
        if (!includeUsed) photos = photos.filter((p) => p.placements.length === 0 && !p.hidden);
        if (photos.length === 0) return textResult('No photos available.');

        const result = applyLayout(doc, photos, {
          templateId: template,
          skipUsed: !includeUsed,
          mirror,
          mirrorY,
          gapSize,
          minDpi,
          maxCrop,
        });
        await persist();
        const lines = [
          `Layout "${tmpl.name}": ${result.pagesCreated} pages, ${result.photosPlaced} photos placed`,
        ];
        if (result.warnings && result.warnings.length > 0) {
          lines.push(`⚠️ ${result.warnings.length} resolution warning(s):`);
          result.warnings.slice(0, 10).forEach((w) => lines.push(`   ${w}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_auto_layout',
    {
      title: 'Auto Layout',
      description:
        'Automatically layout unused photos with smart template selection. Uses spaced templates with margins and gutters. Placement is orientation-aware and DPI-guarded (default 300 dpi — low-res photos are skipped, not placed blurry).',
      inputSchema: {
        collection: z.string().optional().describe('Only this collection'),
        mirror: z
          .boolean()
          .optional()
          .describe('Mirror every applied template horizontally (default: false)'),
        mirrorY: z
          .boolean()
          .optional()
          .describe('Flip every applied template vertically (default: false)'),
        gapSize: z
          .enum(['small', 'medium', 'large'])
          .optional()
          .describe(
            "Gap size preset for all templates (default: 'medium'). 'small' tightens gaps, 'large' adds breathing room",
          ),
        maxCrop: z
          .number()
          .optional()
          .describe('Maximum fill-crop per placement as a fraction (default: 0 = disabled)'),
        minDpi: z
          .number()
          .optional()
          .describe(
            'Minimum effective print dpi per placement (default: 300; 0 disables the guard)',
          ),
      },
    },
    async ({ collection, mirror, mirrorY, gapSize, minDpi, maxCrop }) => {
      try {
        const { doc } = await ensureProject();
        const result = autoLayout(doc, {
          collectionId: collection
            ? doc.collections.find((c) => c.name.toLowerCase().includes(collection.toLowerCase()))
                ?.id
            : undefined,
          mirror,
          mirrorY,
          gapSize,
          minDpi,
          maxCrop,
        });
        await persist();
        if (result.photosPlaced === 0) return textResult('No unused photos.');
        const lines = [
          `Auto-layout: ${result.pagesCreated} pages, ${result.photosPlaced} photos placed`,
        ];
        if (result.warnings && result.warnings.length > 0) {
          lines.push(`⚠️ ${result.warnings.length} resolution warning(s):`);
          result.warnings.slice(0, 10).forEach((w) => lines.push(`   ${w}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Preview ──

  server.registerTool(
    'photobook_check_resolution',
    {
      title: 'Check Print Resolution',
      description:
        'Scan all image placements and report effective print resolution (dpi) below a threshold (default 300, Saal Digital target). Considers crop geometry — how much of the source photo actually covers the frame. Use before PDF export or when placing photos on large frames.',
      inputSchema: {
        threshold: z.number().optional().describe('Minimum acceptable dpi (default: 300)'),
      },
    },
    async ({ threshold }) => {
      try {
        const { doc } = await ensureProject();
        const min = threshold ?? 300;
        const photos = new Map<string, any>();
        for (const c of (doc as any).collections ?? []) {
          for (const p of c.photos ?? []) photos.set(p.id, p);
        }
        const low: string[] = [];
        let checked = 0;
        for (const s of (doc as any).spreads ?? []) {
          for (const p of s.pages ?? []) {
            for (const f of p.frames ?? []) {
              if (f.content?.type !== 'image' || !f.content.photoId) continue;
              const photo = photos.get(f.content.photoId);
              if (!photo) continue;
              checked++;
              const dpi = effectivePrintDpi(f, photo);
              if (dpi !== null && dpi < min) {
                const label = s.type === 'cover' ? `cover panel ${p.number}` : `page ${p.number}`;
                low.push(`"${photo.filename}" on ${label}: ~${Math.round(dpi)} dpi`);
              }
            }
          }
        }
        const lines = [`Checked ${checked} placements, ${low.length} below ${min} dpi`];
        low.slice(0, 30).forEach((l) => lines.push(`   ⚠️ ${l}`));
        if (low.length > 30) lines.push(`   … and ${low.length - 30} more`);
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_audit',
    {
      title: 'Audit Book Quality',
      description:
        'Deterministic quality audit of the whole document — the mechanical review guard. Checks print dpi (300, pano 240), fill-crop over 8%, orientation mismatches, unequal margins, uneven gaps, one-sided voids, small-pictures-in-white-space pages, tiny frames, mid-book blank pages, facing pages that share no axis, collection mixing (with a location mapping), and identical geometry on consecutive spreads. Run after ANY generation or layout operation and fix violations before presenting the book. CLI equivalent: scripts/audit-book.mjs.',
      inputSchema: {
        mapping: z
          .string()
          .optional()
          .describe(
            'Optional path to a JSON location mapping (filename -> location bin) for the collection-purity check',
          ),
      },
    },
    async ({ mapping }) => {
      try {
        const { doc } = await ensureProject();
        let locations: Record<string, string> | undefined;
        if (mapping) {
          const raw = JSON.parse(fs.readFileSync(path.resolve(mapping), 'utf-8'));
          locations = parseLocationMapping(raw);
        }
        const violations = auditDocument(doc as any, { locations });
        const report = formatAuditReport(doc as any, violations);
        return textResult(
          violations.length === 0
            ? `✅ ${report}`
            : `⚠️ ${report}\n\nFix mechanical violations before presenting the book for review.`,
        );
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_generate_previews',
    {
      title: 'Generate Preview Images',
      description:
        'Generate downscaled preview JPEGs (max 2048px) for all photos into the project previews/ dir and set photo.previewPath. The editor displays previews instead of full-res images — full-res decodes exhaust WKWebView image cache and cause flickering/blank photos. Export always uses full-res originals. Run after importing photos.',
      inputSchema: {
        maxDim: z.number().optional().describe('Max preview dimension in px (default: 2048)'),
      },
    },
    async ({ maxDim }) => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        const result = await generatePreviews(projectPath, doc, { maxDim });
        if (result.generated > 0 || result.failed > 0) await persist();
        const lines = [`✅ Generated ${result.generated} preview(s), ${result.failed} failed`];
        result.errors.slice(0, 10).forEach((e) => lines.push(`   ⚠️ ${e}`));
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_export_pdf',
    {
      title: 'Export Print-Ready PDF',
      description:
        'Export print-ready PDFs for Saal Digital upload: TWO files — <title>-inner.pdf (single content pages in reading order, trim + bleed) and <title>-cover.pdf (one wrap-around page: back | spine | front). Images are cropped with the exact editor geometry at 300 dpi; text is embedded as true vector text (Lora/Inter subsets — searchable and resolution-independent; other font families fall back to raster). Returns low-resolution warnings (Saal targets 300 dpi).',
      inputSchema: {
        includeBleed: z.boolean().optional().describe('Include bleed around trim (default: true)'),
        dpi: z.number().optional().describe('Target print resolution (default: 300)'),
        quality: z.number().optional().describe('JPEG quality 1-100 (default: 90)'),
        spreads: z
          .boolean()
          .optional()
          .describe(
            'Export inner pages as double-page spreads instead of single pages (default: false)',
          ),
      },
    },
    async ({ includeBleed, dpi, quality, spreads }) => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        const result = await exportPdf(projectPath, doc, { includeBleed, dpi, quality, spreads });
        const lines = [
          `✅ Inner pages: ${result.innerPath} (${result.pages} pages)`,
          `✅ Cover: ${result.coverPath}`,
        ];
        if (result.warnings.length > 0) {
          lines.push(`⚠️ ${result.warnings.length} warning(s):`);
          result.warnings.slice(0, 20).forEach((w) => lines.push(`   ${w}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_generate_preview',
    {
      title: 'Generate Interactive Preview',
      description:
        'Generate interactive HTML preview with zoom, pan, spread view, photo tooltips, and print guides. Returns a file:// URL — open it in the browser from the client side (the server never spawns processes).',
      inputSchema: {},
    },
    async () => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        const htmlPath = await exportHTML(projectPath, doc);
        // No server-side browser opening: spawning a process from an MCP server
        // with input-derived paths is a shell-injection risk surface (CodeQL
        // js/shell-command-injection-from-environment). Return a file:// URL
        // instead — the MCP client / agent opens it with its own tools.
        const url = 'file://' + htmlPath;
        return textResult(`Preview: ${htmlPath}\nOpen in browser: ${url}`);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_validate',
    {
      title: 'Validate Project',
      description: 'Validate document for errors and warnings.',
      inputSchema: {},
    },
    async () => {
      try {
        const { doc } = await ensureProject();
        const result = validateDocument(doc);
        const lines: string[] = [];
        if (result.valid) lines.push('✅ Valid');
        else {
          lines.push(`❌ ${result.errors.length} errors:`);
          result.errors.forEach((e) => lines.push(`   [${e.code}] ${e.message}`));
        }
        if (result.warnings.length > 0) {
          lines.push(`⚠️ ${result.warnings.length} warnings:`);
          result.warnings.forEach((w) => lines.push(`   [${w.code}] ${w.message}`));
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Skills & Preferences ──

  server.registerTool(
    'photobook_list_skills',
    {
      title: 'List AI Skills',
      description: 'List available AI skills (reusable workflows).',
      inputSchema: {},
    },
    async () => {
      try {
        await ensurePhotobookHome();
        const skills = await loadAllSkills(ctx.getProjectPath() ?? undefined);
        if (skills.length === 0) return textResult('No skills. Run `photobook skills init`.');
        const lines = skills.map((s) => {
          const src =
            s.source === 'builtin' ? '[builtin]' : s.source === 'user' ? '[user]' : '[project]';
          return `  ${s.name} ${src}\n    ${s.description}\n    Triggers: ${s.triggers.map((t) => `"${t}"`).join(', ')}`;
        });
        return textResult(`Skills:\n${lines.join('\n\n')}`);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_get_skill',
    {
      title: 'Get Skill Content',
      description: 'Get full content of a skill.',
      inputSchema: { name: z.string().describe('Skill name or ID') },
    },
    async ({ name }) => {
      try {
        await ensurePhotobookHome();
        const skills = await loadAllSkills(ctx.getProjectPath() ?? undefined);
        const skill = skills.find((s) => s.id === name || s.name === name);
        if (!skill) return errorResult(`Not found: ${name}`);
        return textResult(`# ${skill.name}\n\n${skill.description}\n\n${skill.content}`);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_get_preferences',
    {
      title: 'Get User Preferences',
      description: 'Get user preferences: layouts, fonts, spacing, print defaults, layout rules.',
      inputSchema: {},
    },
    async () => {
      try {
        const prefs = await loadPreferences();
        return jsonResult(prefs);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    'photobook_get_agent_context',
    {
      title: 'Get Agent Context',
      description:
        'Get full context for AI agent: preferences, relevant skills, inspirations. Use at start of any photobook task.',
      inputSchema: {
        input: z.string().optional().describe('User request — used to match relevant skills'),
      },
    },
    async ({ input }) => {
      try {
        await ensurePhotobookHome();
        const context = await buildAgentContext(ctx.getProjectPath() ?? undefined, input);
        return textResult(context);
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── Print Services (info only) ──

  server.registerTool(
    'photobook_list_print_services',
    {
      title: 'List Print Services',
      description: 'List print services and products with pricing.',
      inputSchema: {},
    },
    async () => {
      const services = listPrintServices();
      const lines: string[] = [];
      for (const s of services) {
        lines.push(`\n🏪 ${s.name} (${s.currency})`);
        lines.push(
          `   Export: ${s.exportSpec.format.toUpperCase()}, ${s.exportSpec.colorSpace}, ${s.exportSpec.minDpi}+ DPI, ${s.exportSpec.bleedMm}mm bleed`,
        );
        for (const p of s.products) {
          lines.push(
            `   📦 ${p.name} — from ${p.basePrice} ${s.currency} (${p.pageCount.min}-${p.pageCount.max} pages)`,
          );
        }
      }
      return textResult(lines.join('\n'));
    },
  );

  server.registerTool(
    'photobook_estimate_cost',
    {
      title: 'Estimate Print Cost',
      description: 'Estimate printing cost for current project.',
      inputSchema: {
        service: z.string().describe('Service ID'),
        product: z.string().describe('Product ID'),
        size: z.string().describe('Size ID'),
        binding: z.string().describe('Binding ID'),
        paper: z.string().describe('Paper ID'),
        cover: z.string().describe('Cover ID'),
      },
    },
    async ({ service, product, size, binding, paper, cover }) => {
      try {
        const { doc } = await ensureProject();
        // Content pages only — cover panels (back/spine/front) don't add to the page count
        const pageCount = countContentPages(doc);
        const estimate = estimateCost({
          serviceId: service,
          productId: product,
          sizeId: size,
          bindingId: binding,
          paperTypeId: paper,
          coverMaterialId: cover,
          pageCount,
        });
        if (!estimate) return errorResult('Could not calculate. Check IDs.');
        const lines = [
          `💰 Estimate (${estimate.currency}):`,
          ...estimate.breakdown.map((b) => `   ${b.label}: ${b.amount.toFixed(2)}`),
          `   ─────────────`,
          `   Total: ${estimate.total.toFixed(2)} ${estimate.currency}`,
          `   (${pageCount} pages)`,
        ];
        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  // ── MCP Apps: interactive spread preview card in chat ──

  server.registerTool(
    'photobook_show_spread',
    {
      title: 'Show Spread',
      description:
        'Show a spread as an interactive card in the chat (MCP Apps): photos and text rendered exactly as laid out. Hosts without MCP Apps support receive a text summary instead. Use when the user wants to see or review a spread.',
      inputSchema: {
        spreadIndex: z
          .number()
          .optional()
          .describe(
            'Spread index (0 = cover, 1 = first content spread). Default: first content spread.',
          ),
        pageNumber: z
          .number()
          .optional()
          .describe('Alternative: show the spread containing this page number.'),
      },
      _meta: {
        ui: { resourceUri: SPREAD_VIEWER_RESOURCE_URI },
        // Deprecated flat form — kept for hosts implementing the older draft
        'ui/resourceUri': SPREAD_VIEWER_RESOURCE_URI,
      },
    },
    async ({ spreadIndex, pageNumber }) => {
      try {
        const { path: projectPath, doc } = await ensureProject();
        let index = spreadIndex;
        if (index === undefined && pageNumber !== undefined) {
          index = doc.spreads.findIndex((s) => s.pages.some((p) => p.number === pageNumber));
          if (index < 0) return errorResult(`No spread contains page ${pageNumber}.`);
        }
        if (index === undefined) index = doc.hasCover ? 1 : 0;
        const spread = doc.spreads[index];
        if (!spread) {
          return errorResult(`Spread index ${index} out of range (0–${doc.spreads.length - 1}).`);
        }
        const data = await buildSpreadViewData(doc, spread, (photo) =>
          photoToDataUri(projectPath, photo),
        );
        const nums = data.pages.map((p) => p.number).join('–');
        const frames = data.pages.reduce((n, p) => n + p.frames.length, 0);
        return {
          content: [
            {
              type: 'text' as const,
              text: `Spread ${index} (pages ${nums}, ${frames} frames) — shown as an interactive card when the host supports MCP Apps.`,
            },
          ],
          structuredContent: data as unknown as Record<string, unknown>,
        };
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );
}
