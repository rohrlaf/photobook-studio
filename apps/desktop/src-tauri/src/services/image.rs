use anyhow::{Context, Result};
use image::GenericImageView;
use rayon::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::commands::photos::{PhotoImportResult, PhotoInfo, PhotoMetadata};

const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "tiff", "tif", "webp", "heic", "heif"];

// ============================================================================
// Photo Import
// ============================================================================

pub async fn import_photos_from_directory(
    source_dir: &Path,
    project_root: &Path,
    collection_name: Option<&str>,
    recursive: bool,
    generate_thumbnails: bool,
) -> Result<Vec<PhotoImportResult>> {
    let mut results = Vec::new();

    // Check if source has subdirectories
    let has_subdirs = fs::read_dir(source_dir)
        .context("Failed to read source directory")?
        .filter_map(|e| e.ok())
        .any(|e| e.path().is_dir());

    if has_subdirs && recursive {
        // Import each subdirectory as a separate collection
        for entry in fs::read_dir(source_dir).context("Failed to read source directory")? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                let name = entry.file_name().to_string_lossy().to_string();
                let result = import_single_folder(&path, project_root, Some(&name), generate_thumbnails).await?;
                if result.imported > 0 {
                    results.push(result);
                }
            }
        }

        // Also check for images in the root
        let root_result = import_single_folder(source_dir, project_root, collection_name, generate_thumbnails).await?;
        if root_result.imported > 0 {
            results.insert(0, root_result);
        }
    } else {
        // Single folder import
        let name = collection_name
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                source_dir
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "imported".to_string())
            });
        let result = import_single_folder(source_dir, project_root, Some(&name), generate_thumbnails).await?;
        results.push(result);
    }

    Ok(results)
}

async fn import_single_folder(
    dir: &Path,
    project_root: &Path,
    collection_name: Option<&str>,
    generate_thumbnails: bool,
) -> Result<PhotoImportResult> {
    let name = collection_name
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            dir.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "collection".to_string())
        });

    let relative_dir = dir
        .strip_prefix(project_root)
        .unwrap_or(dir)
        .to_string_lossy()
        .to_string();

    let mut result = PhotoImportResult {
        collection_name: name,
        collection_path: relative_dir,
        imported: 0,
        skipped: 0,
        errors: Vec::new(),
        photos: Vec::new(),
    };

    let entries: Vec<PathBuf> = WalkDir::new(dir)
        .max_depth(1)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.path().to_path_buf())
        .filter(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .map(|e| IMAGE_EXTENSIONS.contains(&e.to_lowercase().as_str()))
                .unwrap_or(false)
        })
        .collect();

    for path in entries {
        match extract_photo_info(&path).await {
            Ok(mut info) => {
                // Make path relative to project root
                if let Ok(rel_path) = path.strip_prefix(project_root) {
                    info.path = rel_path.to_string_lossy().to_string();
                }

                // Generate thumbnail if requested
                if generate_thumbnails {
                    let thumb_dir = project_root.join("thumbnails");
                    if let Err(e) = generate_thumbnail(&path, &thumb_dir, 400).await {
                        result.errors.push(format!("Thumbnail failed for {}: {}", info.filename, e));
                    }
                }

                result.photos.push(info);
                result.imported += 1;
            }
            Err(e) => {
                result.errors.push(format!("{}: {}", path.display(), e));
                result.skipped += 1;
            }
        }
    }

    Ok(result)
}

// ============================================================================
// Photo Metadata Extraction
// ============================================================================

pub async fn extract_photo_info(path: &Path) -> Result<PhotoInfo> {
    let img = image::open(path)
        .context(format!("Failed to open image: {}", path.display()))?;
    let (width, height) = img.dimensions();

    let filename = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    // Extract EXIF metadata
    let metadata = extract_exif(path).ok();

    Ok(PhotoInfo {
        id: uuid::Uuid::new_v4().to_string(),
        path: path.to_string_lossy().to_string(),
        filename,
        width,
        height,
        aspect_ratio: width as f64 / height as f64,
        metadata,
    })
}

fn extract_exif(path: &Path) -> Result<PhotoMetadata> {
    use exif::{In, Tag};

    let file = fs::File::open(path)?;
    let mut bufreader = std::io::BufReader::new(&file);
    let exif_reader = exif::Reader::new();
    let exif = exif_reader.read_from_container(&mut bufreader)?;

    let mut metadata = PhotoMetadata {
        date_taken: None,
        camera: None,
        lens: None,
        focal_length: None,
        aperture: None,
        iso: None,
        shutter_speed: None,
        gps_latitude: None,
        gps_longitude: None,
    };

    // Date taken
    if let Some(field) = exif.get_field(Tag::DateTimeOriginal, In::PRIMARY) {
        metadata.date_taken = Some(field.display_value().to_string());
    }

    // Camera make & model
    let make = exif
        .get_field(Tag::Make, In::PRIMARY)
        .map(|f| f.display_value().to_string());
    let model = exif
        .get_field(Tag::Model, In::PRIMARY)
        .map(|f| f.display_value().to_string());
    metadata.camera = match (make, model) {
        (Some(m), Some(mo)) => Some(format!("{} {}", m, mo)),
        (Some(m), None) => Some(m),
        (None, Some(mo)) => Some(mo),
        (None, None) => None,
    };

    // Lens
    if let Some(field) = exif.get_field(Tag::LensModel, In::PRIMARY) {
        metadata.lens = Some(field.display_value().to_string());
    }

    // Focal length
    if let Some(field) = exif.get_field(Tag::FocalLength, In::PRIMARY) {
        if let exif::Value::Rational(ref v) = field.value {
            if v.len() > 0 {
                metadata.focal_length = Some(v[0].to_f64());
            }
        }
    }

    // Aperture (F-number)
    if let Some(field) = exif.get_field(Tag::FNumber, In::PRIMARY) {
        if let exif::Value::Rational(ref v) = field.value {
            if v.len() > 0 {
                metadata.aperture = Some(v[0].to_f64());
            }
        }
    }

    // ISO
    if let Some(field) = exif.get_field(Tag::PhotographicSensitivity, In::PRIMARY) {
        if let exif::Value::Short(ref v) = field.value {
            if v.len() > 0 {
                metadata.iso = Some(v[0] as u32);
            }
        }
    }

    // Shutter speed (exposure time)
    if let Some(field) = exif.get_field(Tag::ExposureTime, In::PRIMARY) {
        metadata.shutter_speed = Some(field.display_value().to_string());
    }

    // GPS
    if let Some(field) = exif.get_field(Tag::GPSLatitude, In::PRIMARY) {
        if let exif::Value::Rational(ref v) = field.value {
            if v.len() >= 3 {
                let d = v[0].to_f64();
                let m = v[1].to_f64();
                let s = v[2].to_f64();
                metadata.gps_latitude = Some(d + m / 60.0 + s / 3600.0);
            }
        }
    }

    if let Some(field) = exif.get_field(Tag::GPSLongitude, In::PRIMARY) {
        if let exif::Value::Rational(ref v) = field.value {
            if v.len() >= 3 {
                let d = v[0].to_f64();
                let m = v[1].to_f64();
                let s = v[2].to_f64();
                metadata.gps_longitude = Some(d + m / 60.0 + s / 3600.0);
            }
        }
    }

    Ok(metadata)
}

// ============================================================================
// Thumbnail Generation
// ============================================================================

pub async fn generate_thumbnail(
    source: &Path,
    output_dir: &Path,
    size: u32,
) -> Result<String> {
    fs::create_dir_all(output_dir)
        .context("Failed to create thumbnail directory")?;

    let img = image::open(source)
        .context(format!("Failed to open image: {}", source.display()))?;

    let thumb = img.thumbnail(size, size);

    let filename = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "thumb".to_string());
    let stem = Path::new(&filename)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "thumb".to_string());

    let output_path = output_dir.join(format!("{}_thumb.jpg", stem));
    thumb
        .save_with_format(&output_path, image::ImageFormat::Jpeg)
        .context("Failed to save thumbnail")?;

    Ok(output_path.to_string_lossy().to_string())
}

pub async fn generate_thumbnails_batch(
    photos: &[String],
    output_dir: &Path,
    size: u32,
) -> (Vec<String>, Vec<String>) {
    fs::create_dir_all(output_dir).ok();

    let results: Vec<Result<String, String>> = photos
        .par_iter()
        .map(|photo_path| {
            let source = PathBuf::from(photo_path);
            generate_thumbnail_sync(&source, output_dir, size)
                .map_err(|e| format!("{}: {}", photo_path, e))
        })
        .collect();

    let mut success = Vec::new();
    let mut errors = Vec::new();

    for result in results {
        match result {
            Ok(path) => success.push(path),
            Err(e) => errors.push(e),
        }
    }

    (success, errors)
}

fn generate_thumbnail_sync(source: &Path, output_dir: &Path, size: u32) -> Result<String> {
    let img = image::open(source)
        .context(format!("Failed to open image: {}", source.display()))?;

    let thumb = img.thumbnail(size, size);

    let filename = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "thumb".to_string());
    let stem = Path::new(&filename)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "thumb".to_string());

    let output_path = output_dir.join(format!("{}_thumb.jpg", stem));
    thumb
        .save_with_format(&output_path, image::ImageFormat::Jpeg)
        .context("Failed to save thumbnail")?;

    Ok(output_path.to_string_lossy().to_string())
}
