use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::sandbox::assert_within_root;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileStat {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
    pub is_dir: bool,
    pub is_file: bool,
}

const MAX_DIR_ENTRIES: usize = 5_000;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;

#[tauri::command]
pub async fn list_dir(
    root: String,
    relative: Option<String>,
) -> Result<Vec<DirEntry>, String> {
    let root_path = PathBuf::from(&root);
    if !root_path.exists() {
        return Err(format!("root does not exist: {}", root));
    }
    let target = match relative {
        Some(rel) if !rel.is_empty() => {
            let candidate = root_path.join(&rel);
            assert_within_root(&root_path, &candidate)?;
            candidate
        }
        _ => root_path.clone(),
    };
    let mut entries = tokio::fs::read_dir(&target)
        .await
        .map_err(|e| format!("read_dir({}): {e}", target.display()))?;
    let mut out: Vec<DirEntry> = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|e| format!("read_dir entry: {e}"))?
    {
        if out.len() >= MAX_DIR_ENTRIES {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let metadata = match entry.metadata().await {
            Ok(m) => m,
            Err(_) => continue,
        };
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let kind = if metadata.is_symlink() {
            EntryKind::Symlink
        } else if metadata.is_dir() {
            EntryKind::Directory
        } else if metadata.is_file() {
            EntryKind::File
        } else {
            EntryKind::Other
        };
        out.push(DirEntry {
            name,
            path: path
                .strip_prefix(&root_path)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/"),
            kind,
            size: metadata.len(),
            modified_ms,
        });
    }
    out.sort_by(|a, b| match (a.kind, b.kind) {
        (EntryKind::Directory, EntryKind::Directory) | (EntryKind::File, EntryKind::File) => {
            a.name.cmp(&b.name)
        }
        (EntryKind::Directory, _) => std::cmp::Ordering::Less,
        (_, EntryKind::Directory) => std::cmp::Ordering::Greater,
        _ => a.name.cmp(&b.name),
    });
    Ok(out)
}

#[tauri::command]
pub async fn read_file(
    root: String,
    relative: String,
) -> Result<FileRead, String> {
    let root_path = PathBuf::from(&root);
    let target = root_path.join(&relative);
    assert_within_root(&root_path, &target)?;
    let metadata = tokio::fs::metadata(&target)
        .await
        .map_err(|e| format!("stat({}): {e}", target.display()))?;
    if metadata.is_dir() {
        return Err(format!("is a directory: {}", target.display()));
    }
    if metadata.len() > MAX_FILE_BYTES {
        return Err(format!(
            "file too large ({} bytes > {} limit): {}",
            metadata.len(),
            MAX_FILE_BYTES,
            target.display()
        ));
    }
    let bytes = tokio::fs::read(&target)
        .await
        .map_err(|e| format!("read({}): {e}", target.display()))?;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileRead {
        path: target
            .strip_prefix(&root_path)
            .unwrap_or(&target)
            .to_string_lossy()
            .replace('\\', "/"),
        size: metadata.len(),
        modified_ms,
        text,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileRead {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
    pub text: String,
}

#[tauri::command]
pub async fn write_file(
    root: String,
    relative: String,
    content: String,
) -> Result<FileStat, String> {
    let root_path = PathBuf::from(&root);
    let target = root_path.join(&relative);
    let parent = target
        .parent()
        .ok_or_else(|| format!("no parent for {}", target.display()))?;
    assert_within_root(&root_path, parent)?;
    tokio::fs::create_dir_all(parent)
        .await
        .map_err(|e| format!("mkdir -p ({}): {e}", parent.display()))?;
    let bytes = content.into_bytes();
    let tmp = target.with_extension(format!(
        "{}.tmp-{}",
        target
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or(""),
        std::process::id()
    ));
    tokio::fs::write(&tmp, &bytes)
        .await
        .map_err(|e| format!("tmp write: {e}"))?;
    tokio::fs::rename(&tmp, &target)
        .await
        .map_err(|e| format!("rename: {e}"))?;
    let metadata = tokio::fs::metadata(&target)
        .await
        .map_err(|e| format!("stat after write: {e}"))?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileStat {
        path: target
            .strip_prefix(&root_path)
            .unwrap_or(&target)
            .to_string_lossy()
            .replace('\\', "/"),
        size: metadata.len(),
        modified_ms,
        is_dir: metadata.is_dir(),
        is_file: metadata.is_file(),
    })
}

#[tauri::command]
pub async fn stat_file(root: String, relative: String) -> Result<FileStat, String> {
    let root_path = PathBuf::from(&root);
    let target = root_path.join(&relative);
    assert_within_root(&root_path, &target)?;
    let metadata = tokio::fs::metadata(&target)
        .await
        .map_err(|e| format!("stat({}): {e}", target.display()))?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileStat {
        path: target
            .strip_prefix(&root_path)
            .unwrap_or(&target)
            .to_string_lossy()
            .replace('\\', "/"),
        size: metadata.len(),
        modified_ms,
        is_dir: metadata.is_dir(),
        is_file: metadata.is_file(),
    })
}

pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let candidate = root.join(rel);
    assert_within_root(root, &candidate)?;
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tempdir() -> std::path::PathBuf {
        // Under the DSH sandbox the system temp dir may not be writable by
        // test binaries; fall back to a temp dir under the crate's target dir.
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let p = std::env::temp_dir().join(format!("helion_fs_test_{stamp}"));
        if std::fs::create_dir_all(&p).is_ok() {
            return p;
        }
        let fallback = PathBuf::from(format!("target/test-temp-{stamp}"));
        std::fs::create_dir_all(&fallback).unwrap();
        fallback
    }

    #[tokio::test]
    async fn list_dir_returns_files_and_dirs() {
        let dir = tempdir();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        let entries = list_dir(dir.display().to_string(), None).await.unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"a.txt"));
        assert!(names.contains(&"sub"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn read_file_round_trip() {
        let dir = tempdir();
        std::fs::write(dir.join("r.txt"), "hello").unwrap();
        let read = read_file(dir.display().to_string(), "r.txt".to_string())
            .await
            .unwrap();
        assert_eq!(read.text, "hello");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn write_file_creates_and_renames() {
        let dir = tempdir();
        let stat = write_file(
            dir.display().to_string(),
            "w.txt".to_string(),
            "world".to_string(),
        )
        .await
        .unwrap();
        assert_eq!(stat.size, 5);
        let on_disk = std::fs::read_to_string(dir.join("w.txt")).unwrap();
        assert_eq!(on_disk, "world");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn path_escape_blocked() {
        let dir = tempdir();
        // Canonicalise first so the `../` in the relative path really leaves
        // the jail (a relative dir would keep `..` inside it).
        let dir_abs = std::fs::canonicalize(&dir).unwrap();
        let outside = dir_abs
            .parent()
            .map(|p| {
                p.join(format!(
                    "outside_{}.txt",
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap()
                        .as_nanos()
                ))
            })
            .unwrap();
        std::fs::write(&outside, "nope").unwrap();
        let result = read_file(
            dir_abs.display().to_string(),
            format!("../{}", outside.file_name().unwrap().to_string_lossy()),
        )
        .await;
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(result.is_err());
    }
}
