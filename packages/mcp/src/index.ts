#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import {
  loadProject,
  isProject,
  ensurePhotobookHome,
} from '@photobook/core';

import type { PhotobookDocument } from '@photobook/types';
import { registerTools, type McpContext } from './tools.js';
import { registerResources, registerPrompts } from './resources.js';

// ============================================================================
// Server Setup
// ============================================================================

const server = new McpServer({
  name: 'photobook',
  version: '0.1.0',
});

// Shared project state
let currentProjectPath: string | null = null;
let currentDocument: PhotobookDocument | null = null;

const ctx: McpContext = {
  getProjectPath: () => currentProjectPath,
  getDocument: () => currentDocument,
  setProject: (p: string, d: PhotobookDocument) => {
    currentProjectPath = p;
    currentDocument = d;
  },
};

// Register all tools, resources, and prompts
registerTools(server, ctx);
registerResources(server, ctx);
registerPrompts(server, ctx);

// ============================================================================
// Start Server
// ============================================================================

async function main() {
  await ensurePhotobookHome();

  // Auto-detect project from cwd
  const cwd = process.cwd();
  if (await isProject(cwd)) {
    currentProjectPath = cwd;
    currentDocument = await loadProject(cwd);
    console.error(`[photobook-mcp] Auto-loaded: ${currentDocument.meta.title}`);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[photobook-mcp] Running on stdio');
}

main().catch((e) => {
  console.error('[photobook-mcp] Fatal:', e);
  process.exit(1);
});
