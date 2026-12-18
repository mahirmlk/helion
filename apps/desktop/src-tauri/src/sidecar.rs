use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
    pub model: Option<String>,
    #[serde(default)]
    pub plan: bool,
    /// The session the conversation is stored under. Passing it lets the
    /// sidecar keep the transcript in the canonical session store, so the
    /// history survives a restart and the second turn sees the first one.
    #[serde(default)]
    pub session_id: Option<String>,
}

/// A spawned sidecar: the child process plus a slot that will hold the
/// MessagePack socket writer once the sidecar has bound and we connect.
///
/// `ready` resolves when the sidecar acknowledges its session
/// (`session_start` observed on either transport) or fails trying. The
/// bridge awaits it before committing the session as active, so a
/// session is never reported started when its writer slot is still
/// empty or its child died during startup.
pub struct SidecarHandle {
    pub child: CommandChild,
    pub writer: Arc<tokio::sync::Mutex<Option<ipc::WriteHalf>>>,
    pub ready: tokio::sync::oneshot::Receiver<Result<(), String>>,
}

/// How long a `helion` query may take before the desktop gives up on it.
///
/// A query against the session store is a local read; a minute is already
/// far more than it needs. The limit is what keeps a child that never
/// exits from wedging the desktop: the session list is awaited while the
/// app is starting a session, so a child that hangs would leave the app
/// in its "running" state with no error and nothing to click.
const HELION_QUERY_TIMEOUT_MS: u64 = 60_000;
const HELION_QUERY_MAX_STDOUT_BYTES: usize = 16 * 1024 * 1024;
const HELION_QUERY_MAX_STDERR_BYTES: usize = 64 * 1024;

/// Runs the `helion` binary with the given arguments and returns its stdout.
///
/// The sidecar binary is the CLI, and the CLI owns the session store. So
/// anything in the desktop that has to read a session asks the binary
/// that owns it, rather than reading the store's files itself — there is
/// one implementation of "what the sessions are", not two that disagree.
pub async fn run_helion(app: &tauri::AppHandle, args: &[String]) -> Result<String, String> {
    // Say what is wrong in the way the operator can act on: a missing
    // sidecar is the first thing a new contributor hits.
    crate::bridge::assert_sidecar_present()?;

    let shell = app.shell();
    let mut command = shell
        .sidecar("helion")
        .map_err(|e| format!("sidecar lookup failed: {e}"))?;
    command = command.args(args.to_vec());
    let (mut rx, child) = command
        .spawn()
        .map_err(|e| format!("helion spawn failed: {e}"))?;

    let collected = tokio::time::timeout(
        std::time::Duration::from_millis(HELION_QUERY_TIMEOUT_MS),
        collect_output(&mut rx, args),
    )
    .await;

    match collected {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(error)) => {
            let _ = child.kill();
            Err(error)
        }
        Err(_) => {
            // The child is killed: a child that is merely abandoned would
            // keep running, and it holds the store's write lock.
            let _ = child.kill();
            Err(format!(
                "helion {} did not finish within {}ms",
                args.join(" "),
                HELION_QUERY_TIMEOUT_MS
            ))
        }
    }
}

/// Collects a child's output, and fails if it did not exit cleanly.
async fn collect_output(
    rx: &mut tokio::sync::mpsc::Receiver<CommandEvent>,
    args: &[String],
) -> Result<String, String> {
    let mut out = String::new();
    let mut err = String::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                append_query_output(&mut out, &bytes, HELION_QUERY_MAX_STDOUT_BYTES, "stdout")?;
            }
            CommandEvent::Stderr(bytes) => {
                append_query_output(&mut err, &bytes, HELION_QUERY_MAX_STDERR_BYTES, "stderr")?;
            }
            CommandEvent::Error(e) => return Err(format!("helion failed: {e}")),
            CommandEvent::Terminated(payload) => {
                if payload.code != Some(0) {
                    return Err(format!(
                        "helion {} failed (code {:?}): {}",
                        args.join(" "),
                        payload.code,
                        err.trim()
                    ));
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

fn append_query_output(
    target: &mut String,
    bytes: &[u8],
    limit: usize,
    stream: &str,
) -> Result<(), String> {
    let text = String::from_utf8_lossy(bytes);
    if target.len().saturating_add(text.len()) > limit {
        return Err(format!(
            "helion query exceeded the {limit}-byte {stream} limit"
        ));
    }
    target.push_str(&text);
    Ok(())
}

pub async fn spawn(
    app: &tauri::AppHandle,
    cfg: SidecarConfig,
    generation: u64,
    committed_generation: Arc<AtomicU64>,
) -> Result<SidecarHandle, String> {
    spawn_inner(app.clone(), cfg, generation, committed_generation).await
}

async fn spawn_inner(
    app: tauri::AppHandle,
    cfg: SidecarConfig,
    generation: u64,
    committed_generation: Arc<AtomicU64>,
) -> Result<SidecarHandle, String> {
    let cwd = PathBuf::from(&cfg.cwd);
    if !cwd.exists() {
        return Err(format!("cwd does not exist: {}", cwd.display()));
    }

    assert_sidecar_present()?;

    // The socket path is not a secret, so the handshake is authenticated with
    // a shared secret: the host generates it, passes it to the sidecar
    // through the environment, and presents it in the first IPC frame.
    let socket_path = ipc::default_socket_path().map_err(|e| format!("ipc path failed: {e}"))?;
    let auth_token = ipc::generate_auth_token().map_err(|e| format!("ipc token failed: {e}"))?;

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
    if let Some(session_id) = &cfg.session_id {
        args.push("--session-id".to_string());
        args.push(session_id.clone());
    }
    if cfg.plan {
        args.push("--plan".to_string());
    }

    let shell = app.shell();
    let mut command = shell
        .sidecar("helion")
        .map_err(|e| format!("sidecar lookup failed: {e}"))?;
    command = command.args(args).current_dir(cwd);
    // The token travels through the environment, not argv (argv is visible to
    // every local process) and not the socket path.
    command = command.env("HELION_IPC_TOKEN", &auth_token);
    let (mut rx, child) = command
        .spawn()
        .map_err(|e| format!("sidecar spawn failed: {e}"))?;

    let app_clone = app.clone();
    let event_session_id = cfg.session_id.clone();
    let writer_slot: Arc<tokio::sync::Mutex<Option<ipc::WriteHalf>>> =
        Arc::new(tokio::sync::Mutex::new(None));
    let writer_slot_for_handle = writer_slot.clone();
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let ready_signal: Arc<
        std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>,
    > = Arc::new(std::sync::Mutex::new(Some(ready_tx)));
    let ready_signal_for_thread = ready_signal.clone();

    let _ = std::thread::spawn(move || {
        let ready_signal = ready_signal_for_thread;
        async_runtime::block_on(async move {
            let mut stdout_buf: Vec<String> = Vec::new();
            let mut socket_ok = false;
            let mut socket_failed = false;
            let terminal_seen = Arc::new(AtomicBool::new(false));

            loop {
                // --- IPC connect (only on first iteration or after restart) ---
                if !socket_ok && !socket_failed {
                    match ipc::connect(&socket_path, 100, std::time::Duration::from_millis(50))
                        .await
                    {
                        Ok(conn) => {
                            let (reader, mut writer) = tokio::io::split(conn);
                            // Authenticate before anything else: the sidecar
                            // routes no frame until the shared secret has been
                            // presented.
                            if let Err(e) =
                                ipc::write_frame(&mut writer, &ipc::auth_frame(&auth_token)).await
                            {
                                tracing::warn!(target: "sidecar", "ipc auth failed: {e}");
                                socket_failed = true;
                                continue;
                            }
                            *writer_slot.lock().await = Some(writer);
                            socket_ok = true;
                            tracing::info!(target: "sidecar", "ipc socket connected: {socket_path}");
                            let app_events = app_clone.clone();
                            let session_id_for_pump = event_session_id.clone();
                            let session_id_for_cleanup = event_session_id.clone();
                            let terminal_seen_for_pump = terminal_seen.clone();
                            let terminal_seen_for_cleanup = terminal_seen.clone();
                            let writer_slot_for_pump = writer_slot.clone();
                            let ready_for_pump = ready_signal.clone();
                            let committed_for_pump = committed_generation.clone();
                            let generation_for_pump = generation;
                            let _ = async_runtime::spawn(async move {
                                let result = ipc::pump_frames(reader, |value| {
                                    match value.get("type").and_then(serde_json::Value::as_str) {
                                        Some("session_start") => {
                                            terminal_seen_for_pump.store(false, Ordering::Relaxed);
                                            signal_ready(&ready_for_pump, Ok(()));
                                        }
                                        Some("session_end") => {
                                            terminal_seen_for_pump.store(true, Ordering::Relaxed);
                                        }
                                        _ => {}
                                    }
                                    if !should_forward(generation_for_pump, &committed_for_pump) {
                                        return;
                                    }
                                    let _ = app_events.emit(
                                        "agent://event",
                                        attach_session_context(
                                            value,
                                            session_id_for_pump.as_deref(),
                                            generation_for_pump,
                                        ),
                                    );
                                })
                                .await;
                                let error = result.err().map(|err| err.to_string());
                                if let Some(message) = error.as_deref() {
                                    tracing::error!(target: "sidecar", "IPC event stream rejected: {message}");
                                }
                                *writer_slot_for_pump.lock().await = None;
                                let missing_terminal =
                                    mark_terminal_if_missing(&terminal_seen_for_cleanup);
                                let error_message = error.or_else(|| {
                                    missing_terminal.then(|| {
                                        "sidecar event stream closed unexpectedly".to_string()
                                    })
                                });
                                if let Some(message) = error_message {
                                    if should_forward(generation_for_pump, &committed_for_pump) {
                                        let _ = app_events.emit(
                                            "agent://event",
                                            attach_session_context(
                                                serde_json::json!({
                                                    "type": "error",
                                                    "error": {
                                                        "code": "E_IPC_EVENT_STREAM",
                                                        "message": message,
                                                    },
                                                }),
                                                session_id_for_cleanup.as_deref(),
                                                generation_for_pump,
                                            ),
                                        );
                                        if missing_terminal {
                                            let _ = app_events.emit(
                                                "agent://event",
                                                attach_session_context(
                                                    serde_json::json!({
                                                        "type": "session_end",
                                                        "reason": "error",
                                                        "error": {
                                                            "code": "E_IPC_EVENT_STREAM",
                                                            "message": message,
                                                        },
                                                    }),
                                                    session_id_for_cleanup.as_deref(),
                                                    generation_for_pump,
                                                ),
                                            );
                                        }
                                    }
                                }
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
                                    match serde_json::from_str(trimmed)
                                        .map_err(std::io::Error::other)
                                        .and_then(ipc::validate_agent_event)
                                    {
                                        Ok(value) => {
                                            match value
                                                .get("type")
                                                .and_then(serde_json::Value::as_str)
                                            {
                                                Some("session_start") => {
                                                    terminal_seen.store(false, Ordering::Relaxed);
                                                    signal_ready(&ready_signal, Ok(()));
                                                }
                                                Some("session_end") => {
                                                    terminal_seen.store(true, Ordering::Relaxed)
                                                }
                                                _ => {}
                                            }
                                            if should_forward(generation, &committed_generation) {
                                                let _ = app_clone.emit(
                                                    "agent://event",
                                                    attach_session_context(
                                                        value,
                                                        event_session_id.as_deref(),
                                                        generation,
                                                    ),
                                                );
                                            }
                                        }
                                        Err(err) => tracing::warn!(
                                            target: "sidecar",
                                            "invalid stdio event ignored: {err}"
                                        ),
                                    }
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
                        signal_ready(
                            &ready_signal,
                            Err(format!(
                                "sidecar exited before session acknowledgement (code {:?})",
                                payload.code
                            )),
                        );
                        if socket_failed {
                            for line in stdout_buf.drain(..) {
                                let _ = app_clone.emit("agent://event:raw", line);
                            }
                        }
                        // NOTE: no auto-restart here. A previous revision tried
                        // to re-spawn via a recursive spawn_inner and then
                        // dropped the new child handle (which kills the
                        // replacement on drop) while clearing our writer slot —
                        // leaving a dead sidecar and dead IPC. Surface the exit
                        // and let the UI offer an explicit reconnect instead.
                        let clean = payload.code == Some(0) || payload.code == Some(130);
                        if !clean && should_forward(generation, &committed_generation) {
                            let _ = app_clone.emit(
                                "agent://event",
                                attach_session_context(serde_json::json!({
                                    "type": "error",
                                    "error": {
                                        "message": format!(
                                            "sidecar exited unexpectedly (code {:?}); reconnect to start a new session",
                                            payload.code,
                                        ),
                                    },
                                }), event_session_id.as_deref(), generation),
                            );
                        }
                        if mark_terminal_if_missing(&terminal_seen)
                            && should_forward(generation, &committed_generation)
                        {
                            let _ = app_clone.emit(
                                "agent://event",
                                attach_session_context(
                                    serde_json::json!({ "type": "session_end", "reason": "aborted" }),
                                    event_session_id.as_deref(),
                                    generation,
                                ),
                            );
                        }
                        break;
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
        ready: ready_rx,
    })
}

type ReadySignal = Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>;

/** Resolve the startup acknowledgement exactly once, on whichever path wins. */
fn signal_ready(signal: &ReadySignal, result: Result<(), String>) {
    let sender = signal.lock().ok().and_then(|mut slot| slot.take());
    if let Some(sender) = sender {
        let _ = sender.send(result);
    }
}

/**
 * Forward only events from the committed generation or the candidate
 * generation being started. A replaced session's pump may still emit
 * late events after a new session commits; those are stale and dropped
 * here instead of crossing into the new session's stream.
 */
fn should_forward(generation: u64, committed_generation: &AtomicU64) -> bool {
    generation >= committed_generation.load(Ordering::Relaxed)
}

fn attach_session_context(
    mut value: serde_json::Value,
    session_id: Option<&str>,
    generation: u64,
) -> serde_json::Value {
    value = attach_session_id(value, session_id);
    if let Some(object) = value.as_object_mut() {
        object.insert(
            "generation".to_string(),
            serde_json::Value::Number(generation.into()),
        );
    }
    value
}

fn attach_session_id(mut value: serde_json::Value, session_id: Option<&str>) -> serde_json::Value {
    if let (Some(object), Some(session_id)) = (value.as_object_mut(), session_id) {
        object.insert(
            "session_id".to_string(),
            serde_json::Value::String(session_id.to_string()),
        );
    }
    value
}

fn mark_terminal_if_missing(terminal_seen: &AtomicBool) -> bool {
    !terminal_seen.swap(true, Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::{
        append_query_output, attach_session_context, attach_session_id, mark_terminal_if_missing,
        should_forward,
    };
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

    #[test]
    fn process_exit_does_not_duplicate_an_agent_terminal_event() {
        let terminal_seen = AtomicBool::new(false);
        assert!(mark_terminal_if_missing(&terminal_seen));
        assert!(!mark_terminal_if_missing(&terminal_seen));

        terminal_seen.store(false, Ordering::Relaxed);
        assert!(mark_terminal_if_missing(&terminal_seen));
    }

    #[test]
    fn stale_generation_events_are_not_forwarded() {
        let committed = AtomicU64::new(2);
        assert!(!should_forward(1, &committed));
        assert!(should_forward(2, &committed));
        assert!(
            should_forward(3, &committed),
            "candidate generation passes during startup"
        );
    }

    #[test]
    fn sidecar_event_includes_its_generation() {
        let event = attach_session_context(
            serde_json::json!({ "type": "session_start" }),
            Some("sess_current"),
            3,
        );
        assert_eq!(
            event.get("generation").and_then(serde_json::Value::as_u64),
            Some(3)
        );
        assert_eq!(
            event.get("session_id").and_then(serde_json::Value::as_str),
            Some("sess_current")
        );
    }

    #[test]
    fn sidecar_event_includes_its_session_identity() {
        let event = attach_session_id(
            serde_json::json!({ "type": "session_end", "reason": "aborted" }),
            Some("sess_current"),
        );
        assert_eq!(
            event.get("session_id").and_then(serde_json::Value::as_str),
            Some("sess_current")
        );
    }

    #[test]
    fn query_output_is_capped_before_appending() {
        let mut output = String::new();
        append_query_output(&mut output, b"1234", 4, "stdout").expect("within limit");
        let error = append_query_output(&mut output, b"5", 4, "stdout")
            .expect_err("output beyond limit must fail");

        assert_eq!(output, "1234");
        assert!(error.contains("stdout limit"));
    }

    #[test]
    fn query_output_cap_accounts_for_lossy_utf8_expansion() {
        let mut output = String::new();
        let error = append_query_output(&mut output, &[0xff; 2], 4, "stderr")
            .expect_err("replacement characters exceed the byte limit");

        assert!(output.is_empty());
        assert!(error.contains("stderr limit"));
    }
}
