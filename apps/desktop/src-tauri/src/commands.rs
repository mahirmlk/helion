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

#[cfg(test)]
mod tests {
    use super::get_app_info;

    #[test]
    fn app_info_serializes_for_frontend_bridge() {
        let value = serde_json::to_value(get_app_info()).expect("app info should serialize");
        assert!(value.get("rustVersion").is_some());
        let sandbox = value
            .get("sandboxStatus")
            .expect("sandbox status should use camelCase");
        assert!(sandbox.get("allowNetwork").is_some());
        assert!(sandbox.get("policyPath").is_some());
        assert!(sandbox.get("policyLoaded").is_some());
    }
}
