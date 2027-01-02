use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;
use tauri::command;

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportArgs {
    pub project_path: String,
    pub output_path: Option<String>,
    pub include_bleed: bool,
    pub crop_marks: bool,
    pub quality: Option<String>,
    /// Export inner pages as double-page spreads (one PDF page per spread)
    pub spreads: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportResult {
    pub success: bool,
    pub output_path: String,
    pub message: String,
    /// Cover PDF path (PDF export produces inner + cover as separate files)
    pub cover_path: Option<String>,
    /// Warnings collected during export (low dpi, missing photos, etc.)
    pub warnings: Option<Vec<String>>,
}

/// Resolve the path to the CLI entry point (packages/cli/dist/index.js).
///
/// The core PDF export relies on Node.js-only APIs (sharp, fs, pdf-lib) that
/// cannot run inside the WKWebView, so the desktop app delegates export to
/// the same CLI the terminal uses — guaranteeing identical output.
///
/// In development the CLI lives in the pnpm workspace three levels up from
/// this crate. A production bundle should ship the CLI as a sidecar instead
/// (shortcut: dev-only path resolution, upgrade when cutting a release build).
fn cli_path() -> Result<PathBuf, String> {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let cli = manifest_dir
        .join("../../../packages/cli/dist/index.js")
        .canonicalize()
        .map_err(|_| {
            "CLI not found at packages/cli/dist/index.js — run `pnpm build` first".to_string()
        })?;
    Ok(cli)
}

#[command]
pub async fn export_pdf(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let cli = cli_path()?;

    // The project file must be saved before export — the CLI reads it from
    // disk. The webview saves via save_project before invoking this command.
    if !project_path.join("photobook.json").exists() {
        return Err("Project file not found — save the project first".to_string());
    }

    let mut cmd = Command::new("node");
    cmd.arg(&cli)
        .arg("export")
        .arg("--format")
        .arg("pdf")
        .current_dir(&project_path);

    if args.spreads.unwrap_or(false) {
        cmd.arg("--spreads");
    }
    if args.include_bleed {
        cmd.arg("--bleed");
    }
    if args.crop_marks {
        cmd.arg("--crop-marks");
    }
    if let Some(ref output) = args.output_path {
        cmd.arg("--output").arg(output);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to spawn CLI export: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if !output.status.success() {
        return Err(format!(
            "Export failed: {}",
            if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            }
        ));
    }

    // Parse the CLI's stdout for the generated file paths. The CLI prints:
    //   Inner pages PDF: <path> (<n> pages)
    //   Cover PDF: <path>
    //   ⚠️ N warning(s): ... (followed by indented warning lines)
    let mut inner_path = String::new();
    let mut cover_path: Option<String> = None;
    let mut warnings: Vec<String> = Vec::new();
    let mut in_warnings = false;

    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Inner pages PDF: ") {
            inner_path = rest
                .split(" (")
                .next()
                .unwrap_or(rest)
                .trim()
                .to_string();
        } else if let Some(rest) = trimmed.strip_prefix("Cover PDF: ") {
            cover_path = Some(rest.trim().to_string());
        } else if trimmed.starts_with("⚠️") {
            in_warnings = true;
        } else if in_warnings && trimmed.is_empty() {
            in_warnings = false;
        } else if in_warnings {
            warnings.push(trimmed.to_string());
        }
    }

    if inner_path.is_empty() {
        return Err(format!(
            "Export completed but no output path found in CLI output: {}",
            stdout.trim()
        ));
    }

    Ok(ExportResult {
        success: true,
        output_path: inner_path,
        message: "PDF exported successfully".to_string(),
        cover_path,
        warnings: if warnings.is_empty() {
            None
        } else {
            Some(warnings)
        },
    })
}

#[command]
pub async fn export_idml(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let output_path = args
        .output_path
        .map(PathBuf::from)
        .unwrap_or_else(|| project_path.join("exports").join("photobook.idml"));

    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create exports directory: {}", e))?;
    }

    copy_photos_to_links(&project_path).await?;

    Ok(ExportResult {
        success: true,
        output_path: output_path.to_string_lossy().to_string(),
        message: "Photos copied to Links/. Use CLI or core library to generate the .idml file."
            .to_string(),
        cover_path: None,
        warnings: None,
    })
}

#[command]
pub async fn export_html(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let output_path = args
        .output_path
        .map(PathBuf::from)
        .unwrap_or_else(|| project_path.join("exports").join("preview.html"));

    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create exports directory: {}", e))?;
    }

    Ok(ExportResult {
        success: true,
        output_path: output_path.to_string_lossy().to_string(),
        message: "HTML export should be handled by frontend using @photobook/core".to_string(),
        cover_path: None,
        warnings: None,
    })
}

async fn copy_photos_to_links(project_path: &PathBuf) -> Result<(), String> {
    let links_dir = project_path.join("Links");
    std::fs::create_dir_all(&links_dir)
        .map_err(|e| format!("Failed to create Links directory: {}", e))?;

    let project_file = project_path.join("photobook.json");
    let content = std::fs::read_to_string(&project_file)
        .map_err(|e| format!("Failed to read project file: {}", e))?;
    let doc: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse project file: {}", e))?;

    if let Some(collections) = doc.get("collections").and_then(|c| c.as_array()) {
        for collection in collections {
            if let Some(photos) = collection.get("photos").and_then(|p| p.as_array()) {
                for photo in photos {
                    if let Some(photo_path) = photo.get("path").and_then(|p| p.as_str()) {
                        let source = project_path.join(photo_path);
                        if source.exists() {
                            if let Some(filename) = source.file_name() {
                                let dest = links_dir.join(filename);
                                let _ = std::fs::copy(&source, &dest);
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(())
}
