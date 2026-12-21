use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{command, AppHandle, Emitter};
use notify::{RecursiveMode, Watcher};

#[derive(Debug, Serialize, Deserialize)]
pub struct ProjectInfo {
    pub name: String,
    pub path: String,
    pub title: String,
    pub created: String,
    pub modified: String,
    pub photo_count: usize,
    pub page_count: usize,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateProjectArgs {
    pub name: String,
    pub directory: String,
    pub page_width: f64,
    pub page_height: f64,
    pub bleed: f64,
    pub facing_pages: bool,
    pub binding: String,
    pub author: Option<String>,
}

#[command]
pub async fn create_project(args: CreateProjectArgs) -> Result<ProjectInfo, String> {
    let project_name = args.name.clone();
    let project_dir = PathBuf::from(&args.directory).join(&project_name);

    // Create project directory structure
    fs::create_dir_all(&project_dir)
        .map_err(|e| format!("Failed to create project directory: {}", e))?;
    fs::create_dir_all(project_dir.join("Links"))
        .map_err(|e| format!("Failed to create Links directory: {}", e))?;
    fs::create_dir_all(project_dir.join("photos"))
        .map_err(|e| format!("Failed to create photos directory: {}", e))?;
    fs::create_dir_all(project_dir.join("thumbnails"))
        .map_err(|e| format!("Failed to create thumbnails directory: {}", e))?;
    fs::create_dir_all(project_dir.join("exports"))
        .map_err(|e| format!("Failed to create exports directory: {}", e))?;

    // Create initial photobook.json
    let now = chrono::Utc::now().to_rfc3339();
    let ts = chrono::Utc::now().timestamp_millis();
    // Every book has a mandatory wrap-around cover (back + spine + front).
    // Cover panels are not counted toward the page count:
    // 0 = back cover (left), -1 = spine (middle), -2 = front cover (right).
    let doc = serde_json::json!({
        "version": "0.1.0",
        "meta": {
            "title": project_name,
            "author": args.author,
            "created": now,
            "modified": now,
            "generator": "photobook-desktop"
        },
        "page": {
            "width": args.page_width,
            "height": args.page_height,
            "bleed": args.bleed,
            "facingPages": args.facing_pages,
            "binding": args.binding
        },
        "hasCover": true,
        "spineWidth": 10.0,
        "collections": [],
        "spreads": [{
            "id": format!("spread-cover-{}", ts),
            "type": "cover",
            "pages": [
                { "id": format!("page-backcover-{}", ts), "number": 0, "frames": [] },
                { "id": format!("page-spine-{}", ts), "number": -1, "frames": [] },
                { "id": format!("page-frontcover-{}", ts), "number": -2, "frames": [] }
            ]
        }],
        "resources": {
            "fonts": [],
            "colors": [],
            "paragraphStyles": [],
            "characterStyles": []
        },
        "components": []
    });

    let project_file = project_dir.join("photobook.json");
    fs::write(
        &project_file,
        serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Failed to write project file: {}", e))?;

    // Create .gitignore
    let gitignore = "node_modules/\nthumbnails/\nexports/*.pdf\n.DS_Store\n";
    fs::write(project_dir.join(".gitignore"), gitignore)
        .map_err(|e| format!("Failed to write .gitignore: {}", e))?;

    Ok(ProjectInfo {
        name: project_name.clone(),
        path: project_dir.to_string_lossy().to_string(),
        title: project_name,
        created: now.clone(),
        modified: now,
        photo_count: 0,
        page_count: 0,
    })
}

/// Count content pages (cover panels and non-positive page numbers excluded).
fn count_content_pages(doc: &serde_json::Value) -> usize {
    doc.get("spreads")
        .and_then(|s| s.as_array())
        .map(|spreads| {
            spreads
                .iter()
                .filter(|s| s.get("type").and_then(|t| t.as_str()) != Some("cover"))
                .map(|s| {
                    s.get("pages")
                        .and_then(|p| p.as_array())
                        .map(|pages| {
                            pages
                                .iter()
                                .filter(|p| p.get("number").and_then(|n| n.as_i64()).unwrap_or(0) > 0)
                                .count()
                        })
                        .unwrap_or(0)
                })
                .sum()
        })
        .unwrap_or(0)
}

/// The wrap-around cover is mandatory: ensure the document has a cover spread
/// at position 0, hasCover=true, and a spine width matching the page count.
/// Existing cover panels (and their frames) are preserved. Migrates older
/// documents that lack a cover (in memory; persisted on the next save).
fn ensure_cover(doc: &mut serde_json::Value) {
    let page_count = count_content_pages(doc);
    // Must match calculateSpineWidth() in packages/core/src/document/cover.ts
    // (Saal least-squares fit: 59 + 0.52 pt per page) so the editor and the
    // CLI/MCP print exports agree on the cover wrap geometry.
    let spine_width = (59.0 + 0.52 * page_count as f64).round();
    let old_spine_width = doc.get("spineWidth").and_then(|v| v.as_f64()).unwrap_or(0.0);

    // Spine-panel frames are center-anchored: when the spine width changes,
    // shift them by half the delta so a frame centered on the old spine stays
    // centered on the new one (mirrors recalculateSpineWidth in core).
    if old_spine_width > 0.0 && (spine_width - old_spine_width).abs() > f64::EPSILON {
        let shift = (spine_width - old_spine_width) / 2.0;
        if let Some(spreads) = doc.get_mut("spreads").and_then(|s| s.as_array_mut()) {
            for spread in spreads.iter_mut() {
                if spread.get("type").and_then(|t| t.as_str()) != Some("cover") {
                    continue;
                }
                if let Some(pages) = spread.get_mut("pages").and_then(|p| p.as_array_mut()) {
                    for page in pages.iter_mut() {
                        if page.get("number").and_then(|n| n.as_i64()) != Some(-1) {
                            continue;
                        }
                        if let Some(frames) = page.get_mut("frames").and_then(|f| f.as_array_mut()) {
                            for frame in frames.iter_mut() {
                                if let Some(x) = frame.get("x").and_then(|v| v.as_f64()) {
                                    frame["x"] = serde_json::json!(x + shift);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    let doc_title = doc
        .get("meta")
        .and_then(|m| m.get("title"))
        .and_then(|t| t.as_str())
        .unwrap_or("Photobook")
        .to_string();
    let page_height = doc
        .get("page")
        .and_then(|p| p.get("height"))
        .and_then(|h| h.as_f64())
        .unwrap_or(850.0);

    let cover_pos = doc
        .get("spreads")
        .and_then(|s| s.as_array())
        .and_then(|spreads| {
            spreads
                .iter()
                .position(|s| s.get("type").and_then(|t| t.as_str()) == Some("cover"))
        });

    if let Some(obj) = doc.as_object_mut() {
        obj.insert("hasCover".to_string(), serde_json::Value::Bool(true));
        obj.insert("spineWidth".to_string(), serde_json::json!(spine_width));

        if let Some(spreads) = obj.get_mut("spreads").and_then(|s| s.as_array_mut()) {
            match cover_pos {
                Some(0) => {} // already at position 0
                Some(pos) => {
                    // Move the existing cover spread (with its frames) to position 0
                    let cover = spreads.remove(pos);
                    spreads.insert(0, cover);
                }
                None => {
                    let ts = chrono::Utc::now().timestamp_millis();
                    let cover = serde_json::json!({
                        "id": format!("spread-cover-{}", ts),
                        "type": "cover",
                        "pages": [
                            { "id": format!("page-backcover-{}", ts), "number": 0, "frames": [] },
                            { "id": format!("page-spine-{}", ts), "number": -1, "frames": [] },
                            { "id": format!("page-frontcover-{}", ts), "number": -2, "frames": [] }
                        ]
                    });
                    spreads.insert(0, cover);
                }
            }

            // Default vertical spine text as a real rotated text frame —
            // mirrors core's createSpineTextFrame. Added when the spine
            // panel is empty so every base photobook has one.
            if let Some(cover) = spreads.get_mut(0) {
                if cover.get("type").and_then(|t| t.as_str()) == Some("cover") {
                    let title = doc_title.clone();
                    let page_h = page_height;
                    let spine_w = spine_width;
                    if let Some(pages) = cover.get_mut("pages").and_then(|p| p.as_array_mut()) {
                        for page in pages.iter_mut() {
                            if page.get("number").and_then(|n| n.as_i64()) == Some(-1) {
                                let empty = page
                                    .get("frames")
                                    .and_then(|f| f.as_array())
                                    .map(|f| f.is_empty())
                                    .unwrap_or(true);
                                if empty {
                                    let ts = chrono::Utc::now().timestamp_millis();
                                    let w = (page_h * 0.5).min(260.0);
                                    let h = 16.0;
                                    let year = chrono::Utc::now().format("%Y").to_string();
                                    let frame = serde_json::json!({
                                        "id": format!("frame-spinetext-{}", ts),
                                        "type": "text",
                                        "x": (spine_w - w) / 2.0,
                                        "y": (page_h - h) / 2.0,
                                        "width": w,
                                        "height": h,
                                        "rotation": 90,
                                        "zIndex": 1,
                                        "content": {
                                            "type": "text",
                                            "text": format!("{} · {}", title, year),
                                            "fontSize": 9,
                                            "fontFamily": "Helvetica, sans-serif",
                                            "fontWeight": "normal",
                                            "fontStyle": "normal",
                                            "textAlign": "center",
                                            "color": "#888888"
                                        }
                                    });
                                    if let Some(frames) = page.get_mut("frames").and_then(|f| f.as_array_mut()) {
                                        frames.push(frame);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// Keeps the active project watcher alive; replaced when a new project is watched.
static PROJECT_WATCHER: Mutex<Option<notify::RecommendedWatcher>> = Mutex::new(None);

/// Watch the project's photobook.json and emit a "project-changed" event
/// (payload: file path) whenever it is modified — e.g. by the MCP server,
/// CLI, git, or another app. The frontend shows a reload banner.
#[command]
pub async fn watch_project(app: AppHandle, path: String) -> Result<(), String> {
    let project_dir = PathBuf::from(&path);
    let target = project_dir.join("photobook.json");
    // macOS (FSEvents) reports canonical paths — e.g. /private/tmp/... when the
    // project lives under /tmp (a symlink). Comparing raw paths would silently
    // drop every event, so compare canonicalized forms on both sides.
    let target_canon = target.canonicalize().unwrap_or_else(|_| target.clone());
    let watch_dir_canon = project_dir.canonicalize().unwrap_or_else(|_| project_dir.clone());

    // Stop the previous watcher (dropping it detaches the OS watch)
    {
        let mut guard = PROJECT_WATCHER.lock().map_err(|e| e.to_string())?;
        *guard = None;
    }

    let emit_app = app.clone();
    let mut last_emit = Instant::now() - Duration::from_secs(10);
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        eprintln!("[watch] event: {:?} {:?}", event.kind, event.paths);
        let hit = event.paths.iter().any(|p| {
            p == &target
                || p.canonicalize()
                    .map(|c| c == target_canon)
                    .unwrap_or(false)
        });
        if !hit {
            return;
        }
        match event.kind {
            notify::EventKind::Modify(_) | notify::EventKind::Create(_) => {}
            _ => return,
        }
        // Debounce: at most one event per 500ms (writes come in bursts)
        if last_emit.elapsed() < Duration::from_millis(500) {
            return;
        }
        last_emit = Instant::now();
        eprintln!("[watch] emitting project-changed for {:?}", target);
        let _ = emit_app.emit("project-changed", target.to_string_lossy().to_string());
    })
    .map_err(|e| format!("Failed to create watcher: {e}"))?;

    // Watch the canonical dir too, so events are delivered regardless of
    // which form (symlinked or canonical) the OS reports.
    watcher
        .watch(&watch_dir_canon, RecursiveMode::NonRecursive)
        .map_err(|e| format!("Failed to watch project: {e}"))?;
    if watch_dir_canon != project_dir {
        let _ = watcher.watch(&project_dir, RecursiveMode::NonRecursive);
    }

    let mut guard = PROJECT_WATCHER.lock().map_err(|e| e.to_string())?;
    *guard = Some(watcher);
    Ok(())
}

#[command]
pub async fn load_project(path: String) -> Result<serde_json::Value, String> {
    let project_file = PathBuf::from(&path).join("photobook.json");

    if !project_file.exists() {
        return Err(format!("Not a photobook project: {}", path));
    }

    let content = fs::read_to_string(&project_file)
        .map_err(|e| format!("Failed to read project file: {}", e))?;

    let doc: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse project file: {}", e))?;

    // Unwrap the "document" wrapper if present
    let mut inner = if let Some(inner) = doc.get("document") {
        inner.clone()
    } else {
        doc
    };

    // Migrate legacy documents: the wrap-around cover is mandatory
    ensure_cover(&mut inner);

    Ok(inner)
}

#[command]
pub async fn save_project(path: String, document: serde_json::Value) -> Result<(), String> {
    let project_file = PathBuf::from(&path).join("photobook.json");

    // Update modified timestamp
    let mut doc = document;
    if let Some(obj) = doc.as_object_mut() {
        if let Some(meta) = obj.get_mut("meta").and_then(|m| m.as_object_mut()) {
            meta.insert(
                "modified".to_string(),
                serde_json::Value::String(chrono::Utc::now().to_rfc3339()),
            );
        }
    }

    // Wrap in "document" key to match the file format
    let wrapped = serde_json::json!({ "document": doc });

    let content = serde_json::to_string_pretty(&wrapped)
        .map_err(|e| format!("Failed to serialize project: {}", e))?;

    fs::write(&project_file, content)
        .map_err(|e| format!("Failed to write project file: {}", e))?;

    Ok(())
}

#[command]
pub async fn list_projects(directory: String) -> Result<Vec<ProjectInfo>, String> {
    let dir = PathBuf::from(&directory);
    let mut projects = Vec::new();

    if !dir.exists() {
        return Ok(projects);
    }

    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();

        if path.is_dir() {
            let project_file = path.join("photobook.json");
            if project_file.exists() {
                if let Ok(content) = fs::read_to_string(&project_file) {
                    if let Ok(raw_doc) = serde_json::from_str::<serde_json::Value>(&content) {
                        // Unwrap the "document" wrapper if present
                        let doc = raw_doc.get("document").cloned().unwrap_or(raw_doc);
                        let meta = doc.get("meta").cloned().unwrap_or_default();
                        let _collections = doc
                            .get("collections")
                            .and_then(|c| c.as_array())
                            .map(|a| a.len())
                            .unwrap_or(0);

                        let photo_count: usize = doc
                            .get("collections")
                            .and_then(|c| c.as_array())
                            .map(|cols| {
                                cols.iter()
                                    .map(|col| {
                                        col.get("photos")
                                            .and_then(|p| p.as_array())
                                            .map(|p| p.len())
                                            .unwrap_or(0)
                                    })
                                    .sum()
                            })
                            .unwrap_or(0);

                        projects.push(ProjectInfo {
                            name: path
                                .file_name()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_default(),
                            path: path.to_string_lossy().to_string(),
                            title: meta
                                .get("title")
                                .and_then(|t| t.as_str())
                                .unwrap_or("Untitled")
                                .to_string(),
                            created: meta
                                .get("created")
                                .and_then(|t| t.as_str())
                                .unwrap_or("")
                                .to_string(),
                            modified: meta
                                .get("modified")
                                .and_then(|t| t.as_str())
                                .unwrap_or("")
                                .to_string(),
                            photo_count,
                            page_count: count_content_pages(&doc),
                        });
                    }
                }
            }
        }
    }

    Ok(projects)
}

/// Frontend diagnostic logging — forwards webview console messages to the
/// terminal so image load failures etc. are visible during development.
#[command]
pub fn log_frontend(level: String, message: String) {
    eprintln!("[frontend:{}] {}", level, message);
}
