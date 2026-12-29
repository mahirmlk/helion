use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_shell::process::CommandChild;
use tokio::sync::Mutex;

use crate::ipc;
use crate::sidecar::{self, SidecarConfig};
use crate::watcher::{self, WatcherHandle};

/// The single session owner: one child, writer, watcher, workspace, and
/// generation. A new session is built beside the current owner and only
/// committed (replacing it) after the sidecar acknowledges its session;
/// a failed startup leaves the previous owner untouched.
#[derive(Default)]
pub struct BridgeState {
    pub session_control: Arc<Mutex<()>>,
    pub child: Arc<Mutex<Option<CommandChild>>>,
    pub writer: Arc<Mutex<Option<ipc::WriteHalf>>>,
    pub watcher: Arc<Mutex<Option<WatcherHandle>>>,
    pub active_session: Arc<Mutex<Option<ActiveSession>>>,
    pub workspace: Arc<Mutex<Option<PathBuf>>>,
    /// Generation of the committed session. Events from older generations
    /// are dropped by the sidecar pump; the candidate generation (last
    /// committed + 1) may forward while its startup is in flight.
    pub committed_generation: Arc<AtomicU64>,
    /// True once the committed sidecar acknowledged its session.
    pub session_ready: Arc<Mutex<bool>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveSession {
    pub id: String,
    pub cwd: PathBuf,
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

    /// Distinct readiness facts for the frontend status surface. Host
    /// responsiveness is `ping`; these describe the sidecar itself:
    /// whether its binary resolves, whether its socket is connected, and
    /// whether the committed session acknowledged startup.
    pub async fn sidecar_status_snapshot(&self) -> SidecarStatusSnapshot {
        let connected = self.writer.lock().await.is_some();
        let ready = *self.session_ready.lock().await;
        let session_id = self
            .active_session
            .lock()
            .await
            .as_ref()
            .map(|session| session.id.clone());
        SidecarStatusSnapshot {
            binary_present: ensure_sidecar_built(),
            connected,
            ready,
            session_id,
            generation: self.committed_generation.load(Ordering::Relaxed),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatusSnapshot {
    pub binary_present: bool,
    pub connected: bool,
    pub ready: bool,
    pub session_id: Option<String>,
    pub generation: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartSessionRequest {
    pub cwd: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub plan: bool,
    /// Reattach an existing stored session (resume) instead of minting a
    /// new id. Validated to the canonical `sess_<32 hex>` shape before use
    /// as a store key.
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartSessionResponse {
    pub session_id: String,
    pub model: String,
    /// Generation of the committed session; events carry the same value
    /// so the frontend can drop stale-session traffic after a switch.
    pub generation: u64,
    /// The mode this session actually started in (echoed, never assumed).
    pub plan: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UserMessageRequest {
    pub session_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionDecisionRequest {
    pub session_id: String,
    pub request_id: String,
    pub decision: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SwitchModelRequest {
    pub session_id: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StopSessionRequest {
    pub session_id: String,
}

/// Bounded wait for the sidecar's session acknowledgement during start:
/// long enough for a cold Bun binary boot, short enough that a wedged
/// child surfaces as an actionable error instead of a stuck UI.
const STARTUP_ACK_TIMEOUT_MS: u64 = 15_000;

#[tauri::command]
pub async fn start_session(
    app: AppHandle,
    state: State<'_, BridgeState>,
    req: StartSessionRequest,
) -> Result<StartSessionResponse, String> {
    let _session_control = state.session_control.lock().await;
    let cwd_path = std::fs::canonicalize(&req.cwd)
        .map_err(|e| format!("cwd does not exist or cannot be resolved: {e}"))?;
    if !cwd_path.is_dir() {
        return Err(format!("cwd is not a directory: {}", cwd_path.display()));
    }

    let session_id = match &req.session_id {
        Some(existing) => {
            if !is_valid_session_id(existing) {
                return Err("invalid session id for resume".to_string());
            }
            existing.clone()
        }
        None => new_session_id()?,
    };

    let model = req.model.clone().unwrap_or_else(|| "default".to_string());
    let cfg = SidecarConfig {
        cwd: cwd_path.to_string_lossy().into_owned(),
        model: req.model,
        plan: req.plan,
        // The sidecar stores the transcript under this id, so the history
        // survives a restart and the next turn sees the previous one.
        session_id: Some(session_id.clone()),
    };
    let candidate_generation = state.committed_generation.load(Ordering::Relaxed) + 1;
    let handle = sidecar::spawn(
        &app,
        cfg,
        candidate_generation,
        state.committed_generation.clone(),
    )
    .await?;

    // Await the acknowledgement before committing anything: the writer
    // slot is only taken (and therefore only sendable) once this resolves.
    let ack =
        tokio::time::timeout(Duration::from_millis(STARTUP_ACK_TIMEOUT_MS), handle.ready).await;
    let ack_result = match ack {
        Ok(Ok(result)) => result,
        Ok(Err(_closed)) => Err("sidecar closed before acknowledging its session".to_string()),
        Err(_elapsed) => Err(format!(
            "sidecar did not acknowledge its session within {STARTUP_ACK_TIMEOUT_MS}ms"
        )),
    };
    if let Err(error) = ack_result {
        let _ = handle.child.kill();
        return Err(error);
    }
    let writer = handle.writer.lock().await.take();
    let Some(writer) = writer else {
        let _ = handle.child.kill();
        return Err("sidecar socket not connected after acknowledgement".to_string());
    };

    // Prepare the watcher beside the current owner; install only on commit.
    let new_watcher = match watcher::watch(app.clone(), &cwd_path) {
        Ok(handle) => Some(handle),
        Err(e) => {
            tracing::warn!("watcher start failed: {e}");
            None
        }
    };

    // Commit: install the new owner, then dispose of the previous one.
    state
        .committed_generation
        .store(candidate_generation, Ordering::Relaxed);
    {
        let mut slot = state.child.lock().await;
        if let Some(old) = slot.take() {
            let _ = old.kill();
        }
        *slot = Some(handle.child);
    }
    {
        let mut ws = state.writer.lock().await;
        *ws = Some(writer);
    }
    {
        let mut w = state.watcher.lock().await;
        *w = new_watcher;
    }
    *state.active_session.lock().await = Some(ActiveSession {
        id: session_id.clone(),
        cwd: cwd_path.clone(),
    });
    *state.workspace.lock().await = Some(cwd_path);
    *state.session_ready.lock().await = true;

    Ok(StartSessionResponse {
        session_id,
        model,
        generation: candidate_generation,
        plan: req.plan,
    })
}

#[tauri::command]
pub async fn send_user_message(
    state: State<'_, BridgeState>,
    req: UserMessageRequest,
) -> Result<(), String> {
    let _session_control = state.session_control.lock().await;
    ensure_active_session(&state, &req.session_id).await?;
    if req.content.len() > 256 * 1024 {
        return Err("message exceeds the desktop IPC limit".to_string());
    }
    let payload = serde_json::json!({
        "type": "user_message",
        "content": req.content,
    });
    state.send_command(payload).await
}

#[tauri::command]
pub async fn grant_permission(
    state: State<'_, BridgeState>,
    req: PermissionDecisionRequest,
) -> Result<(), String> {
    let _session_control = state.session_control.lock().await;
    ensure_active_session(&state, &req.session_id).await?;
    if req.request_id.is_empty() || req.request_id.len() > 128 {
        return Err("invalid permission request id".to_string());
    }
    if req.decision != "allow" && req.decision != "deny" && req.decision != "allow_always" {
        return Err("invalid permission decision".to_string());
    }
    let payload = serde_json::json!({
        "type": "permission_decision",
        "request_id": req.request_id,
        "decision": req.decision,
    });
    state.send_command(payload).await
}

#[tauri::command]
pub async fn switch_model(
    state: State<'_, BridgeState>,
    req: SwitchModelRequest,
) -> Result<(), String> {
    let _session_control = state.session_control.lock().await;
    ensure_active_session(&state, &req.session_id).await?;
    if req.model.is_empty() || req.model.len() > 256 {
        return Err("invalid model identifier".to_string());
    }
    let payload = serde_json::json!({
        "type": "switch_model",
        "model": req.model,
    });
    state.send_command(payload).await
}

#[tauri::command]
pub async fn revoke_project_permissions(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<String, String> {
    if cwd.len() > 32 * 1024 {
        return Err("project path exceeds the desktop IPC limit".to_string());
    }
    let workspace = PathBuf::from(cwd)
        .canonicalize()
        .map_err(|error| format!("could not resolve project path: {error}"))?;
    if !workspace.is_dir() {
        return Err("project path is not a directory".to_string());
    }
    // Store-mutating commands are scoped to the selected workspace, like
    // every other session command: a caller cannot point revocation at
    // an arbitrary directory the user never opened here.
    let selected = state.workspace.lock().await.clone();
    if !revoke_target_allowed(selected.as_ref(), &workspace) {
        return Err(match selected.as_ref() {
            Some(_) => "project path does not match the selected workspace".to_string(),
            None => "open a project session before revoking its approvals".to_string(),
        });
    }
    let workspace = workspace
        .to_str()
        .ok_or_else(|| "project path is not valid Unicode".to_string())?;
    sidecar::run_helion(
        &app,
        &[
            "permissions".to_string(),
            "revoke-project".to_string(),
            "--cwd".to_string(),
            workspace.to_string(),
        ],
    )
    .await
}

/// How long the sidecar is given to unwind after an abort before it is killed.
///
/// The abort frame lets the agent cancel its tools, cancel in-flight MCP
/// calls, and reap shell children. Killing the process outright would skip
/// all of that and leave descendants running.
const ABORT_GRACE_MS: u64 = 5_000;

/// Parse a `.git/HEAD` payload into a display branch: `ref: refs/heads/x`
/// yields `x`; a detached 40-hex HEAD yields the short commit id. Anything
/// else (packed-refs-only heads still give a ref line here, garbage, path
/// traversal, overlong names) yields `None`.
fn parse_git_head(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if let Some(reference) = trimmed.strip_prefix("ref:") {
        let reference = reference.trim();
        let branch = reference.strip_prefix("refs/heads/")?;
        if branch.is_empty()
            || branch.len() > 128
            || branch.contains("..")
            || branch
                .chars()
                .any(|c| c.is_control() || matches!(c, ' ' | '~' | '^' | ':' | '?' | '*' | '['))
        {
            return None;
        }
        return Some(branch.to_string());
    }
    if trimmed.len() >= 7 && trimmed.len() <= 40 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some(trimmed[..7].to_string());
    }
    None
}

/// Read HEAD from a resolved gitdir, bounding the read size.
fn read_git_branch_at(gitdir: &Path) -> Option<String> {
    let head_path = gitdir.join("HEAD");
    let metadata = std::fs::metadata(&head_path).ok()?;
    if !metadata.is_file() || metadata.len() > 4096 {
        return None;
    }
    let text = std::fs::read_to_string(&head_path).ok()?;
    parse_git_head(&text)
}

/// Branch for a workspace from local `.git` metadata only — no shell-out,
/// no network. Handles a plain `.git` directory and the linked-worktree
/// `.git` file form. The requested path must equal the selected
/// workspace (store-mutating command scoping, SEC-07): metadata is only
/// ever read for the project the user opened here.
#[tauri::command]
pub async fn get_git_branch(
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<Option<String>, String> {
    if cwd.len() > 32 * 1024 {
        return Err("project path exceeds the desktop IPC limit".to_string());
    }
    let workspace = PathBuf::from(&cwd)
        .canonicalize()
        .map_err(|error| format!("could not resolve project path: {error}"))?;
    if !workspace.is_dir() {
        return Err("project path is not a directory".to_string());
    }
    let selected = state.workspace.lock().await.clone();
    if !revoke_target_allowed(selected.as_ref(), &workspace) {
        return Ok(None);
    }
    let dot_git = workspace.join(".git");
    let metadata = match std::fs::metadata(&dot_git) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(None),
    };
    if metadata.is_dir() {
        return Ok(read_git_branch_at(&dot_git));
    }
    if metadata.is_file() && metadata.len() <= 4096 {
        let text = std::fs::read_to_string(&dot_git)
            .map_err(|error| format!("could not read .git file: {error}"))?;
        if let Some(target) = text.trim().strip_prefix("gitdir:") {
            let target = target.trim();
            let gitdir = if Path::new(target).is_absolute() {
                PathBuf::from(target)
            } else {
                workspace.join(target)
            };
            return Ok(read_git_branch_at(&gitdir));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn stop_session(
    state: State<'_, BridgeState>,
    req: StopSessionRequest,
) -> Result<(), String> {
    let _session_control = state.session_control.lock().await;
    ensure_active_session(&state, &req.session_id).await?;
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
    *state.active_session.lock().await = None;
    *state.session_ready.lock().await = false;
    Ok(())
}

#[tauri::command]
pub async fn restart_watcher(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<(), String> {
    let _session_control = state.session_control.lock().await;
    let path = std::fs::canonicalize(&cwd)
        .map_err(|e| format!("cwd does not exist or cannot be resolved: {e}"))?;
    let active = state.active_session.lock().await;
    if active.as_ref().map_or(true, |session| session.cwd != path) {
        return Err("watcher path must match the active session workspace".to_string());
    }
    drop(active);
    let mut w = state.watcher.lock().await;
    *w = None;
    let handle = watcher::watch(app, &path).map_err(|e| format!("watch failed: {e}"))?;
    *w = Some(handle);
    Ok(())
}

async fn ensure_active_session(state: &BridgeState, session_id: &str) -> Result<(), String> {
    let active = state.active_session.lock().await;
    if active_session_matches(active.as_ref(), session_id) {
        Ok(())
    } else {
        Err("request does not match the active session".to_string())
    }
}

pub async fn assert_selected_workspace(
    state: &BridgeState,
    requested: &str,
) -> Result<PathBuf, String> {
    let canonical = std::fs::canonicalize(requested)
        .map_err(|e| format!("workspace does not exist or cannot be resolved: {e}"))?;
    let selected = state.workspace.lock().await;
    if selected.as_ref() != Some(&canonical) {
        return Err("path does not match the selected workspace".to_string());
    }
    Ok(canonical)
}

fn revoke_target_allowed(selected: Option<&PathBuf>, requested: &PathBuf) -> bool {
    selected.is_some_and(|selected| selected == requested)
}

fn active_session_matches(active: Option<&ActiveSession>, session_id: &str) -> bool {
    active.is_some_and(|session| session.id == session_id)
}

fn is_valid_session_id(id: &str) -> bool {
    id.len() == 37
        && id.starts_with("sess_")
        && id[5..]
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn new_session_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| format!("session id generation failed: {e}"))?;
    let mut id = String::with_capacity(37);
    id.push_str("sess_");
    for byte in bytes {
        use std::fmt::Write;
        write!(&mut id, "{byte:02x}").map_err(|e| format!("session id formatting failed: {e}"))?;
    }
    Ok(id)
}

pub fn ensure_sidecar_built() -> bool {
    assert_sidecar_present().is_ok()
}

fn sidecar_binary_candidates(executable: Option<&Path>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Some(parent) = executable.and_then(Path::parent) {
        out.push(parent.join(format!("helion{}", std::env::consts::EXE_SUFFIX)));
        out.push(parent.join(sidecar_filename()));
        out.push(parent.join("bin").join(sidecar_filename()));
    }
    if let Some(path) = std::env::var_os("HELION_SIDECAR_PATH") {
        out.push(PathBuf::from(path));
    }
    if let Ok(dir) = std::env::var("HELION_SIDECAR_DIR") {
        out.push(PathBuf::from(dir).join(sidecar_filename()));
    }
    if let Ok(cwd) = std::env::current_dir() {
        out.push(
            cwd.join("apps")
                .join("desktop")
                .join("src-tauri")
                .join("bin")
                .join(sidecar_filename()),
        );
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
    let candidates = sidecar_binary_candidates(std::env::current_exe().ok().as_deref());
    candidates
        .into_iter()
        .find(|p| p.is_file())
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
    fn generated_session_ids_are_unique_and_path_safe() {
        let first = new_session_id().expect("session id");
        let second = new_session_id().expect("session id");
        assert_ne!(first, second);
        assert!(first.starts_with("sess_"));
        assert!(first.chars().all(|c| c == '_' || c.is_ascii_alphanumeric()));
    }

    #[test]
    fn active_session_binding_rejects_a_different_run_id() {
        let active = ActiveSession {
            id: "sess_a".to_string(),
            cwd: PathBuf::from("C:/workspace"),
        };
        assert!(active_session_matches(Some(&active), "sess_a"));
        assert!(!active_session_matches(Some(&active), "sess_b"));
        assert!(!active_session_matches(None, "sess_a"));
    }

    #[tokio::test]
    async fn workspace_scope_rejects_a_different_root() {
        let state = BridgeState::new();
        let root = std::env::temp_dir();
        let canonical = std::fs::canonicalize(&root).expect("temp directory");
        *state.workspace.lock().await = Some(canonical);
        assert!(assert_selected_workspace(&state, &root.to_string_lossy())
            .await
            .is_ok());
        assert!(assert_selected_workspace(&state, "C:/").await.is_err());
    }

    #[test]
    fn start_session_request_rejects_unrecognized_fields() {
        let value =
            serde_json::json!({ "cwd": "C:/workspace", "env": { "HELION_SANDBOX": "none" } });
        assert!(serde_json::from_value::<StartSessionRequest>(value).is_err());
    }

    #[test]
    fn stop_session_request_requires_the_originating_session_id() {
        assert!(
            serde_json::from_value::<StopSessionRequest>(serde_json::json!({
                "session_id": "sess_1"
            }))
            .is_ok()
        );
        assert!(serde_json::from_value::<StopSessionRequest>(serde_json::json!({})).is_err());
        assert!(
            serde_json::from_value::<StopSessionRequest>(serde_json::json!({
                "session_id": "sess_1",
                "force": true
            }))
            .is_err()
        );
    }

    #[test]
    fn parse_git_head_reads_branch_refs_and_detached_sha() {
        assert_eq!(
            parse_git_head("ref: refs/heads/feat/branch-chip\n"),
            Some("feat/branch-chip".to_string())
        );
        assert_eq!(
            parse_git_head("ref: refs/heads/main"),
            Some("main".to_string())
        );
        assert_eq!(
            parse_git_head("0123456789abcdef0123456789abcdef01234567\n"),
            Some("0123456".to_string())
        );
    }

    #[test]
    fn parse_git_head_rejects_garbage_and_traversal() {
        assert_eq!(parse_git_head(""), None);
        assert_eq!(parse_git_head("ref: refs/tags/v1.0"), None);
        assert_eq!(parse_git_head("ref: refs/heads/../escape"), None);
        assert_eq!(parse_git_head("ref: refs/heads/has space"), None);
        assert_eq!(parse_git_head("not-a-sha"), None);
        assert_eq!(
            parse_git_head(&format!("ref: refs/heads/{}", "x".repeat(200))),
            None
        );
    }

    #[test]
    fn revoke_target_must_match_the_selected_workspace() {
        let selected = PathBuf::from("C:/workspace");
        assert!(revoke_target_allowed(
            Some(&selected),
            &PathBuf::from("C:/workspace")
        ));
        assert!(!revoke_target_allowed(
            Some(&selected),
            &PathBuf::from("C:/elsewhere")
        ));
        assert!(!revoke_target_allowed(None, &selected));
    }

    #[tokio::test]
    async fn status_snapshot_reports_disconnected_unready_state_by_default() {
        let state = BridgeState::new();
        let snapshot = state.sidecar_status_snapshot().await;
        assert!(!snapshot.connected);
        assert!(!snapshot.ready);
        assert_eq!(snapshot.session_id, None);
        assert_eq!(snapshot.generation, 0);
    }

    #[test]
    fn installed_sidecar_uses_the_unqualified_name_next_to_the_desktop_app() {
        let folder = Path::new("Helion Install");
        let executable = folder.join("helion-desktop");
        let installed = if cfg!(windows) { "helion.exe" } else { "helion" };
        let candidates = sidecar_binary_candidates(Some(&executable));
        assert_eq!(candidates.first(), Some(&folder.join(installed)));
        assert!(candidates.contains(&folder.join(sidecar_filename())));
    }

    #[test]
    fn assert_sidecar_present_returns_error_when_missing() {
        let prev = std::env::var("HELION_SIDECAR_PATH").ok();
        let prev_dir = std::env::var("HELION_SIDECAR_DIR").ok();
        std::env::remove_var("HELION_SIDECAR_PATH");
        std::env::remove_var("HELION_SIDECAR_DIR");
        let result = assert_sidecar_present();
        std::env::set_var(
            "HELION_SIDECAR_DIR",
            "Z:\\this-path-does-not-exist-anywhere",
        );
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
