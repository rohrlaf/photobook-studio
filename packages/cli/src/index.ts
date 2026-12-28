#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import * as fs from 'fs';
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
  exportProject,
  exportHTML,
  getPhotoStats,
  countContentPages,
  formatPlacements,
  auditDocument,
  formatAuditReport,
  parseLocationMapping,
  summarizeViolations,
} from '@photobook/core';

const program = new Command();

program.name('photobook').description('AI-native photobook creation tool').version('0.1.0');

// ============================================================================
// init — Create a new photobook project
// ============================================================================

program
  .command('init')
  .description('Create a new photobook project')
  .argument('<name>', 'Project name')
  .option('-d, --dir <directory>', 'Project directory', '.')
  .option('-s, --size <size>', 'Page size preset (e.g. 30x30cm, 20x20cm)', '30x30cm')
  .option('--width <points>', 'Custom page width in points')
  .option('--height <points>', 'Custom page height in points')
  .option('--bleed <points>', 'Bleed margin in points', '8.5')
  .option('--no-facing', 'Disable facing pages (spreads)')
  .option('-b, --binding <type>', 'Binding type (perfect, layflat, spiral, saddle)', 'layflat')
  .option('-a, --author <name>', 'Author name')
  .action(async (name: string, options) => {
    try {
      const projectDir = path.resolve(options.dir, name);

      if (await isProject(projectDir)) {
        console.error(chalk.red(`Error: Directory ${projectDir} is already a photobook project`));
        process.exit(1);
      }

      const preset = PAGE_PRESETS[options.size];
      const width = options.width ? parseFloat(options.width) : preset?.width;
      const height = options.height ? parseFloat(options.height) : preset?.height;

      if (!width || !height) {
        console.error(chalk.red(`Error: Unknown page size preset: ${options.size}`));
        console.log(chalk.dim('Available presets:'), Object.keys(PAGE_PRESETS).join(', '));
        process.exit(1);
      }

      console.log(chalk.blue(`Creating photobook project: ${name}`));
      console.log(chalk.dim(`  Directory: ${projectDir}`));
      console.log(chalk.dim(`  Page size: ${width.toFixed(1)} × ${height.toFixed(1)} pt`));

      const doc = createDocument({
        title: name,
        author: options.author,
        pageWidth: width,
        pageHeight: height,
        bleed: parseFloat(options.bleed),
        facingPages: options.facing,
        binding: options.binding,
      });

      await initProject(projectDir, doc);

      console.log(chalk.green('✓ Project created successfully'));
      console.log(chalk.dim(`\nNext steps:`));
      console.log(chalk.cyan(`  cd ${path.relative(process.cwd(), projectDir)}`));
      console.log(chalk.cyan(`  photobook add <photo-folder>`));
      console.log(chalk.cyan(`  photobook layout`));
      console.log(chalk.cyan(`  photobook export`));
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// add — Import photos from a folder
// ============================================================================

program
  .command('add')
  .description('Import photos from a folder (preserves subfolder structure as collections)')
  .argument('<folder>', 'Folder containing photos')
  .option('-c, --collection <name>', 'Collection name (default: folder name)')
  .option('--no-recursive', 'Do not scan subfolders')
  .option('--no-metadata', 'Skip EXIF metadata extraction')
  .option('-t, --thumbnails', 'Generate thumbnails')
  .action(async (folder: string, options) => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project. Run `photobook init` first.'));
        process.exit(1);
      }

      const sourceDir = path.resolve(folder);
      if (!fs.existsSync(sourceDir)) {
        console.error(chalk.red(`Error: Folder not found: ${sourceDir}`));
        process.exit(1);
      }

      console.log(chalk.blue(`Importing photos from: ${sourceDir}`));

      const doc = await loadProject(projectDir);
      const results = await importPhotos({
        sourceDir,
        projectRoot: projectDir,
        collectionName: options.collection,
        recursive: options.recursive,
        extractMetadata: options.metadata,
        generateThumbnails: options.thumbnails,
        thumbnailDir: options.thumbnails ? path.join(projectDir, 'thumbnails') : undefined,
      });

      // Add collections to document
      for (const result of results) {
        if (result.imported > 0) {
          doc.collections.push(result.collection);
          console.log(
            chalk.green(
              `✓ Collection "${result.collection.name}": ${result.imported} photos imported`,
            ),
          );
          if (result.errors.length > 0) {
            console.log(chalk.yellow(`  ⚠ ${result.errors.length} errors`));
          }
        }
      }

      await saveProject(projectDir, doc);

      const stats = getPhotoStats(doc.collections);
      console.log(
        chalk.dim(`\nTotal: ${stats.total} photos in ${doc.collections.length} collections`),
      );
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// list — List photos and their usage
// ============================================================================

program
  .command('list')
  .description('List photos and their usage status')
  .option('-u, --unused', 'Show only unused photos')
  .option('--used', 'Show only used photos')
  .option('-c, --collection <name>', 'Filter by collection name')
  .action(async (options) => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      const doc = await loadProject(projectDir);

      let collections = doc.collections;
      if (options.collection) {
        collections = collections.filter((c) =>
          c.name.toLowerCase().includes(options.collection.toLowerCase()),
        );
      }

      for (const collection of collections) {
        console.log(chalk.bold(`\n📁 ${collection.name} (${collection.photos.length} photos)`));
        console.log(chalk.dim(`   ${collection.path}`));

        for (const photo of collection.photos) {
          if (options.unused && photo.placements.length > 0) continue;
          if (options.used && photo.placements.length === 0) continue;

          const status =
            photo.placements.length > 0
              ? chalk.green(`✓ ${formatPlacements(photo.placements)}`)
              : chalk.dim('○ unused');

          const ratio = photo.aspectRatio.toFixed(2);
          console.log(
            `   ${status} ${photo.filename} ${chalk.dim(`(${photo.width}×${photo.height}, ${ratio}:1)`)}`,
          );
        }
      }

      const stats = getPhotoStats(doc.collections);
      console.log(chalk.bold('\n📊 Summary'));
      console.log(`   Total: ${stats.total}`);
      console.log(`   ${chalk.green('Used:')} ${stats.used}`);
      console.log(`   ${chalk.dim('Unused:')} ${stats.unused}`);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// layout — Apply layout templates
// ============================================================================

program
  .command('layout')
  .description('Apply layout templates to place photos')
  .option('-t, --template <id>', 'Layout template ID')
  .option('-a, --auto', 'Auto-select best layout based on photos')
  .option('-c, --collection <name>', 'Only layout photos from this collection')
  .option('--list', 'List available templates')
  .option('--all', 'Include already-placed photos')
  .option('--mirror', 'Mirror horizontally (spread templates swap page sides)')
  .option('--mirror-y', 'Flip vertically within each page')
  .option('--gap-size <size>', 'Gap size: small, medium (default), or large')
  .action(async (options) => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      if (options.list) {
        console.log(chalk.bold('\nAvailable layout templates:\n'));
        const categories = ['grid', 'editorial', 'spread'];
        for (const cat of categories) {
          const templates = listTemplates(cat);
          if (templates.length === 0) continue;
          console.log(chalk.bold(`  ${cat.toUpperCase()}`));
          for (const t of templates) {
            console.log(`    ${chalk.cyan(t.id.padEnd(28))} ${t.description ?? ''}`);
          }
          console.log();
        }
        return;
      }

      const gapSize = (options.gapSize ?? 'medium') as 'small' | 'medium' | 'large';
      if (!['small', 'medium', 'large'].includes(gapSize)) {
        console.error(
          chalk.red(`Error: Invalid gap size "${options.gapSize}". Use: small, medium, large`),
        );
        process.exit(1);
      }

      const doc = await loadProject(projectDir);

      // Collect photos
      let photos = doc.collections.flatMap((c) => c.photos);
      if (options.collection) {
        const col = doc.collections.find((c) =>
          c.name.toLowerCase().includes(options.collection.toLowerCase()),
        );
        if (!col) {
          console.error(chalk.red(`Error: Collection not found: ${options.collection}`));
          process.exit(1);
        }
        photos = col.photos;
      }

      if (!options.all) {
        photos = photos.filter((p) => p.placements.length === 0 && !p.hidden);
      }

      if (photos.length === 0) {
        console.log(chalk.yellow('No unused photos available for layout.'));
        return;
      }

      console.log(chalk.blue(`Laying out ${photos.length} photos...`));

      let result;
      if (options.auto || !options.template) {
        result = autoLayout(doc, {
          collectionId: options.collection
            ? doc.collections.find((c) =>
                c.name.toLowerCase().includes(options.collection.toLowerCase()),
              )?.id
            : undefined,
          mirror: options.mirror,
          mirrorY: options.mirrorY,
          gapSize,
        });
      } else {
        const template = getTemplate(options.template);
        if (!template) {
          console.error(chalk.red(`Error: Template not found: ${options.template}`));
          console.log(chalk.dim('Run `photobook layout --list` to see available templates'));
          process.exit(1);
        }
        result = applyLayout(doc, photos, {
          templateId: options.template,
          skipUsed: !options.all,
          mirror: options.mirror,
          mirrorY: options.mirrorY,
          gapSize,
        });
      }

      await saveProject(projectDir, doc);

      console.log(chalk.green(`✓ Layout complete`));
      console.log(`  Pages created: ${result.pagesCreated}`);
      console.log(`  Photos placed: ${result.photosPlaced}`);
      if (result.errors.length > 0) {
        console.log(chalk.yellow(`  Errors: ${result.errors.length}`));
        result.errors.forEach((e) => console.log(chalk.dim(`    - ${e}`)));
      }
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// templates — List layout templates
// ============================================================================

program
  .command('templates')
  .description('List available layout templates')
  .option('-c, --category <cat>', 'Filter by category (grid, editorial)')
  .action((options) => {
    const templates = options.category ? listTemplates(options.category) : listTemplates();
    console.log(chalk.bold('\nAvailable layout templates:\n'));
    for (const t of templates) {
      console.log(`  ${chalk.cyan(t.id.padEnd(24))} ${chalk.bold(t.name)}`);
      console.log(`    ${chalk.dim(t.description)}`);
      console.log(`    ${chalk.dim(`Photos: ${t.photoCount}, Category: ${t.category}`)}\n`);
    }
  });

// ============================================================================
// export — Export the photobook
// ============================================================================

program
  .command('export')
  .description('Export the photobook')
  .option('-f, --format <format>', 'Export format (pdf, idml, html)', 'pdf')
  .option('-o, --output <path>', 'Output file path')
  .option('--bleed', 'Include bleed area')
  .option('--crop-marks', 'Include crop marks')
  .option(
    '--spreads',
    'PDF only: export inner pages as double-page spreads (one PDF page per spread) — required for Saal Digital import, which maps one PDF page to one spread',
  )
  .action(async (options) => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      const doc = await loadProject(projectDir);

      // Validate before export
      const validation = validateDocument(doc);
      if (!validation.valid) {
        console.error(chalk.red('Validation errors:'));
        validation.errors.forEach((e) => console.error(chalk.red(`  ✗ ${e.message}`)));
        process.exit(1);
      }
      if (validation.warnings.length > 0) {
        console.log(chalk.yellow('Warnings:'));
        validation.warnings.forEach((w) => console.log(chalk.yellow(`  ⚠ ${w.message}`)));
      }

      console.log(chalk.blue(`Exporting as ${options.format}...`));

      const outputPath = await exportProject(projectDir, doc, {
        format: options.format as 'pdf' | 'idml' | 'html',
        outputPath: options.output ? path.resolve(options.output) : undefined,
        includeBleed: options.bleed,
        cropMarks: options.cropMarks,
        spreads: options.spreads,
      });

      console.log(chalk.green(`✓ Exported to: ${outputPath}`));

      if (options.format === 'pdf' || options.format === 'html') {
        console.log(chalk.dim('\nTo create a PDF:'));
        console.log(chalk.dim('  1. Open the HTML file in your browser'));
        console.log(chalk.dim('  2. Press Ctrl/Cmd+P'));
        console.log(chalk.dim('  3. Select "Save as PDF"'));
        console.log(chalk.dim('  4. Set margins to "None" and enable "Background graphics"'));
      }
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// preview — Generate HTML preview
// ============================================================================

program
  .command('preview')
  .description('Generate HTML preview (prints a file:// URL to open)')
  .option('-p, --port <port>', 'Port for local server', '3000')
  .action(async () => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      const doc = await loadProject(projectDir);
      const htmlPath = await exportHTML(projectDir, doc);

      console.log(chalk.green(`✓ Preview generated: ${htmlPath}`));

      // No auto-open: spawning a browser via a shell command built from
      // input-derived paths is a shell-injection risk surface (CodeQL
      // js/shell-command-constructed-from-input, alert #1). Print the URL
      // instead — same approach as the MCP preview tool. The --no-open
      // option is removed; opening is always manual now.
      console.log(chalk.dim(`Open in browser: file://${htmlPath}`));
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// status — Show project status
// ============================================================================

program
  .command('status')
  .description('Show project status and statistics')
  .action(async () => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      const doc = await loadProject(projectDir);
      const stats = getPhotoStats(doc.collections);
      const validation = validateDocument(doc);

      console.log(chalk.bold(`\n📖 ${doc.meta.title}`));
      console.log(chalk.dim(`   Created: ${doc.meta.created}`));
      console.log(chalk.dim(`   Modified: ${doc.meta.modified}`));
      console.log();

      console.log(chalk.bold('📄 Page Setup'));
      console.log(`   Size: ${doc.page.width.toFixed(1)} × ${doc.page.height.toFixed(1)} pt`);
      console.log(`   Facing pages: ${doc.page.facingPages ? 'Yes' : 'No'}`);
      console.log(`   Binding: ${doc.page.binding}`);
      console.log(`   Bleed: ${doc.page.bleed} pt`);
      console.log();

      console.log(chalk.bold('📁 Collections'));
      for (const cs of stats.byCollection) {
        const pct = cs.total > 0 ? Math.round((cs.used / cs.total) * 100) : 0;
        console.log(`   ${cs.name}: ${cs.used}/${cs.total} used (${pct}%)`);
      }
      console.log();

      console.log(chalk.bold('📊 Summary'));
      console.log(`   Total photos: ${stats.total}`);
      console.log(`   ${chalk.green('Placed:')} ${stats.used}`);
      console.log(`   ${chalk.dim('Unused:')} ${stats.unused}`);
      console.log(`   Pages: ${countContentPages(doc)}`);
      console.log(`   Spreads: ${doc.spreads.length}`);
      console.log();

      if (validation.valid) {
        console.log(chalk.green('✓ Document is valid'));
      } else {
        console.log(chalk.red(`✗ ${validation.errors.length} validation errors`));
      }
      if (validation.warnings.length > 0) {
        console.log(chalk.yellow(`⚠ ${validation.warnings.length} warnings`));
      }
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// validate — Validate project
// ============================================================================

program
  .command('validate')
  .description('Validate the photobook document')
  .action(async () => {
    try {
      const projectDir = process.cwd();
      if (!(await isProject(projectDir))) {
        console.error(chalk.red('Error: Not a photobook project.'));
        process.exit(1);
      }

      const doc = await loadProject(projectDir);
      const result = validateDocument(doc);

      if (result.valid) {
        console.log(chalk.green('✓ Document is valid'));
      } else {
        console.log(chalk.red(`✗ Document has ${result.errors.length} errors:\n`));
        result.errors.forEach((e) => {
          console.log(chalk.red(`  ✗ [${e.code}] ${e.message}`));
          if (e.path) console.log(chalk.dim(`      at ${e.path}`));
        });
      }

      if (result.warnings.length > 0) {
        console.log(chalk.yellow(`\n⚠ ${result.warnings.length} warnings:\n`));
        result.warnings.forEach((w) => {
          console.log(chalk.yellow(`  ⚠ [${w.code}] ${w.message}`));
          if (w.path) console.log(chalk.dim(`      at ${w.path}`));
        });
      }

      process.exit(result.valid ? 0 : 1);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// audit — Deterministic quality audit
// ============================================================================

program
  .command('audit')
  .description(
    'Run the deterministic quality audit: print dpi, fill-crop, orientation, margins, gaps, voids, whitespace, tiny frames, blank pages, cross-gutter axis, collection purity, repeated layouts',
  )
  .argument('<project-dir>', 'Project directory containing photobook.json')
  .option('--mapping <path>', 'JSON location mapping (filename -> bin) enabling the PURITY check')
  .option('--json', 'Machine-readable JSON output instead of the human report')
  .action(async (projectDir: string, options) => {
    try {
      const resolved = path.resolve(projectDir);
      if (!(await isProject(resolved))) {
        console.error(chalk.red(`Error: Not a photobook project: ${resolved}`));
        process.exit(1);
      }

      const doc = await loadProject(resolved);

      let locations: Record<string, string> | undefined;
      if (options.mapping) {
        const raw: unknown = JSON.parse(fs.readFileSync(path.resolve(options.mapping), 'utf-8'));
        locations = parseLocationMapping(raw);
      }

      // Same core module as the photobook_audit MCP tool and
      // scripts/audit-book.mjs — the three can never drift apart. Like the
      // MCP tool, this command is pure computation over the loaded document:
      // no processes are spawned (CodeQL-driven rule).
      const violations = auditDocument(doc, { locations });

      if (options.json) {
        console.log(
          JSON.stringify(
            {
              clean: violations.length === 0,
              summary: {
                byCode: summarizeViolations(violations),
                spreadsChecked: doc.spreads.filter((s) => s.type !== 'cover').length,
              },
              findings: violations,
            },
            null,
            2,
          ),
        );
      } else {
        // Sort by code, then page: the report reads as a per-check fix-list.
        const grouped = [...violations].sort(
          (a, b) => a.code.localeCompare(b.code) || a.page - b.page,
        );
        console.log(formatAuditReport(doc, grouped));
      }

      process.exit(violations.length === 0 ? 0 : 1);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// skills — Manage AI skills
// ============================================================================

const skillsCmd = program.command('skills').description('Manage AI skills (reusable workflows)');

skillsCmd
  .command('list')
  .description('List all available skills')
  .action(async () => {
    try {
      const { loadAllSkills, ensurePhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();
      const projectDir = process.cwd();
      const isProj = await isProject(projectDir);
      const skills = await loadAllSkills(isProj ? projectDir : undefined);

      if (skills.length === 0) {
        console.log(chalk.yellow('No skills found.'));
        console.log(chalk.dim('Skills are loaded from:'));
        console.log(chalk.dim('  • Built-in: packages/core/skills/'));
        console.log(chalk.dim('  • User: ~/.photobook/skills/'));
        console.log(chalk.dim('  • Project: .photobook/skills/'));
        return;
      }

      console.log(chalk.bold('\n🤖 Available Skills\n'));
      for (const skill of skills) {
        const sourceBadge =
          skill.source === 'builtin'
            ? chalk.blue('[builtin]')
            : skill.source === 'user'
              ? chalk.green('[user]')
              : chalk.yellow('[project]');
        console.log(`  ${chalk.bold(skill.name)} ${sourceBadge}`);
        console.log(`    ${chalk.dim(skill.description)}`);
        if (skill.triggers.length > 0) {
          console.log(
            `    ${chalk.dim('Triggers:')} ${skill.triggers.map((t) => chalk.cyan(`"${t}"`)).join(', ')}`,
          );
        }
        console.log();
      }
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

skillsCmd
  .command('show <name>')
  .description('Show the full content of a skill')
  .action(async (name: string) => {
    try {
      const { loadAllSkills, ensurePhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();
      const projectDir = process.cwd();
      const isProj = await isProject(projectDir);
      const skills = await loadAllSkills(isProj ? projectDir : undefined);
      const skill = skills.find((s) => s.id === name || s.name === name);

      if (!skill) {
        console.error(chalk.red(`Skill not found: ${name}`));
        process.exit(1);
      }

      console.log(chalk.bold(`\n# ${skill.name}\n`));
      console.log(chalk.dim(skill.description));
      console.log();
      console.log(skill.content);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

skillsCmd
  .command('init')
  .description('Initialize ~/.photobook directory with default skills and preferences')
  .action(async () => {
    try {
      const { ensurePhotobookHome, getPhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();
      console.log(chalk.green('✓ Photobook home initialized'));
      console.log(chalk.dim(`  Location: ${getPhotobookHome()}`));
      console.log(chalk.dim('  Created: skills/, inspiration/, preferences.json'));
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// preferences — Manage user preferences
// ============================================================================

const prefsCmd = program.command('preferences').description('Manage user preferences');

prefsCmd
  .command('show')
  .description('Show current preferences')
  .action(async () => {
    try {
      const { loadPreferences } = await import('@photobook/core');
      const prefs = await loadPreferences();
      console.log(chalk.bold('\n⚙️  User Preferences\n'));
      console.log(chalk.bold('Style:'));
      console.log(`  Favorite layouts: ${prefs.style.favoriteLayouts.join(', ')}`);
      console.log(
        `  Fonts: ${prefs.style.headingFont} (headings), ${prefs.style.defaultFont} (body)`,
      );
      console.log(`  Spacing: ${prefs.style.defaultSpacing}`);
      console.log(`  Binding: ${prefs.style.preferredBinding}`);
      console.log(`  Accent color: ${prefs.style.colorAccent}`);
      console.log();
      console.log(chalk.bold('Print Service:'));
      console.log(`  Service: ${prefs.printService.defaultService}`);
      console.log(`  Product: ${prefs.printService.defaultProduct}`);
      console.log(`  Size: ${prefs.printService.defaultSize}`);
      console.log();
      console.log(chalk.bold('Layout Rules:'));
      console.log(`  Max photos per page: ${prefs.layoutRules.maxPhotosPerPage}`);
      console.log(
        `  Full-bleed for landscapes: ${prefs.layoutRules.fullBleedForLandscapes ? 'yes' : 'no'}`,
      );
      console.log(
        `  Chapter intro per collection: ${prefs.layoutRules.chapterIntroPerCollection ? 'yes' : 'no'}`,
      );
      console.log();
      console.log(chalk.bold('AI:'));
      console.log(
        `  Layout suggestions: ${prefs.ai.enableLayoutSuggestions ? 'enabled' : 'disabled'}`,
      );
      console.log(`  Auto-apply skills: ${prefs.ai.autoApplySkills ? 'enabled' : 'disabled'}`);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

prefsCmd
  .command('edit')
  .description('Open preferences file in editor')
  .action(async () => {
    try {
      const { getPreferencesPath, ensurePhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();
      const prefsPath = getPreferencesPath();
      console.log(chalk.dim(`Opening: ${prefsPath}`));
      const { exec } = await import('child_process');
      const editor = process.env.EDITOR || 'open';
      exec(`${editor} "${prefsPath}"`);
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

prefsCmd
  .command('reset')
  .description('Reset preferences to defaults')
  .action(async () => {
    try {
      const { savePreferences, DEFAULT_PREFERENCES } = await import('@photobook/core');
      await savePreferences(DEFAULT_PREFERENCES);
      console.log(chalk.green('✓ Preferences reset to defaults'));
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

// ============================================================================
// inspiration — Manage inspiration library
// ============================================================================

const inspirationCmd = program
  .command('inspiration')
  .description('Manage inspiration library (reference books and styles)');

inspirationCmd
  .command('list')
  .description('List all inspirations')
  .action(async () => {
    try {
      const { loadInspirations, ensurePhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();
      const inspirations = await loadInspirations();

      if (inspirations.length === 0) {
        console.log(chalk.yellow('No inspirations found.'));
        console.log(chalk.dim('Add inspirations to ~/.photobook/inspiration/'));
        console.log(chalk.dim('Or save a project: photobook inspiration save <project-path>'));
        return;
      }

      console.log(chalk.bold('\n🎨 Inspiration Library\n'));
      for (const insp of inspirations) {
        console.log(`  ${chalk.bold(insp.name)} ${chalk.dim(`[${insp.type}]`)}`);
        console.log(`    ${chalk.dim(insp.description)}`);
        if (insp.style.notes) {
          console.log(`    ${chalk.dim('Style:')} ${insp.style.notes}`);
        }
        if (insp.tags.length > 0) {
          console.log(`    ${chalk.dim('Tags:')} ${insp.tags.join(', ')}`);
        }
        console.log();
      }
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

inspirationCmd
  .command('save <project-path>')
  .description('Save a finished project as an inspiration reference')
  .option('-n, --name <name>', 'Name for this inspiration')
  .option('-d, --description <desc>', 'Description')
  .option('-t, --tags <tags>', 'Comma-separated tags')
  .action(async (projectPath: string, options) => {
    try {
      const { saveInspiration, ensurePhotobookHome } = await import('@photobook/core');
      await ensurePhotobookHome();

      const resolvedPath = path.resolve(projectPath);
      if (!(await isProject(resolvedPath))) {
        console.error(chalk.red('Error: Not a photobook project'));
        process.exit(1);
      }

      const doc = await loadProject(resolvedPath);
      const name = options.name || doc.meta.title;
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

      // Extract style from the document
      const layoutIds = new Set<string>();
      for (const spread of doc.spreads) {
        for (const page of spread.pages) {
          for (const _frame of page.frames) {
            // Collect layout patterns used
          }
        }
      }

      await saveInspiration({
        id,
        name,
        description: options.description || `Saved from project: ${doc.meta.title}`,
        type: 'personal',
        source: resolvedPath,
        style: {
          layouts: [...layoutIds],
          colors: doc.resources.colors.map((c) => c.hex),
          typography: doc.resources.paragraphStyles.map((s) => s.fontFamily).join(', '),
          spacing: 'extracted from project',
          notes: `Reference book: ${doc.meta.title} (${doc.spreads.length} spreads, ${doc.collections.length} collections)`,
        },
        path: resolvedPath,
        tags: options.tags ? options.tags.split(',').map((t: string) => t.trim()) : [],
      });

      console.log(chalk.green(`✓ Saved inspiration: ${name}`));
      console.log(chalk.dim(`  ID: ${id}`));
    } catch (error) {
      console.error(chalk.red('Error:'), error instanceof Error ? error.message : error);
      process.exit(1);
    }
  });

program.parse();
