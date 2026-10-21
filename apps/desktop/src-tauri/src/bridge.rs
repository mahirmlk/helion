use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_shell::process::CommandChild;
use tokio::sync::Mutex;

use crate::ipc;
use crate::sidecar::{self, SidecarConfig};
use crate::watcher::{self, WatcherHandle};

#[derive(Default)]
pub struct BridgeState {
    pub child: Arc<Mutex<Option<CommandChild>>>,
    pub writer: Arc<Mutex<Option<ipc::WriteHalf>>>,
    pub watcher: Arc<Mutex<Option<WatcherHandle>>>,
}

impl BridgeState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Write one command frame to the sidecar socket, if connected.
    async fn send_raw(&self, payload: serde_json::Value) -> Result<(), String> {
        let mut slot = self.writer.lock().await;
        let Some(writer) = slot.as_mut() else {
            return Err("sidecar socket not connected".to_string());
        };
        ipc::write_frame(writer, &payload)
            .await
            .map_err(|e| format!("sidecar write failed: {e}"))
    }

    async fn send_command(&self, payload: serde_json::Value) -> Result<(), String> {
        self.send_raw(payload).await
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartSessionRequest {
    pub cwd: String,
    #[serde(default)]
    pub env: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub plan: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartSessionResponse {
    pub session_id: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserMessageRequest {
    pub session_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionDecisionRequest {
    pub session_id: String,
    pub request_id: String,
    pub decision: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SwitchModelRequest {
    pub session_id: String,
    pub model: String,
}

#[tauri::command]
pub async fn start_session(
    app: AppHandle,
    state: State<'_, BridgeState>,
    req: StartSessionRequest,
) -> Result<StartSessionResponse, String> {
    let cwd_path = PathBuf::from(&req.cwd);
    if !cwd_path.exists() {
        return Err(format!("cwd does not exist: {}", req.cwd));
    }

    {
        let mut w = state.watcher.lock().await;
        *w = None;
        match watcher::watch(app.clone(), &cwd_path) {
            Ok(handle) => *w = Some(handle),
            Err(e) => tracing::warn!("watcher start failed: {e}"),
        }
    }

    let session_id = format!("sess_{}", std::process::id());

    let model = req.model.clone().unwrap_or_else(|| "default".to_string());
    let cfg = SidecarConfig {
        cwd: req.cwd.clone(),
        env: req.env,
        model: req.model,
        plan: req.plan,
        // The sidecar stores the transcript under this id, so the history
        // survives a restart and the next turn sees the previous one.
        session_id: Some(session_id.clone()),
    };
    let handle = sidecar::spawn(&app, cfg).await?;

    let mut slot = state.child.lock().await;
    if let Some(old) = slot.take() {
        let _ = old.kill();
    }
    *slot = Some(handle.child);

    let mut ws = state.writer.lock().await;
    *ws = handle.writer.lock().await.take();
    drop(ws);

    Ok(StartSessionResponse { session_id, model })
}

#[tauri::command]
pub async fn send_user_message(
    state: State<'_, BridgeState>,
    req: UserMessageRequest,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "type": "user_message",
        "content": req.content,
    });
    let _ = req.session_id;
    state.send_command(payload).await
}

#[tauri::command]
pub async fn grant_permission(
    state: State<'_, BridgeState>,
    req: PermissionDecisionRequest,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "type": "permission_decision",
        "request_id": req.request_id,
        "decision": req.decision,
    });
    let _ = req.session_id;
    state.send_command(payload).await
}

#[tauri::command]
pub async fn switch_model(
    state: State<'_, BridgeState>,
    req: SwitchModelRequest,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "type": "switch_model",
        "model": req.model,
    });
    let _ = req.session_id;
    state.send_command(payload).await
}

/// How long the sidecar is given to unwind after an abort before it is killed.
///
/// The abort frame lets the agent cancel its tools, cancel in-flight MCP
/// calls, and reap shell children. Killing the process outright would skip
/// all of that and leave descendants running.
const ABORT_GRACE_MS: u64 = 5_000;

#[tauri::command]
pub async fn stop_session(state: State<'_, BridgeState>) -> Result<(), String> {
    // Ask the sidecar to stop first. The agent unwinds: pending tool calls
    // are cancelled, shell process trees are killed, and the run ends with a
    // terminal event the UI can render.
    let aborted = state
        .send_command(serde_json::json!({ "type": "abort" }))
        .await
        .is_ok();

    if aborted {
        // Give the sidecar a grace period to finish. Only if it has not
        // exited by then do we fall back to killing the process.
        tokio::time::sleep(Duration::from_millis(ABORT_GRACE_MS)).await;
    }

    {
        let mut slot = state.writer.lock().await;
        *slot = None;
    }
    let mut slot = state.child.lock().await;
    if let Some(child) = slot.take() {
        let _ = child.kill();
    }
    let mut w = state.watcher.lock().await;
    *w = None;
    Ok(())
}

#[tauri::command]
pub async fn restart_watcher(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<(), String> {
    let path = PathBuf::from(cwd);
    if !path.exists() {
        return Err(format!("cwd does not exist: {}", path.display()));
    }
    let mut w = state.watcher.lock().await;
    *w = None;
    let handle = watcher::watch(app, &path).map_err(|e| format!("watch failed: {e}"))?;
    *w = Some(handle);
    Ok(())
}

pub fn ensure_sidecar_built() -> bool {
    if let Ok(path) = std::env::var("HELION_SIDECAR_PATH") {
        if std::path::Path::new(&path).exists() {
            return true;
        }
    }
    let candidates = sidecar_binary_candidates();
    candidates.iter().any(|p| p.exists())
}

fn sidecar_binary_candidates() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = std::env::var("HELION_SIDECAR_DIR") {
        out.push(PathBuf::from(dir).join(sidecar_filename()));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            out.push(parent.join(sidecar_filename()));
            out.push(parent.join("bin").join(sidecar_filename()));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        out.push(cwd.join("apps").join("desktop").join("src-tauri").join("bin").join(sidecar_filename()));
        out.push(cwd.join("src-tauri").join("bin").join(sidecar_filename()));
    }
    out
}

fn sidecar_filename() -> String {
    let target = option_env!("TAURI_ENV_TARGET_TRIPLE").unwrap_or(
        if cfg!(all(target_arch = "x86_64", target_os = "windows")) {
            "x86_64-pc-windows-msvc"
        } else if cfg!(all(target_arch = "aarch64", target_os = "windows")) {
            "aarch64-pc-windows-msvc"
        } else if cfg!(all(target_arch = "x86_64", target_os = "macos")) {
            "x86_64-apple-darwin"
        } else if cfg!(all(target_arch = "aarch64", target_os = "macos")) {
            "aarch64-apple-darwin"
        } else if cfg!(all(target_arch = "x86_64", target_os = "linux")) {
            "x86_64-unknown-linux-gnu"
        } else if cfg!(all(target_arch = "aarch64", target_os = "linux")) {
            "aarch64-unknown-linux-gnu"
        } else {
            "unknown"
        },
    );
    let extension = if cfg!(target_os = "windows") {
        ".exe"
    } else {
        ""
    };
    format!("helion-{target}{extension}")
}

pub fn assert_sidecar_present() -> Result<PathBuf, String> {
    let candidates = sidecar_binary_candidates();
    candidates
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| {
            format!(
                "helion sidecar not found. Build it with `bun run build:sidecar` and place it at apps/desktop/src-tauri/bin/{} (or set HELION_SIDECAR_PATH).",
                sidecar_filename()
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assert_sidecar_present_returns_error_when_missing() {
        let prev = std::env::var("HELION_SIDECAR_PATH").ok();
        let prev_dir = std::env::var("HELION_SIDECAR_DIR").ok();
        std::env::remove_var("HELION_SIDECAR_PATH");
        std::env::remove_var("HELION_SIDECAR_DIR");
        let result = assert_sidecar_present();
        std::env::set_var("HELION_SIDECAR_DIR", "Z:\\this-path-does-not-exist-anywhere");
        let result2 = assert_sidecar_present();
        if let Some(v) = prev_dir {
            std::env::set_var("HELION_SIDECAR_DIR", v);
        } else {
            std::env::remove_var("HELION_SIDECAR_DIR");
        }
        if let Some(v) = prev {
            std::env::set_var("HELION_SIDECAR_PATH", v);
        }
        assert!(result.is_err());
        assert!(result2.is_err());
    }
}
