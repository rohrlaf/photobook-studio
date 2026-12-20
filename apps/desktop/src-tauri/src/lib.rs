pub mod commands;
pub mod services;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            // Project commands
            commands::project::load_project,
            commands::project::save_project,
            commands::project::create_project,
            commands::project::list_projects,
            commands::project::watch_project,
            commands::project::log_frontend,
            // Photo commands
            commands::photos::import_photos,
            commands::photos::get_photo_metadata,
            commands::photos::generate_thumbnail,
            commands::photos::generate_thumbnails_batch,
            // Export commands
            commands::export::export_pdf,
            commands::export::export_idml,
            commands::export::export_html,
            // Sync commands (Git-based)
            commands::sync::sync_init,
            commands::sync::sync_status,
            commands::sync::sync_push,
            commands::sync::sync_pull,
            commands::sync::sync_log,
            // Dialog commands
            commands::dialog::open_folder_dialog,
            commands::dialog::open_file_dialog,
            commands::dialog::save_file_dialog,
        ])
        .setup(|_app| {
            #[cfg(debug_assertions)]
            {
                // Logging is optional - uncomment after adding tauri-plugin-log to Cargo.toml
                // app.handle().plugin(
                //     tauri_plugin_log::Builder::default()
                //         .level(log::LevelFilter::Info)
                //         .build(),
                // )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
