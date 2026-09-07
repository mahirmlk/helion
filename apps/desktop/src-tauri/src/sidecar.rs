use std::path::PathBuf;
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

const MAX_RESTARTS: u32 = 5;
const BASE_RESTART_DELAY_MS: u64 = 1_000;
const MAX_RESTART_DELAY_MS: u64 = 30_000;

pub async fn spawn(app: &tauri::AppHandle, cfg: SidecarConfig) -> Result<SidecarHandle, String> {
    spawn_inner(app.clone(), cfg, true).await
}

async fn spawn_inner(
    app: tauri::AppHandle,
    cfg: SidecarConfig,
    allow_restart: bool,
) -> Result<SidecarHandle, String> {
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
    let (mut rx, child) = command
        .spawn()
        .map_err(|e| format!("sidecar spawn failed: {e}"))?;

    let app_clone = app.clone();
    let writer_slot: Arc<tokio::sync::Mutex<Option<ipc::WriteHalf>>> =
        Arc::new(tokio::sync::Mutex::new(None));
    let writer_slot_for_handle = writer_slot.clone();

    let cfg_for_restart = if allow_restart {
        Some(cfg.clone())
    } else {
        None
    };
    let app_for_restart = app.clone();

    let _ = std::thread::spawn(move || {
        async_runtime::block_on(async move {
            let mut stdout_buf: Vec<String> = Vec::new();
            let mut restart_count: u32 = 0;
            let mut socket_ok = false;
            let mut socket_failed = false;

            loop {
                // --- IPC connect (only on first iteration or after restart) ---
                if !socket_ok && !socket_failed {
                    match ipc::connect(&socket_path, 100, std::time::Duration::from_millis(50))
                        .await
                    {
                        Ok(conn) => {
                            let (reader, writer) = tokio::io::split(conn);
                            *writer_slot.lock().await = Some(writer);
                            socket_ok = true;
                            tracing::info!(target: "sidecar", "ipc socket connected: {socket_path}");
                            let app_events = app_clone.clone();
                            let _ = async_runtime::spawn(async move {
                                let _ = ipc::pump_frames(reader, |value| {
                                    let _ = app_events.emit("agent://event", value);
                                })
                                .await;
                            });
                        }
                        Err(e) => {
                            socket_failed = true;
                            tracing::warn!(target: "sidecar", "ipc connect failed: {e}; falling back to stdio");
                        }
                    }
                }

                // --- Process events ---
                match rx.recv().await {
                    Some(CommandEvent::Stdout(bytes)) => {
                        let text = String::from_utf8_lossy(&bytes).into_owned();
                        if socket_ok {
                            continue;
                        }
                        if socket_failed {
                            for line in text.lines().map(|l| l.to_string()) {
                                let trimmed = line.trim_end_matches('\r');
                                if !trimmed.is_empty() {
                                    let _ = app_clone.emit(
                                        "agent://event",
                                        serde_json::from_str(trimmed)
                                            .unwrap_or(serde_json::json!(trimmed)),
                                    );
                                }
                            }
                        } else {
                            stdout_buf.push(text);
                        }
                    }
                    Some(CommandEvent::Stderr(bytes)) => {
                        let line = String::from_utf8_lossy(&bytes).to_string();
                        tracing::warn!(target: "sidecar.stderr", "{}", line.trim_end());
                    }
                    Some(CommandEvent::Terminated(payload)) => {
                        tracing::info!(target: "sidecar", "terminated code={:?}", payload.code);
                        if socket_failed {
                            for line in stdout_buf.drain(..) {
                                let _ = app_clone.emit("agent://event:raw", line);
                            }
                        }
                        let _ = app_clone.emit(
                            "agent://event",
                            serde_json::json!({ "type": "session_end", "reason": "aborted" }),
                        );

                        // --- Auto-restart ---
                        if let Some(ref restart_cfg) = cfg_for_restart {
                            let is_clean = payload.code == Some(0) || payload.code == Some(130);
                            if is_clean || restart_count >= MAX_RESTARTS {
                                break;
                            }
                            restart_count += 1;
                            let delay = std::cmp::min(
                                BASE_RESTART_DELAY_MS * 2u64.pow(restart_count - 1),
                                MAX_RESTART_DELAY_MS,
                            );
                            tracing::info!(
                                target: "sidecar",
                                "auto-restarting in {delay}ms (attempt {restart_count}/{MAX_RESTARTS})"
                            );
                            tokio::time::sleep(tokio::time::Duration::from_millis(delay)).await;

                            // Reset for re-spawn
                            socket_ok = false;
                            socket_failed = false;
                            stdout_buf.clear();

                            match spawn_inner(app_for_restart.clone(), restart_cfg.clone(), false)
                                .await
                            {
                                Ok(new_handle) => {
                                    *writer_slot.lock().await = None;
                                    // The new sidecar's events are handled by its own tasks.
                                    // We only need the child handle for cleanup.
                                    drop(new_handle.child);
                                }
                                Err(e) => {
                                    tracing::error!(target: "sidecar", "restart failed: {e}");
                                    break;
                                }
                            }
                        } else {
                            break;
                        }
                    }
                    Some(_) => {}
                    None => break,
                }
            }
        });
    });

    Ok(SidecarHandle {
        child,
        writer: writer_slot_for_handle,
    })
}
