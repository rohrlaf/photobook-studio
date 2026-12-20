use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::command;

use crate::services::pdf as pdf_service;

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportArgs {
    pub project_path: String,
    pub output_path: Option<String>,
    pub include_bleed: bool,
    pub crop_marks: bool,
    pub quality: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportResult {
    pub success: bool,
    pub output_path: String,
    pub message: String,
}

#[command]
pub async fn export_pdf(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let output_path = args.output_path
        .map(PathBuf::from)
        .unwrap_or_else(|| project_path.join("exports").join("photobook.pdf"));

    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create exports directory: {}", e))?;
    }

    pdf_service::generate_pdf(&project_path, &output_path, args.include_bleed, args.crop_marks)
        .await
        .map_err(|e| e.to_string())?;

    Ok(ExportResult {
        success: true,
        output_path: output_path.to_string_lossy().to_string(),
        message: "PDF exported successfully".to_string(),
    })
}

#[command]
pub async fn export_idml(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let output_path = args.output_path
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
        message: "Photos copied to Links/. Use CLI or core library to generate the .idml file.".to_string(),
    })
}

#[command]
pub async fn export_html(args: ExportArgs) -> Result<ExportResult, String> {
    let project_path = PathBuf::from(&args.project_path);
    let output_path = args.output_path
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
