use anyhow::{Context, Result};
use git2::{Repository, StatusOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Serialize, Deserialize)]
pub struct GitStatus {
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
pub struct GitLogEntry {
    pub hash: String,
    pub message: String,
    pub author: String,
    pub date: String,
}

// ============================================================================
// Repository Initialization
// ============================================================================

pub async fn init_repo(project_path: &Path, remote_url: Option<&str>) -> Result<()> {
    let repo = if project_path.join(".git").exists() {
        Repository::open(project_path)
            .context("Failed to open existing repository")?
    } else {
        Repository::init(project_path)
            .context("Failed to initialize repository")?
    };

    // Configure git user if not set
    let mut config = repo.config()?;
    if config.get_string("user.name").is_err() {
        config.set_str("user.name", "Photobook")?;
    }
    if config.get_string("user.email").is_err() {
        config.set_str("user.email", "photobook@local")?;
    }

    // Add remote if provided
    if let Some(url) = remote_url {
        match repo.find_remote("origin") {
            Ok(_) => {
                repo.remote_set_url("origin", url)?;
            }
            Err(_) => {
                repo.remote("origin", url)?;
            }
        }
    }

    // Create initial commit if repo is empty
    if repo.is_empty()? {
        let mut index = repo.index()?;
        index.add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)?;
        index.write()?;

        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;
        let sig = repo.signature()?;

        repo.commit(
            Some("HEAD"),
            &sig,
            &sig,
            "Initial photobook project",
            &tree,
            &[],
        )?;
    }

    Ok(())
}

// ============================================================================
// Status
// ============================================================================

pub async fn get_sync_status(project_path: &Path) -> Result<GitStatus> {
    let repo = match Repository::open(project_path) {
        Ok(r) => r,
        Err(_) => {
            return Ok(GitStatus {
                is_repo: false,
                has_remote: false,
                remote_url: None,
                branch: String::new(),
                ahead: 0,
                behind: 0,
                has_changes: false,
                changed_files: Vec::new(),
            });
        }
    };

    // Get current branch
    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(|s| s.to_string()))
        .unwrap_or_else(|| "main".to_string());

    // Check remote
    let remote_url = repo
        .find_remote("origin")
        .ok()
        .and_then(|r| r.url().map(|u| u.to_string()));
    let has_remote = remote_url.is_some();

    // Get status
    let mut opts = StatusOptions::new();
    opts.include_untracked(true);
    let statuses = repo.statuses(Some(&mut opts))?;

    let mut changed_files = Vec::new();
    let mut has_changes = false;

    for entry in statuses.iter() {
        let status = entry.status();
        if !status.is_empty() {
            has_changes = true;
            if let Some(path) = entry.path() {
                changed_files.push(path.to_string());
            }
        }
    }

    // Calculate ahead/behind (simplified - requires fetching first)
    let (ahead, behind) = calculate_ahead_behind(&repo, &branch).unwrap_or((0, 0));

    Ok(GitStatus {
        is_repo: true,
        has_remote,
        remote_url,
        branch,
        ahead,
        behind,
        has_changes,
        changed_files,
    })
}

fn calculate_ahead_behind(repo: &Repository, branch: &str) -> Result<(usize, usize)> {
    let local = repo.revparse_single(&format!("{}", branch))?;
    let remote = match repo.revparse_single(&format!("origin/{}", branch)) {
        Ok(r) => r,
        Err(_) => return Ok((0, 0)),
    };

    let (ahead, behind) = repo.graph_ahead_behind(local.id(), remote.id())?;
    Ok((ahead, behind))
}

// ============================================================================
// Push / Pull
// ============================================================================

pub async fn push_changes(project_path: &Path, message: &str) -> Result<()> {
    let repo = Repository::open(project_path)
        .context("Not a git repository")?;

    // Stage all changes
    let mut index = repo.index()?;
    index.add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)?;
    index.write()?;

    // Check if there are changes to commit
    let tree_id = index.write_tree()?;
    let tree = repo.find_tree(tree_id)?;

    let head = repo.head().ok();
    let parent_commit = head
        .as_ref()
        .and_then(|h| h.peel_to_commit().ok());

    let has_changes = match &parent_commit {
        Some(parent) => parent.tree_id() != tree_id,
        None => true,
    };

    if has_changes {
        let sig = repo.signature()?;
        let parents: Vec<&git2::Commit> = parent_commit.iter().collect();

        repo.commit(
            Some("HEAD"),
            &sig,
            &sig,
            message,
            &tree,
            &parents,
        )?;
    }

    // Push to remote
    let mut remote = repo
        .find_remote("origin")
        .context("No remote 'origin' configured")?;

    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(|s| s.to_string()))
        .unwrap_or_else(|| "main".to_string());

    let refspec = format!("refs/heads/{}:refs/heads/{}", branch, branch);
    remote.push(&[&refspec], None)?;

    Ok(())
}

pub async fn pull_changes(project_path: &Path) -> Result<()> {
    let repo = Repository::open(project_path)
        .context("Not a git repository")?;

    let mut remote = repo
        .find_remote("origin")
        .context("No remote 'origin' configured")?;

    // Fetch
    remote.fetch(&["main"], None, None)?;

    // Get the branch
    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(|s| s.to_string()))
        .unwrap_or_else(|| "main".to_string());

    let fetch_head = repo.find_reference("FETCH_HEAD")?;
    let fetch_commit = repo.reference_to_annotated_commit(&fetch_head)?;

    // Merge
    let (analysis, _) = repo.merge_analysis(&[&fetch_commit])?;

    if analysis.is_up_to_date() {
        return Ok(());
    }

    if analysis.is_fast_forward() {
        let refname = format!("refs/heads/{}", branch);
        let mut reference = repo.find_reference(&refname)?;
        reference.set_target(fetch_commit.id(), "Fast-forward")?;
        repo.set_head(&refname)?;
        repo.checkout_head(Some(git2::build::CheckoutBuilder::default().force()))?;
    } else if analysis.is_normal() {
        // Normal merge - commit the merge
        repo.merge(&[&fetch_commit], None, None)?;

        let mut index = repo.index()?;
        if index.has_conflicts() {
            return Err(anyhow::anyhow!("Merge conflicts detected. Please resolve manually."));
        }

        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;
        let sig = repo.signature()?;

        let head_commit = repo.head()?.peel_to_commit()?;
        let merge_commit = repo.find_commit(fetch_commit.id())?;

        repo.commit(
            Some("HEAD"),
            &sig,
            &sig,
            "Merge: sync from remote",
            &tree,
            &[&head_commit, &merge_commit],
        )?;

        repo.checkout_head(Some(git2::build::CheckoutBuilder::default().force()))?;
    }

    Ok(())
}

// ============================================================================
// Log
// ============================================================================

pub async fn get_log(project_path: &Path, limit: usize) -> Result<Vec<GitLogEntry>> {
    let repo = Repository::open(project_path)
        .context("Not a git repository")?;

    let mut revwalk = repo.revwalk()?;
    revwalk.push_head()?;

    let mut entries = Vec::new();

    for (i, oid) in revwalk.enumerate() {
        if i >= limit {
            break;
        }

        let oid = oid?;
        let commit = repo.find_commit(oid)?;

        let hash = commit.id().to_string()[..8].to_string();
        let message = commit.message().unwrap_or("").lines().next().unwrap_or("").to_string();
        let author = commit.author().name().unwrap_or("unknown").to_string();
        let time = commit.time();
        let date = chrono::DateTime::from_timestamp(time.seconds(), 0)
            .map(|d| d.format("%Y-%m-%d %H:%M").to_string())
            .unwrap_or_default();

        entries.push(GitLogEntry {
            hash,
            message,
            author,
            date,
        });
    }

    Ok(entries)
}
