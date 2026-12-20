# @photobook/mcp — MCP Server

Model Context Protocol server that exposes photobook operations as tools, resources, and prompts for AI agents (Claude Desktop, Cursor, etc.).

## Quick Start

### 1. Build

```bash
cd packages/mcp
pnpm build
```

### 2. Test

```bash
./test-mcp.sh /path/to/your/photobook-project
```

### 3. Configure Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "photobook": {
      "command": "node",
      "args": ["/path/to/photobook/packages/mcp/dist/index.js"]
    }
  }
}
```

Or copy `claude-desktop-config.json.example` and adjust the path.

### 4. Use in Claude

The server auto-loads a project if started from within a project directory. Otherwise, start with:

> "Open my photobook project at /path/to/project"

Then:

> "Show me the status of this photobook"
> "List unused photos"
> "Auto-layout the remaining photos"
> "Generate a preview and open it"

## Tools (16)

### Project Management
| Tool | Description |
|------|-------------|
| `photobook_create_project` | Create a new project with page size, binding |
| `photobook_open_project` | Open an existing project by path |
| `photobook_get_status` | Detailed status: photos, collections, pages, validation |

### Photo Management
| Tool | Description |
|------|-------------|
| `photobook_import_photos` | Import from folder, subfolders become collections |
| `photobook_list_photos` | List with usage status and page numbers, filterable |

### Layout
| Tool | Description |
|------|-------------|
| `photobook_list_templates` | List available layout templates |
| `photobook_apply_layout` | Apply a specific template |
| `photobook_auto_layout` | Smart auto-layout with spaced templates |

### Preview & Validation
| Tool | Description |
|------|-------------|
| `photobook_generate_preview` | Generate interactive HTML preview, optionally open in browser |
| `photobook_validate` | Check for errors and warnings |

### AI Skills & Preferences
| Tool | Description |
|------|-------------|
| `photobook_list_skills` | List available AI skills (SKILL.md workflows) |
| `photobook_get_skill` | Get full skill content |
| `photobook_get_preferences` | Get user preferences (layouts, fonts, print defaults) |
| `photobook_get_agent_context` | Full context: preferences + matched skills + inspirations |

### Print Services (info only)
| Tool | Description |
|------|-------------|
| `photobook_list_print_services` | List services and products with pricing |
| `photobook_estimate_cost` | Estimate printing cost for current project |

## Resources (6)

| URI | Description |
|-----|-------------|
| `photobook://project/current` | Full project document (JSON) |
| `photobook://skills` | All AI skills (Markdown) |
| `photobook://preferences` | User preferences (JSON) |
| `photobook://templates` | Layout templates (JSON) |
| `photobook://inspirations` | Inspiration library (JSON) |
| `photobook://print-services` | Print service profiles (JSON) |

## Prompts (2)

| Prompt | Description |
|--------|-------------|
| `create-photobook` | Guided workflow: create project → import → layout → preview |
| `review-and-adjust` | Review current book, suggest and apply improvements |

## Example Conversation

```
You: Create a photobook from my vacation photos at ~/Photos/vacation
     Call it "Vacation 2025" and use A4 portrait.

Claude: I'll use the create-photobook workflow.
        [calls photobook_get_agent_context]
        [calls photobook_create_project name="Vacation 2025" size="21x30cm"]
        [calls photobook_import_photos folder="~/Photos/vacation"]
        → Imported 303 photos in 2 collections
        [calls photobook_auto_layout]
        → 34 pages created, 303 photos placed
        [calls photobook_generate_preview open=true]
        → Preview opened in browser

        Your Vacation 2025 photobook is ready:
        - 303 photos across 2 collections
        - 34 pages in 17 spreads
        - A4 portrait (210×300mm), layflat binding
        - Preview is open in your browser
```

## Architecture

```
MCP Client (Claude Desktop)
       │ stdio (JSON-RPC)
       ▼
@photobook/mcp (this package)
       ├── tools.ts      — 16 tool registrations
       ├── resources.ts  — 6 resources + 2 prompts
       └── index.ts      — server setup, state management
       │
       ▼
@photobook/core ──=@photobook/print
       ├── Document model, layout engine, photo import
       ├── Skills loader, preferences, inspirations
       └── HTML preview generator
       │
       ▼
photobook.json (project file on disk)
```
