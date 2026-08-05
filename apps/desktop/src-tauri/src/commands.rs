use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub identifier: &'static str,
    pub rust_version: &'static str,
    pub sandbox_status: crate::sandbox::SandboxStatus,
}

#[tauri::command]
pub fn ping() -> String {
    "pong".to_string()
}

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Helion",
        version: env!("CARGO_PKG_VERSION"),
        identifier: "ai.helion.desktop",
        rust_version: env!("CARGO_PKG_RUST_VERSION"),
        sandbox_status: crate::sandbox::collect_status(),
    }
}

#[tauri::command]
pub fn get_sandbox_status() -> crate::sandbox::SandboxStatus {
    crate::sandbox::collect_status()
}
