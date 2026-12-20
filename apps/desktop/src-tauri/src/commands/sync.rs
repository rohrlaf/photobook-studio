use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::command;

use crate::services::git as git_service;

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncInitArgs {
    pub project_path: String,
    pub remote_url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncResult {
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncStatusResult {
    pub is_repo: bool,
    pub has_remote: bool,
    pub remote_url: Option<String>,
    pub branch: String,
    pub ahead: usize,
    pub behind: usize,
    pub has_changes: bool,
    pub changed_files: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncLogEntry {
    pub hash: String,
    pub message: String,
    pub author: String,
    pub date: String,
}

#[command]
pub async fn sync_init(args: SyncInitArgs) -> Result<SyncResult, String> {
    let project_path = PathBuf::from(&args.project_path);

    git_service::init_repo(&project_path, args.remote_url.as_deref())
        .await
        .map_err(|e| e.to_string())?;

    Ok(SyncResult {
        success: true,
        message: "Git repository initialized".to_string(),
    })
}

#[command]
pub async fn sync_status(project_path: String) -> Result<SyncStatusResult, String> {
    let path = PathBuf::from(&project_path);

    let status = git_service::get_sync_status(&path)
        .await
        .map_err(|e| e.to_string())?;

    Ok(SyncStatusResult {
        is_repo: status.is_repo,
        has_remote: status.has_remote,
        remote_url: status.remote_url,
        branch: status.branch,
        ahead: status.ahead,
        behind: status.behind,
        has_changes: status.has_changes,
        changed_files: status.changed_files,
    })
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncPushArgs {
    pub project_path: String,
    pub message: Option<String>,
}

#[command]
pub async fn sync_push(args: SyncPushArgs) -> Result<SyncResult, String> {
    let path = PathBuf::from(&args.project_path);
    let message = args.message.unwrap_or_else(|| {
        format!("photobook sync: {}", chrono::Utc::now().format("%Y-%m-%d %H:%M"))
    });

    git_service::push_changes(&path, &message)
        .await
        .map_err(|e| e.to_string())?;

    Ok(SyncResult {
        success: true,
        message: "Changes pushed successfully".to_string(),
    })
}

#[command]
pub async fn sync_pull(project_path: String) -> Result<SyncResult, String> {
    let path = PathBuf::from(&project_path);

    git_service::pull_changes(&path)
        .await
        .map_err(|e| e.to_string())?;

    Ok(SyncResult {
        success: true,
        message: "Changes pulled successfully".to_string(),
    })
}

#[command]
pub async fn sync_log(
    project_path: String,
    limit: Option<usize>,
) -> Result<Vec<SyncLogEntry>, String> {
    let path = PathBuf::from(&project_path);
    let limit = limit.unwrap_or(20);

    let entries = git_service::get_log(&path, limit)
        .await
        .map_err(|e| e.to_string())?;

    Ok(entries
        .into_iter()
        .map(|e| SyncLogEntry {
            hash: e.hash,
            message: e.message,
            author: e.author,
            date: e.date,
        })
        .collect())
}
