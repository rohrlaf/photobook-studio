use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::command;

use crate::services::image as image_service;

#[derive(Debug, Serialize, Deserialize)]
pub struct PhotoImportResult {
    pub collection_name: String,
    pub collection_path: String,
    pub imported: usize,
    pub skipped: usize,
    pub errors: Vec<String>,
    pub photos: Vec<PhotoInfo>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PhotoInfo {
    pub id: String,
    pub path: String,
    pub filename: String,
    pub width: u32,
    pub height: u32,
    pub aspect_ratio: f64,
    pub metadata: Option<PhotoMetadata>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PhotoMetadata {
    pub date_taken: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length: Option<f64>,
    pub aperture: Option<f64>,
    pub iso: Option<u32>,
    pub shutter_speed: Option<String>,
    pub gps_latitude: Option<f64>,
    pub gps_longitude: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ImportPhotosArgs {
    pub source_dir: String,
    pub project_root: String,
    pub collection_name: Option<String>,
    pub recursive: bool,
    pub generate_thumbnails: bool,
}

#[command]
pub async fn import_photos(args: ImportPhotosArgs) -> Result<Vec<PhotoImportResult>, String> {
    let source = PathBuf::from(&args.source_dir);
    let project_root = PathBuf::from(&args.project_root);

    if !source.exists() {
        return Err(format!("Source directory not found: {}", args.source_dir));
    }

    let results = image_service::import_photos_from_directory(
        &source,
        &project_root,
        args.collection_name.as_deref(),
        args.recursive,
        args.generate_thumbnails,
    )
    .await
    .map_err(|e| e.to_string())?;

    Ok(results)
}

#[command]
pub async fn get_photo_metadata(path: String) -> Result<PhotoInfo, String> {
    let photo_path = PathBuf::from(&path);

    if !photo_path.exists() {
        return Err(format!("Photo not found: {}", path));
    }

    image_service::extract_photo_info(&photo_path)
        .await
        .map_err(|e| e.to_string())
}

#[command]
pub async fn generate_thumbnail(
    source_path: String,
    output_dir: String,
    size: Option<u32>,
) -> Result<String, String> {
    let source = PathBuf::from(&source_path);
    let output = PathBuf::from(&output_dir);
    let thumb_size = size.unwrap_or(400);

    image_service::generate_thumbnail(&source, &output, thumb_size)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct BatchThumbnailArgs {
    pub photos: Vec<String>,
    pub output_dir: String,
    pub size: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct BatchThumbnailResult {
    pub success: Vec<String>,
    pub errors: Vec<String>,
}

#[command]
pub async fn generate_thumbnails_batch(
    args: BatchThumbnailArgs,
) -> Result<BatchThumbnailResult, String> {
    let output_dir = PathBuf::from(&args.output_dir);
    let size = args.size.unwrap_or(400);

    let result = image_service::generate_thumbnails_batch(&args.photos, &output_dir, size).await;

    Ok(BatchThumbnailResult {
        success: result.0,
        errors: result.1,
    })
}
