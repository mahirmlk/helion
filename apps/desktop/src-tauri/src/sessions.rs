use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionMetadata {
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub model: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    pub tool_call_id: Option<String>,
    pub name: Option<String>,
    pub tool_calls: Option<Vec<ToolCallInfo>>,
    pub finish_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallInfo {
    pub id: String,
    pub name: String,
    pub arguments: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionFile {
    pub version: u32,
    pub metadata: SessionMetadata,
    pub messages: Vec<ChatMessage>,
}

fn project_root_dir(cwd: &str) -> PathBuf {
    let mut p = PathBuf::from(cwd);
    p.push(".helion");
    p.push("sessions");
    p
}

fn user_sessions_dir() -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        std::env::var("APPDATA").ok().map(|p| {
            let mut x = PathBuf::from(p);
            x.push("helion");
            x.push("sessions");
            x
        })
    } else {
        std::env::var("XDG_DATA_HOME")
            .ok()
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME").ok().map(|h| {
                    let mut x = PathBuf::from(h);
                    x.push(".local");
                    x.push("share");
                    x.push("helion");
                    x.push("sessions");
                    x
                })
            })
    }
}

fn session_dirs(cwd: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = vec![project_root_dir(cwd)];
    if let Some(user) = user_sessions_dir() {
        out.push(user.join(hash_cwd(cwd)));
    }
    out
}

fn hash_cwd(cwd: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    cwd.hash(&mut h);
    format!("{:x}", h.finish())
}

async fn read_session(path: &Path) -> Result<SessionFile, String> {
    use tokio::io::AsyncReadExt as _;
    // Cap single reads so a corrupt/huge session file can't OOM the host.
    const MAX_SESSION_BYTES: u64 = 16 * 1024 * 1024;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|e| format!("open({}): {e}", path.display()))?;
    let mut buf = Vec::new();
    file.take(MAX_SESSION_BYTES)
        .read_to_end(&mut buf)
        .await
        .map_err(|e| format!("read({}): {e}", path.display()))?;
    let parsed: SessionFile = serde_json::from_slice(&buf)
        .map_err(|e| format!("parse({}): {e}", path.display()))?;
    Ok(parsed)
}

/// Session ids are `sess_<base36>_<rand>` (plus legacy alphanumerics):
/// anything else — `..`, `/`, `\`, absolute paths — is rejected so a
/// hostile id can never escape the sessions directory.
fn session_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 128 {
        return Err("invalid session id".to_string());
    }
    let ok = id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !ok {
        return Err("invalid session id".to_string());
    }
    Ok(dir.join(format!("{id}.json")))
}

#[tauri::command]
pub async fn list_sessions(cwd: String) -> Result<Vec<SessionMetadata>, String> {
    let mut out: Vec<SessionMetadata> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for dir in session_dirs(&cwd) {
        let mut rd = match tokio::fs::read_dir(&dir).await {
            Ok(rd) => rd,
            Err(_) => continue,
        };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".json") || name.contains(".tmp-") {
                continue;
            }
            let id = name.trim_end_matches(".json").to_string();
            if !seen.insert(id.clone()) {
                continue;
            }
            if let Ok(rec) = read_session(&entry.path()).await {
                out.push(rec.metadata);
            }
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

#[tauri::command]
pub async fn get_session(cwd: String, id: String) -> Result<Option<SessionFile>, String> {
    for dir in session_dirs(&cwd) {
        let candidate = session_path(&dir, &id)?;
        if let Ok(rec) = read_session(&candidate).await {
            return Ok(Some(rec));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn delete_session(cwd: String, id: String) -> Result<bool, String> {
    let mut removed = false;
    for dir in session_dirs(&cwd) {
        let candidate = session_path(&dir, &id)?;
        if tokio::fs::remove_file(&candidate).await.is_ok() {
            removed = true;
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tempdir() -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!(
            "helion_sessions_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(p.join("sessions")).unwrap();
        p
    }

    #[tokio::test]
    async fn list_sessions_reads_project_dir() {
        let dir = tempdir();
        let session_dir = dir.join(".helion").join("sessions");
        std::fs::create_dir_all(&session_dir).unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let cwd_str = dir.display().to_string();
        let file = SessionFile {
            version: 1,
            metadata: SessionMetadata {
                id: "sess_1".to_string(),
                title: "t".to_string(),
                cwd: cwd_str.clone(),
                model: "x".to_string(),
                created_at: now,
                updated_at: now,
                summary: None,
            },
            messages: vec![],
        };
        let path = session_dir.join("sess_1.json");
        std::fs::write(&path, serde_json::to_string(&file).unwrap()).unwrap();
        let list = list_sessions(cwd_str).await.unwrap();
        assert!(list.iter().any(|m| m.id == "sess_1"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_path_rejects_traversal() {
        let dir = Path::new("/tmp/helion-sessions");
        assert!(session_path(dir, "sess_abc123").is_ok());
        assert!(session_path(dir, "bg_001-x").is_ok());
        assert!(session_path(dir, "../secret").is_err());
        assert!(session_path(dir, "..\\secret").is_err());
        assert!(session_path(dir, "/etc/passwd").is_err());
        assert!(session_path(dir, "a/b").is_err());
        assert!(session_path(dir, "").is_err());
        assert!(session_path(dir, "sess_1.json").is_err());
    }
}
