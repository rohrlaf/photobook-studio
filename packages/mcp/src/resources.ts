import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
  loadAllSkills,
  loadPreferences,
  loadInspirations,
  ensurePhotobookHome,
  buildAgentContext,
  LAYOUT_TEMPLATES,
} from '@photobook/core';

import { listPrintServices } from '@photobook/print';
import { SPREAD_VIEWER_RESOURCE_URI, type McpContext } from './tools.js';
import * as fs from 'fs';

export function registerResources(server: McpServer, ctx: McpContext) {
  server.registerResource(
    'current-project',
    'photobook://project/current',
    {
      title: 'Current Project',
      description: 'Full photobook document (JSON) of the currently open project',
      mimeType: 'application/json',
    },
    async () => {
      const p = ctx.getProjectPath();
      const d = ctx.getDocument();
      if (!p || !d) {
        return {
          contents: [
            {
              uri: 'photobook://project/current',
              mimeType: 'text/plain',
              text: 'No project open. Use photobook_open_project or photobook_create_project first.',
            },
          ],
        };
      }
      return {
        contents: [
          {
            uri: 'photobook://project/current',
            mimeType: 'application/json',
            text: JSON.stringify({ projectPath: p, document: d }, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'skills',
    'photobook://skills',
    {
      title: 'AI Skills',
      description: 'All available AI skills with full content',
      mimeType: 'text/markdown',
    },
    async () => {
      await ensurePhotobookHome();
      const skills = await loadAllSkills(ctx.getProjectPath() ?? undefined);
      const md = skills
        .map(
          (s) =>
            `## ${s.name} (${s.source})\n${s.description}\n\nTriggers: ${s.triggers.join(', ')}\n\n${s.content}`,
        )
        .join('\n\n---\n\n');
      return {
        contents: [
          { uri: 'photobook://skills', mimeType: 'text/markdown', text: md || 'No skills found.' },
        ],
      };
    },
  );

  server.registerResource(
    'preferences',
    'photobook://preferences',
    {
      title: 'User Preferences',
      description: 'User photobook preferences (JSON)',
      mimeType: 'application/json',
    },
    async () => {
      const prefs = await loadPreferences();
      return {
        contents: [
          {
            uri: 'photobook://preferences',
            mimeType: 'application/json',
            text: JSON.stringify(prefs, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'templates',
    'photobook://templates',
    {
      title: 'Layout Templates',
      description: 'All available layout templates (JSON)',
      mimeType: 'application/json',
    },
    async () => {
      return {
        contents: [
          {
            uri: 'photobook://templates',
            mimeType: 'application/json',
            text: JSON.stringify(LAYOUT_TEMPLATES, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'inspirations',
    'photobook://inspirations',
    {
      title: 'Inspiration Library',
      description: 'Reference books and styles (JSON)',
      mimeType: 'application/json',
    },
    async () => {
      await ensurePhotobookHome();
      const inspirations = await loadInspirations();
      return {
        contents: [
          {
            uri: 'photobook://inspirations',
            mimeType: 'application/json',
            text: JSON.stringify(inspirations, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'print-services',
    'photobook://print-services',
    {
      title: 'Print Services',
      description: 'Available print services with products and pricing (JSON)',
      mimeType: 'application/json',
    },
    async () => {
      const services = listPrintServices();
      return {
        contents: [
          {
            uri: 'photobook://print-services',
            mimeType: 'application/json',
            text: JSON.stringify(services, null, 2),
          },
        ],
      };
    },
  );

  // MCP Apps UI resource: renders photobook_show_spread results as an
  // interactive card. The HTML is the React app bundle built by
  // build-app.mjs (self-contained: inline JS/CSS, data-URI images — no
  // external domains, so the host CSP stays default-deny).
  server.registerResource(
    'spread-viewer',
    SPREAD_VIEWER_RESOURCE_URI,
    {
      title: 'Spread Viewer',
      description: 'Interactive spread preview card (MCP Apps UI resource)',
      mimeType: 'text/html;profile=mcp-app',
    },
    async () => {
      let html: string;
      try {
        html = await fs.promises.readFile(
          new URL('./spread-viewer.html', import.meta.url),
          'utf-8',
        );
      } catch {
        html =
          '<!doctype html><body style="font-family:sans-serif;padding:12px">Spread viewer not built — run <code>pnpm --filter @photobook/mcp build</code>.</body>';
      }
      return {
        contents: [
          {
            uri: SPREAD_VIEWER_RESOURCE_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: { ui: { csp: {} } },
          },
        ],
      };
    },
  );
}

export function registerPrompts(server: McpServer, ctx: McpContext) {
  server.registerPrompt(
    'create-photobook',
    {
      title: 'Create Photobook',
      description: 'Guided workflow to create a photobook from a folder of photos',
      argsSchema: {
        photos_folder: z.string().describe('Path to folder containing photos'),
        book_name: z.string().describe('Name for the photobook'),
        style: z.string().optional().describe('Style preference (e.g. "minimal", "dense grid")'),
      },
    },
    async ({ photos_folder, book_name, style }) => {
      const context = await buildAgentContext(
        ctx.getProjectPath() ?? undefined,
        `create a book from ${photos_folder}`,
      );
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Create a photobook called "${book_name}" from photos in ${photos_folder}.
${style ? `Style: ${style}\n` : ''}
Steps:
1. Call photobook_get_agent_context to load preferences and skills
2. photobook_create_project (use preferred page size from preferences)
3. photobook_import_photos with folder="${photos_folder}" (preserve subfolders as collections)
4. photobook_get_status to check import
5. photobook_auto_layout to place photos
6. photobook_validate to check for issues
7. photobook_generate_preview with open=true
8. Report: pages created, photos placed, any issues

Agent context (preferences, skills, inspirations):
${context}`,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'review-and-adjust',
    {
      title: 'Review and Adjust Photobook',
      description: 'Review current photobook and suggest adjustments',
      argsSchema: {
        focus: z.string().optional().describe('Focus area (e.g. "unused photos", "page balance")'),
      },
    },
    async ({ focus }) => {
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Review the current photobook and help me adjust it.
${focus ? `Focus: ${focus}\n` : ''}
Steps:
1. photobook_get_status for current state
2. photobook_list_photos filter="unused" for unplaced photos
3. photobook_list_photos filter="used" for placed photos and their pages
4. Read resource photobook://project/current for full document
5. Suggest specific improvements
6. Ask for confirmation before changes
7. Use photobook_apply_layout or photobook_auto_layout for approved changes
8. photobook_generate_preview to see the result`,
            },
          },
        ],
      };
    },
  );
}
