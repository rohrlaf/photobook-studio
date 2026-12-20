use anyhow::Result;
use notify::{Event, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc::channel;
use tokio::sync::broadcast;

/// File system watcher for photo directories.
/// Emits events when photos are added, modified, or removed.
pub struct PhotoWatcher {
    tx: broadcast::Sender<WatchEvent>,
}

#[derive(Debug, Clone)]
pub enum WatchEvent {
    PhotoAdded(String),
    PhotoModified(String),
    PhotoRemoved(String),
    ProjectChanged(String),
}

impl PhotoWatcher {
    pub fn new() -> Self {
        let (tx, _rx) = broadcast::channel(100);
        Self { tx }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<WatchEvent> {
        self.tx.subscribe()
    }

    pub async fn watch_directory(&self, path: &Path) -> Result<()> {
        let (tx, rx) = channel();
        let event_tx = self.tx.clone();
        let watch_path = path.to_path_buf();

        let mut watcher = notify::recommended_watcher(move |res| {
            match res {
                Ok(event) => {
                    let _ = tx.send(event);
                }
                Err(e) => {
                    eprintln!("Watch error: {:?}", e);
                }
            }
        })?;

        watcher.watch(path, RecursiveMode::Recursive)?;

        // Spawn task to process events
        tokio::spawn(async move {
            loop {
                match rx.recv() {
                    Ok(event) => {
                        process_event(event, &watch_path, &event_tx);
                    }
                    Err(_) => break,
                }
            }
        });

        // Keep watcher alive
        std::mem::forget(watcher);

        Ok(())
    }
}

fn process_event(event: Event, _base_path: &Path, tx: &broadcast::Sender<WatchEvent>) {
    use notify::EventKind;

    for path in event.paths {
        let path_str = path.to_string_lossy().to_string();

        // Check if it's an image file
        let is_image = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| {
                ["jpg", "jpeg", "png", "tiff", "tif", "webp", "heic"]
                    .contains(&e.to_lowercase().as_str())
            })
            .unwrap_or(false);

        // Check if it's the project file
        let is_project = path
            .file_name()
            .map(|n| n.to_string_lossy() == "photobook.json")
            .unwrap_or(false);

        match event.kind {
            EventKind::Create(_) => {
                if is_image {
                    let _ = tx.send(WatchEvent::PhotoAdded(path_str));
                } else if is_project {
                    let _ = tx.send(WatchEvent::ProjectChanged(path_str));
                }
            }
            EventKind::Modify(_) => {
                if is_image {
                    let _ = tx.send(WatchEvent::PhotoModified(path_str));
                } else if is_project {
                    let _ = tx.send(WatchEvent::ProjectChanged(path_str));
                }
            }
            EventKind::Remove(_) => {
                if is_image {
                    let _ = tx.send(WatchEvent::PhotoRemoved(path_str));
                }
            }
            _ => {}
        }
    }
}
