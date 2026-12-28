# Photobook Studio

AI-native photobook creation: build books programmatically with AI agents via CLI or MCP, refine them visually in a desktop editor, and export print-ready PDFs. Print-service profiles (e.g. Saal Digital "Fotobuch 21 × 28") define page sizes, bindings, and paper options.

## Features

- **Agent-native** — a CLI (`photobook`) and an MCP server (`photobook-mcp`, 26 tools) let coding agents create projects, import photos, auto-layout spreads, fill pages, and export PDFs
- **Visual editor** — Tauri 2 desktop app (macOS) with a React canvas editor: drag-and-drop photos, frame controls on canvas (aspect ratio, image fit, rotation, crop mode), inline text editing, undo/redo
- **Open document format** — every project is a folder with a `photobook.json` document plus your photos: plain JSON, diffable in Git, no proprietary formats, no lock-in. Agents do the heavy lifting (import, layout, fill); you do the final visual pass
- **Print-ready PDF export** — bleed extension, embedded fonts, EXIF-aware image rotation, and a wrap-around cover (back · spine · front) whose spine width and dimensions match Saal Digital's configurator data
- **Photo tracking** — every photo knows which pages it appears on; jump from the sidebar to any placement
- **Print cost estimates** — print-service profiles (Saal Digital) with cost calculation

![Photobook Studio editor — spread canvas with frame controls, pages panel, and toolbar](docs/screenshot.png)

## Example agent session

The screenshot above is the studio app — for reviewing and hands-on tweaking. The conversation with the agent happens in your coding tool of choice (CLI or MCP host); a typical exchange looks like this:

```text
You: Build me a photobook from the photos in ~/Photos/iceland — around 50
pages, chronological, the landscapes large, and a map of the route up
front. Surprise me with the cover.

Agent: I'll import and cull the 480 photos, lay out ~50 pages
chronologically with the landscapes full-width and a route-map opener, and
propose three cover candidates. The draft lands in iceland-book/ as plain
JSON — open it in Studio, mark the spreads you like, and I'll rework the
rest around your feedback.
```

## Repository layout

```
apps/desktop/          Tauri 2 desktop app (macOS, WKWebView)
packages/
  types/               Shared TypeScript types
  core/                Document model, layout engine, PDF export (sharp + pdf-lib)
  cli/                 `photobook` command-line interface
  mcp/                 `photobook-mcp` Model Context Protocol server
  print/               Print-service profiles and cost estimates
  ui/                  React editor UI (Vite + Tailwind)
e2e/                   Playwright end-to-end tests
scripts/               Development verification scripts
```

## Quick start

### Prerequisites

- Node.js ≥ 20 and pnpm 9
- Rust (only for the desktop app): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`

### Build

```bash
pnpm install
pnpm build            # build all packages
```

### CLI

```bash
# Create a project and import photos (subfolders are scanned by default)
node packages/cli/dist/index.js init my-book --size 21x30cm
node packages/cli/dist/index.js add my-book ~/Photos/trip

# Layout, fill, and export
node packages/cli/dist/index.js layout my-book --auto
node packages/cli/dist/index.js export my-book
```

Page size presets: `20x20cm`, `30x30cm`, `21x30cm` (A4), `15x20cm`, `25x25cm`, `30x20cm` — or pass `--width`/`--height` in points for custom sizes (the desktop app additionally offers a Saal Fotobuch 21 × 28 preset).

Run `photobook --help` (or `node packages/cli/dist/index.js --help`) for all commands: `init`, `add`, `list`, `layout`, `templates`, `export`, `preview`, `status`, `validate`, `skills`.

### Desktop app

```bash
cd apps/desktop
npx tauri dev         # development mode with hot reload
npx tauri build       # production bundle
```

### MCP server (for AI agents)

```bash
pnpm --filter @photobook/mcp build
node packages/mcp/dist/index.js
```

Add to your agent's MCP config (see `packages/mcp/claude-desktop-config.json.example`):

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

## Document format

A project is a directory containing `photobook.json` and a `photos/` folder. The document describes page size, spreads, pages, frames (image/text), and photo placements — all plain JSON, diffable and mergeable in Git. The wrap-around cover is mandatory: back cover, spine, and front cover panels, with the spine width derived from the content page count.

## PDF export & print services

Exports produce two PDFs: inner pages (single pages or spreads) and a wrap-around cover, with bleed extension, embedded fonts, and EXIF-aware image rotation. Edge-touching photos extend through bleed and cover overhang so trimming never leaves white slivers.

### Print service support

| Service | Product | Status |
|---|---|---|
| Saal Digital | Fotobuch 21 × 28, standard 368 g/m² photo paper | **Lightly tested** — PDF export & web upload/import verified; cover width/height matched to Saal's configurator data (spine scales with page count) |
| Pixum | Photo Book profiles defined | Not yet tested |
| WhiteWall | Photo Book profiles defined | Not yet tested |

Support is community-driven: profiles live in `packages/print/src/index.ts`. If you test another service or paper stock, please share the exact dimensions and we'll add them. Cover geometry (spine width formula, board overhang) currently models Saal's 21 × 28 cm book; other products may need their own parameters.

## Roadmap

- Photo culling companion tool (photocull) — preselect keeps before layout
- More print-service profiles and paper stocks, with verified dimensions
- Windows and Linux desktop builds
- More layout templates and style-matched auto-fill

## Development

```bash
pnpm dev                              # all packages in watch mode
pnpm --filter @photobook/ui dev       # UI only (http://localhost:3000)
cd packages/core && npx vitest run    # core tests
cd packages/ui && npx tsc --noEmit    # UI typecheck
npx playwright test                   # e2e tests
```

## License

MIT — see [LICENSE](LICENSE).
