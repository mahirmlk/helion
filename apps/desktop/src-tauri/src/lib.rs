pub mod bridge;
pub mod commands;
pub mod filesystem;
pub mod ipc;
pub mod sandbox;
pub mod sessions;
pub mod sidecar;
pub mod watcher;

#[cfg(debug_assertions)]
use tauri::Manager;

use crate::bridge::BridgeState;

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| {
                tracing_subscriber::EnvFilter::new("info,helion_desktop_lib=debug")
            }),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(BridgeState::new())
        .setup(|_app| {
            #[cfg(debug_assertions)]
            {
                if let Some(window) = _app.get_webview_window("main") {
                    window.open_devtools();
                }
            }
            if !bridge::ensure_sidecar_built() {
                tracing::warn!(
                    "helion sidecar binary not found; the desktop will fail to start sessions until you build it with `bun run build:sidecar`"
                );
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::sidecar_status,
            commands::get_app_info,
            commands::get_sandbox_status,
            bridge::start_session,
            bridge::send_user_message,
            bridge::grant_permission,
            bridge::switch_model,
            bridge::revoke_project_permissions,
            bridge::get_git_branch,
            bridge::stop_session,
            bridge::restart_watcher,
            filesystem::list_dir,
            filesystem::read_file,
            filesystem::stat_file,
            sessions::list_sessions,
            sessions::get_project_review,
            sessions::get_session,
            sessions::delete_session,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
