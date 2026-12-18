// The desktop's session commands.
//
// The session store is the CLI's: it is a SQLite database plus an
// append-only journal, and the CLI is what owns it. The desktop used to
// read `<id>.json` files itself — a format the store stopped writing
// when it moved to SQLite — so its session list was empty for every
// session the product actually creates.
//
// The commands below ask the binary that owns the store instead. There is
// one implementation of "what the sessions are", and the desktop cannot
// drift away from it.

use serde_json::Value;
use tauri::{AppHandle, State};

use crate::bridge::{assert_selected_workspace, BridgeState};
use crate::sidecar;

/// The sessions of a project, as the store knows them.
#[tauri::command]
pub async fn list_sessions(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<Value, String> {
    let cwd = assert_selected_workspace(&state, &cwd)
        .await?
        .to_string_lossy()
        .into_owned();
    let out = sidecar::run_helion(
        &app,
        &[
            "sessions".to_string(),
            "list".to_string(),
            "--json".to_string(),
            "--cwd".to_string(),
            cwd,
        ],
    )
    .await?;
    serde_json::from_str(&out).map_err(|e| format!("the session list is not JSON: {e}"))
}

/// The redacted pre-session review snapshot for a project (HELION_SHIP
/// §7.2): rule-file presence, hook events, endpoint host, trust state.
/// Built by the CLI from the same loaders the runtime uses; the desktop
/// only renders it. No credentials or file contents ever cross here.
#[tauri::command]
pub async fn get_project_review(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
) -> Result<Value, String> {
    let cwd = assert_selected_workspace(&state, &cwd)
        .await?
        .to_string_lossy()
        .into_owned();
    let out = sidecar::run_helion(
        &app,
        &[
            "project-review".to_string(),
            "--cwd".to_string(),
            cwd,
        ],
    )
    .await?;
    serde_json::from_str(&out).map_err(|e| format!("the project review is not JSON: {e}"))
}

/// One session's record, or `null` when there is no such session.
#[tauri::command]
pub async fn get_session(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
    id: String,
) -> Result<Option<Value>, String> {
    let cwd = assert_selected_workspace(&state, &cwd)
        .await?
        .to_string_lossy()
        .into_owned();
    assert_session_id(&id)?;
    let out = sidecar::run_helion(
        &app,
        &[
            "sessions".to_string(),
            "show".to_string(),
            id,
            "--json".to_string(),
            "--cwd".to_string(),
            cwd,
        ],
    )
    .await?;
    Ok(session_or_none(out)?)
}

/// The record of a session, or `None` when the store has no such session.
///
/// The CLI reports a session that does not exist as `null`, so the
/// distinction between "no such session" and "an empty session" survives.
fn session_or_none(out: String) -> Result<Option<Value>, String> {
    let value: Value =
        serde_json::from_str(&out).map_err(|e| format!("the session record is not JSON: {e}"))?;
    Ok(if value.is_null() { None } else { Some(value) })
}

/// Delete a session. Returns whether it was there.
#[tauri::command]
pub async fn delete_session(
    app: AppHandle,
    state: State<'_, BridgeState>,
    cwd: String,
    id: String,
) -> Result<bool, String> {
    let cwd = assert_selected_workspace(&state, &cwd)
        .await?
        .to_string_lossy()
        .into_owned();
    assert_session_id(&id)?;
    let out = sidecar::run_helion(
        &app,
        &[
            "sessions".to_string(),
            "delete".to_string(),
            id,
            "--json".to_string(),
            "--cwd".to_string(),
            cwd,
        ],
    )
    .await?;
    let value: Value =
        serde_json::from_str(&out).map_err(|e| format!("the delete result is not JSON: {e}"))?;
    Ok(value.as_bool().unwrap_or(false))
}

fn assert_session_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("invalid session id".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_id_validation_rejects_path_syntax() {
        assert!(assert_session_id("sess_01-az").is_ok());
        assert!(assert_session_id("../outside").is_err());
        assert!(assert_session_id(&"x".repeat(65)).is_err());
    }

    /// A session that does not exist is `null`, not an error.
    #[test]
    fn a_missing_session_is_null() {
        let parsed = session_or_none("null".to_string()).expect("null is valid JSON");
        assert!(parsed.is_none());
    }

    /// A session that exists is the record the store reported.
    #[test]
    fn a_session_record_is_kept() {
        let parsed = session_or_none(
            r#"{"metadata":{"id":"sess_1","title":"A session","cwd":"/repo","model":"m","createdAt":1,"updatedAt":2},"messages":[{"role":"user","content":"hi"}]}"#.to_string(),
        )
        .expect("a record is valid JSON");
        let record = parsed.expect("the session is there");
        let metadata = record.get("metadata").expect("the record has metadata");
        assert_eq!(metadata.get("id").and_then(Value::as_str), Some("sess_1"));
        // The store's own names are the ones that survive.
        assert!(metadata.get("createdAt").is_some());
        assert!(metadata.get("created_at").is_none());
        assert_eq!(
            record
                .get("messages")
                .and_then(Value::as_array)
                .map(Vec::len),
            Some(1)
        );
    }

    /// Output that is not JSON is an error, not a silent empty session.
    #[test]
    fn output_that_is_not_json_is_an_error() {
        assert!(session_or_none("not json".to_string()).is_err());
    }
}
