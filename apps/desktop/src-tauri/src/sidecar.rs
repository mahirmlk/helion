use std::path::PathBuf;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tauri::async_runtime;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

use crate::bridge::assert_sidecar_present;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarConfig {
    pub cwd: String,
    #[serde(default)]
    pub env: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub plan: bool,
}

pub async fn spawn(
    app: &tauri::AppHandle,
    cfg: SidecarConfig,
) -> Result<CommandChild, String> {
    let cwd = PathBuf::from(&cfg.cwd);
    if !cwd.exists() {
        return Err(format!("cwd does not exist: {}", cwd.display()));
    }

    assert_sidecar_present()?;

    let mut args: Vec<String> = vec![
        "run".to_string(),
        "--headless".to_string(),
        "--cwd".to_string(),
        cfg.cwd.clone(),
    ];
    if let Some(model) = &cfg.model {
        args.push("--model".to_string());
        args.push(model.clone());
    }
    if cfg.plan {
        args.push("--plan".to_string());
    }

    let shell = app.shell();
    let mut command = shell
        .sidecar("helion")
        .map_err(|e| format!("sidecar lookup failed: {e}"))?;
    command = command.args(args).current_dir(cwd);
    for (k, v) in &cfg.env {
        command = command.env(k, v);
    }
    command = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::piped());

    let (mut rx, child) = command
        .spawn()
        .map_err(|e| format!("sidecar spawn failed: {e}"))?;

    let app_for_events = app.clone();
    let _ = async_runtime::spawn(async move {
        let mut stdout_buf = String::new();
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    stdout_buf.push_str(&String::from_utf8_lossy(&bytes));
                    loop {
                        let Some(idx) = stdout_buf.find('\n') else { break };
                        let line: String = stdout_buf.drain(..=idx).collect();
                        let trimmed = line.trim_end_matches('\n').trim_end_matches('\r');
                        if trimmed.is_empty() {
                            continue;
                        }
                        match serde_json::from_str::<serde_json::Value>(trimmed) {
                            Ok(value) => {
                                let _ = app_for_events.emit("agent://event", value);
                            }
                            Err(_) => {
                                let _ = app_for_events.emit("agent://event:raw", trimmed.to_string());
                            }
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    let line = String::from_utf8_lossy(&bytes).to_string();
                    tracing::warn!(target: "sidecar.stderr", "{}", line.trim_end());
                }
                CommandEvent::Terminated(payload) => {
                    tracing::info!(target: "sidecar", "terminated code={:?}", payload.code);
                    if !stdout_buf.is_empty() {
                        let _ = app_for_events.emit("agent://event:raw", stdout_buf.clone());
                        stdout_buf.clear();
                    }
                    let _ = app_for_events.emit(
                        "agent://event",
                        serde_json::json!({
                            "type": "session_end",
                            "reason": "aborted",
                        }),
                    );
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(child)
}
