use anyhow::{Context, Result};
use std::fs;
use std::path::Path;

/// Generate a PDF from a photobook project.
///
/// NOTE: This is a placeholder. Full PDF generation with image placement,
/// text rendering, and print-ready output is handled by:
/// 1. The TS-side @photobook/core HTML export + browser print-to-PDF
/// 2. The CLI's `photobook export` command
///
/// This Rust implementation will be expanded in a future phase to provide
/// native PDF generation using a more complete PDF library.
pub async fn generate_pdf(
    project_path: &Path,
    _output_path: &Path,
    _include_bleed: bool,
    _crop_marks: bool,
) -> Result<()> {
    // Read project file to validate it exists
    let project_file = project_path.join("photobook.json");
    let content = fs::read_to_string(&project_file)
        .context("Failed to read project file")?;
    let doc: serde_json::Value = serde_json::from_str(&content)
        .context("Failed to parse project file")?;

    let page_count = doc
        .get("spreads")
        .and_then(|s| s.as_array())
        .map(|spreads| {
            spreads
                .iter()
                .map(|s| {
                    s.get("pages")
                        .and_then(|p| p.as_array())
                        .map(|p| p.len())
                        .unwrap_or(0)
                })
                .sum::<usize>()
        })
        .unwrap_or(0);

    // For now, return an informative error directing users to the TS-side export
    anyhow::bail!(
        "Native PDF export is not yet implemented. \
         Found {} pages in project. \
         Please use the HTML export (photobook export --format html) \
         and print to PDF from your browser, or use the CLI: \
         photobook export --format pdf",
        page_count
    )
}
