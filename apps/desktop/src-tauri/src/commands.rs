use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub identifier: &'static str,
    pub rust_version: &'static str,
    pub sandbox_status: crate::sandbox::SandboxStatus,
}

/// Host responsiveness only. This says the Rust command handler answered;
/// it proves nothing about the sidecar. Use `sidecar_status` for that.
#[tauri::command]
pub fn ping() -> String {
    "pong".to_string()
}

#[tauri::command]
pub async fn sidecar_status(
    state: tauri::State<'_, crate::bridge::BridgeState>,
) -> Result<crate::bridge::SidecarStatusSnapshot, String> {
    Ok(state.sidecar_status_snapshot().await)
}

#[tauri::command]
pub async fn get_app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: "Helion",
        version: env!("CARGO_PKG_VERSION"),
        identifier: "ai.helion.desktop",
        rust_version: env!("CARGO_PKG_RUST_VERSION"),
        sandbox_status: crate::sandbox::collect_status(&app).await,
    }
}

#[tauri::command]
pub async fn get_sandbox_status(app: tauri::AppHandle) -> crate::sandbox::SandboxStatus {
    crate::sandbox::collect_status(&app).await
}

#[cfg(test)]
mod tests {
    use super::AppInfo;
    use crate::sandbox::{SandboxBackend, SandboxStatus};

    #[test]
    fn app_info_serializes_for_frontend_bridge() {
        let value = serde_json::to_value(AppInfo {
            name: "Helion",
            version: "0.1.0",
            identifier: "ai.helion.desktop",
            rust_version: "1.80.0",
            sandbox_status: SandboxStatus {
                backend: SandboxBackend::WindowsAppContainer,
                shell_allowed: true,
                backend_name: "Windows AppContainer".to_string(),
                guarantee: "workspace and network isolated".to_string(),
                allow_network: false,
                policy_path: "policy.toml".to_string(),
                policy_loaded: true,
            },
        })
        .expect("app info should serialize");
        assert!(value.get("rustVersion").is_some());
        let sandbox = value
            .get("sandboxStatus")
            .expect("sandbox status should use camelCase");
        assert!(sandbox.get("allowNetwork").is_some());
        assert!(sandbox.get("policyPath").is_some());
        assert!(sandbox.get("policyLoaded").is_some());
    }
}
