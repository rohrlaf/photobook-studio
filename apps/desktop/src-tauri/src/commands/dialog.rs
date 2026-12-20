use serde::{Deserialize, Serialize};
use tauri::command;
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Serialize, Deserialize)]
pub struct FileDialogResult {
    pub path: Option<String>,
    pub cancelled: bool,
}

#[command]
pub async fn open_folder_dialog(
    app: tauri::AppHandle,
    title: Option<String>,
    default_path: Option<String>,
) -> Result<FileDialogResult, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();

    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(&t);
    }
    if let Some(p) = default_path {
        builder = builder.set_directory(&p);
    }

    builder.pick_folder(move |folder_path| {
        let _ = tx.send(folder_path.map(|p| p.to_string()));
    });

    match rx.await {
        Ok(Some(path)) => Ok(FileDialogResult {
            path: Some(path),
            cancelled: false,
        }),
        Ok(None) => Ok(FileDialogResult {
            path: None,
            cancelled: true,
        }),
        Err(e) => Err(format!("Dialog error: {}", e)),
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OpenFileDialogArgs {
    pub title: Option<String>,
    pub default_path: Option<String>,
    pub filters: Option<Vec<FileFilter>>,
    pub multiple: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct FileFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[command]
pub async fn open_file_dialog(
    app: tauri::AppHandle,
    args: OpenFileDialogArgs,
) -> Result<FileDialogResult, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();

    let mut builder = app.dialog().file();
    if let Some(t) = args.title {
        builder = builder.set_title(&t);
    }
    if let Some(p) = args.default_path {
        builder = builder.set_directory(&p);
    }
    if let Some(filters) = args.filters {
        for f in filters {
            let exts: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
            builder = builder.add_filter(&f.name, &exts);
        }
    }

    if args.multiple {
        builder.pick_files(move |paths| {
            let _ = tx.send(paths.map(|p| {
                p.into_iter()
                    .map(|path| path.to_string())
                    .collect::<Vec<_>>()
                    .join("\n")
            }));
        });
    } else {
        builder.pick_file(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    }

    match rx.await {
        Ok(Some(path)) => Ok(FileDialogResult {
            path: Some(path),
            cancelled: false,
        }),
        Ok(None) => Ok(FileDialogResult {
            path: None,
            cancelled: true,
        }),
        Err(e) => Err(format!("Dialog error: {}", e)),
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SaveFileDialogArgs {
    pub title: Option<String>,
    pub default_path: Option<String>,
    pub default_name: Option<String>,
    pub filters: Option<Vec<FileFilter>>,
}

#[command]
pub async fn save_file_dialog(
    app: tauri::AppHandle,
    args: SaveFileDialogArgs,
) -> Result<FileDialogResult, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();

    let mut builder = app.dialog().file();
    if let Some(t) = args.title {
        builder = builder.set_title(&t);
    }
    if let Some(p) = args.default_path {
        builder = builder.set_directory(&p);
    }
    if let Some(n) = args.default_name {
        builder = builder.set_file_name(&n);
    }
    if let Some(filters) = args.filters {
        for f in filters {
            let exts: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
            builder = builder.add_filter(&f.name, &exts);
        }
    }

    builder.save_file(move |path| {
        let _ = tx.send(path.map(|p| p.to_string()));
    });

    match rx.await {
        Ok(Some(path)) => Ok(FileDialogResult {
            path: Some(path),
            cancelled: false,
        }),
        Ok(None) => Ok(FileDialogResult {
            path: None,
            cancelled: true,
        }),
        Err(e) => Err(format!("Dialog error: {}", e)),
    }
}
