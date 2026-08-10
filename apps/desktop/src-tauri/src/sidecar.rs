use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::async_runtime;
use tauri::Emitter;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

use crate::bridge::assert_sidecar_present;
use crate::ipc;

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

/// A spawned sidecar: the child process plus a slot that will hold the
/// MessagePack socket writer once the sidecar has bound and we connect.
pub struct SidecarHandle {
    pub child: CommandChild,
    pub writer: Arc<tokio::sync::Mutex<Option<ipc::WriteHalf>>>,
}

pub async fn spawn(app: &tauri::AppHandle, cfg: SidecarConfig) -> Result<SidecarHandle, String> {
    let cwd = PathBuf::from(&cfg.cwd);
    if !cwd.exists() {
        return Err(format!("cwd does not exist: {}", cwd.display()));
    }

    assert_sidecar_present()?;

    let socket_path = ipc::default_socket_path();

    let mut args: Vec<String> = vec![
        "run".to_string(),
        "--headless".to_string(),
        "--cwd".to_string(),
        cfg.cwd.clone(),
        "--ipc".to_string(),
        socket_path.clone(),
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
    let app_for_thread = app.clone();
    let writer_slot: Arc<tokio::sync::Mutex<Option<ipc::WriteHalf>>> =
        Arc::new(tokio::sync::Mutex::new(None));
    let socket_ok = Arc::new(AtomicBool::new(false));
    let socket_failed = Arc::new(AtomicBool::new(false));

    // Task A: connect to the MessagePack socket and pump AgentEvents.
    let writer_slot_a = writer_slot.clone();
    let socket_ok_a = socket_ok.clone();
    let socket_failed_a = socket_failed.clone();
    let path_a = socket_path.clone();
    let _ = async_runtime::spawn(async move {
        match ipc::connect(&path_a, 100, std::time::Duration::from_millis(50)).await {
            Ok(conn) => {
                let (reader, writer) = tokio::io::split(conn);
                *writer_slot_a.lock().await = Some(writer);
                socket_ok_a.store(true, Ordering::SeqCst);
                tracing::info!(target: "sidecar", "ipc socket connected: {path_a}");
                let _ = ipc::pump_frames(reader, |value| {
                    let _ = app_for_events.emit("agent://event", value);
                })
                .await;
                // Socket closed (sidecar exited or was killed).
                let _ = app_for_events.emit(
                    "agent://event",
                    serde_json::json!({ "type": "session_end", "reason": "aborted" }),
                );
            }
            Err(e) => {
                socket_failed_a.store(true, Ordering::SeqCst);
                tracing::warn!(target: "sidecar", "ipc connect failed: {e}; falling back to stdio");
            }
        }
    });

    // Task B: consume control events; fall back to stdio JSON-lines if the
    // socket never connected.
    let _ = async_runtime::spawn(async move {
        let mut stdout_buf: Vec<String> = Vec::new();
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    let text = String::from_utf8_lossy(&bytes).into_owned();
                    if socket_ok.load(Ordering::SeqCst) {
                        continue; // socket is authoritative; drop stdio events
                    }
                    if socket_failed.load(Ordering::SeqCst) {
                        for line in text.lines().map(|l| l.to_string()) {
                            let trimmed = line.trim_end_matches('\r');
                            if !trimmed.is_empty() {
                                let _ = app_for_thread.emit("agent://event", serde_json::from_str(trimmed).unwrap_or(serde_json::json!(trimmed)));
                            }
                        }
                    } else {
                        stdout_buf.push(text);
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    let line = String::from_utf8_lossy(&bytes).to_string();
                    tracing::warn!(target: "sidecar.stderr", "{}", line.trim_end());
                }
                CommandEvent::Terminated(payload) => {
                    tracing::info!(target: "sidecar", "terminated code={:?}", payload.code);
                    if socket_failed.load(Ordering::SeqCst) {
                        for line in stdout_buf.drain(..) {
                            let _ = app_for_thread.emit("agent://event:raw", line);
                        }
                    }
                    let _ = app_for_thread.emit(
                        "agent://event",
                        serde_json::json!({ "type": "session_end", "reason": "aborted" }),
                    );
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(SidecarHandle {
        child,
        writer: writer_slot,
    })
}