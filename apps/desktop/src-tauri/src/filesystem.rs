#[cfg(test)]
use std::fs::OpenOptions;
use std::path::Path;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::io::AsyncReadExt;
#[cfg(test)]
use tokio::io::AsyncWriteExt;

use crate::bridge::{assert_selected_workspace, BridgeState};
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
    state: State<'_, BridgeState>,
    root: String,
    relative: Option<String>,
) -> Result<Vec<DirEntry>, String> {
    let root = assert_selected_workspace(&state, &root)
        .await?
        .to_string_lossy()
        .into_owned();
    list_dir_in_root(root, relative).await
}

async fn list_dir_in_root(root: String, relative: Option<String>) -> Result<Vec<DirEntry>, String> {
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
    state: State<'_, BridgeState>,
    root: String,
    relative: String,
) -> Result<FileRead, String> {
    let root = assert_selected_workspace(&state, &root)
        .await?
        .to_string_lossy()
        .into_owned();
    read_file_in_root(root, relative).await
}

async fn read_file_in_root(root: String, relative: String) -> Result<FileRead, String> {
    let root_path = PathBuf::from(&root);
    let target = root_path.join(&relative);
    assert_within_root(&root_path, &target)?;
    let mut file = tokio::fs::File::open(&target)
        .await
        .map_err(|e| format!("open({}): {e}", target.display()))?;
    let metadata = file
        .metadata()
        .await
        .map_err(|e| format!("stat({}): {e}", target.display()))?;
    if !metadata.is_file() {
        return Err(format!("not a regular file: {}", target.display()));
    }
    if has_multiple_links(&file, &metadata) {
        return Err(format!(
            "refusing to read hard-linked file: {}",
            target.display()
        ));
    }
    assert_open_path_matches_handle(&root_path, &target, &file).await?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err(format!(
            "file too large ({} bytes > {} limit): {}",
            metadata.len(),
            MAX_FILE_BYTES,
            target.display()
        ));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    (&mut file)
        .take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| format!("read({}): {e}", target.display()))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(format!(
            "file grew beyond the {} byte limit while reading: {}",
            MAX_FILE_BYTES,
            target.display()
        ));
    }
    let after_read = file
        .metadata()
        .await
        .map_err(|e| format!("stat({}): {e}", target.display()))?;
    let modified_changed = match (metadata.modified(), after_read.modified()) {
        (Ok(before), Ok(after)) => before != after,
        _ => true,
    };
    if after_read.len() != metadata.len() || modified_changed {
        return Err(format!("file changed while reading: {}", target.display()));
    }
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

async fn assert_open_path_matches_handle(
    root: &Path,
    target: &Path,
    opened: &tokio::fs::File,
) -> Result<(), String> {
    assert_within_root(root, target)?;
    let current = tokio::fs::File::open(target)
        .await
        .map_err(|e| format!("reopen({}): {e}", target.display()))?;
    if same_file_identity(opened, &current).await {
        Ok(())
    } else {
        Err(format!("file changed while opening: {}", target.display()))
    }
}

#[cfg(unix)]
async fn same_file_identity(opened: &tokio::fs::File, current: &tokio::fs::File) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(opened) = opened.metadata().await else {
        return false;
    };
    let Ok(current) = current.metadata().await else {
        return false;
    };
    opened.dev() == current.dev() && opened.ino() == current.ino()
}

#[cfg(windows)]
async fn same_file_identity(opened: &tokio::fs::File, current: &tokio::fs::File) -> bool {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    #[repr(C)]
    struct ByHandleFileInformation {
        attributes: u32,
        creation_time: FileTime,
        last_access_time: FileTime,
        last_write_time: FileTime,
        volume_serial_number: u32,
        file_size_high: u32,
        file_size_low: u32,
        number_of_links: u32,
        file_index_high: u32,
        file_index_low: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(
            file: *mut c_void,
            information: *mut ByHandleFileInformation,
        ) -> i32;
    }

    let get_identity = |file: &tokio::fs::File| {
        let mut information = std::mem::MaybeUninit::<ByHandleFileInformation>::uninit();
        let succeeded =
            unsafe { GetFileInformationByHandle(file.as_raw_handle(), information.as_mut_ptr()) };
        if succeeded == 0 {
            return None;
        }
        let information = unsafe { information.assume_init() };
        Some((
            information.volume_serial_number,
            information.file_index_high,
            information.file_index_low,
        ))
    };
    get_identity(opened).is_some_and(|opened| get_identity(current) == Some(opened))
}

#[cfg(not(any(unix, windows)))]
async fn same_file_identity(_opened: &tokio::fs::File, _current: &tokio::fs::File) -> bool {
    false
}

#[cfg(unix)]
fn has_multiple_links(_file: &tokio::fs::File, metadata: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    metadata.nlink() > 1
}

#[cfg(windows)]
fn has_multiple_links(file: &tokio::fs::File, _metadata: &std::fs::Metadata) -> bool {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    #[repr(C)]
    struct ByHandleFileInformation {
        attributes: u32,
        creation_time: FileTime,
        last_access_time: FileTime,
        last_write_time: FileTime,
        volume_serial_number: u32,
        file_size_high: u32,
        file_size_low: u32,
        number_of_links: u32,
        file_index_high: u32,
        file_index_low: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(
            file: *mut c_void,
            information: *mut ByHandleFileInformation,
        ) -> i32;
    }

    let mut information = std::mem::MaybeUninit::<ByHandleFileInformation>::uninit();
    let succeeded =
        unsafe { GetFileInformationByHandle(file.as_raw_handle(), information.as_mut_ptr()) };
    if succeeded == 0 {
        return true;
    }
    unsafe { information.assume_init().number_of_links > 1 }
}

#[cfg(not(any(unix, windows)))]
fn has_multiple_links(_file: &tokio::fs::File, _metadata: &std::fs::Metadata) -> bool {
    false
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileRead {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
    pub text: String,
}

#[cfg(test)]
async fn write_file_in_root(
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
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(format!(
            "file too large ({} bytes > {} limit)",
            bytes.len(),
            MAX_FILE_BYTES
        ));
    }
    let (tmp, mut file) = create_temp_file(&target)?;
    if let Err(e) = file.write_all(&bytes).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(format!("tmp write: {e}"));
    }
    if let Err(e) = file.sync_all().await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(format!("tmp sync: {e}"));
    }
    drop(file);
    match tokio::fs::symlink_metadata(&target).await {
        Ok(metadata) if metadata.is_file() => {
            if let Err(e) = tokio::fs::set_permissions(&tmp, metadata.permissions()).await {
                let _ = tokio::fs::remove_file(&tmp).await;
                return Err(format!("preserve file permissions: {e}"));
            }
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(format!("inspect existing file: {e}"));
        }
    }
    if let Err(e) = tokio::fs::rename(&tmp, &target).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(format!("rename: {e}"));
    }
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

#[cfg(test)]
fn create_temp_file(target: &Path) -> Result<(PathBuf, tokio::fs::File), String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("no parent for {}", target.display()))?;
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| format!("invalid filename: {}", target.display()))?;
    for _ in 0..8 {
        let mut nonce = [0u8; 12];
        getrandom::fill(&mut nonce).map_err(|e| format!("temporary file nonce failed: {e}"))?;
        let suffix = nonce.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let temp = parent.join(format!(
            ".{name}.helion-{}-{suffix}.tmp",
            std::process::id()
        ));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&temp) {
            Ok(file) => return Ok((temp, tokio::fs::File::from_std(file))),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("temporary file create failed: {e}")),
        }
    }
    Err("could not allocate a unique temporary file".to_string())
}

#[tauri::command]
pub async fn stat_file(
    state: State<'_, BridgeState>,
    root: String,
    relative: String,
) -> Result<FileStat, String> {
    let root = assert_selected_workspace(&state, &root)
        .await?
        .to_string_lossy()
        .into_owned();
    stat_file_in_root(root, relative).await
}

async fn stat_file_in_root(root: String, relative: String) -> Result<FileStat, String> {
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
        let entries = list_dir_in_root(dir.display().to_string(), None)
            .await
            .unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"a.txt"));
        assert!(names.contains(&"sub"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn read_file_round_trip() {
        let dir = tempdir();
        std::fs::write(dir.join("r.txt"), "hello").unwrap();
        let read = read_file_in_root(dir.display().to_string(), "r.txt".to_string())
            .await
            .unwrap();
        assert_eq!(read.text, "hello");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn read_file_rejects_files_over_the_read_limit() {
        let dir = tempdir();
        std::fs::write(
            dir.join("large.txt"),
            vec![b'x'; (MAX_FILE_BYTES + 1) as usize],
        )
        .unwrap();

        let result = read_file_in_root(dir.display().to_string(), "large.txt".to_string()).await;
        assert!(result.is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn read_file_rejects_hard_linked_file() {
        let dir = tempdir();
        let outside = tempdir();
        let outside_file = outside.join("secret.txt");
        std::fs::write(&outside_file, "outside secret").unwrap();
        std::fs::hard_link(&outside_file, dir.join("linked.txt")).unwrap();

        let result = read_file_in_root(dir.display().to_string(), "linked.txt".to_string()).await;
        assert!(result.is_err());
        assert_eq!(
            std::fs::read_to_string(outside_file).unwrap(),
            "outside secret"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[tokio::test]
    async fn read_file_rejects_path_replaced_after_open() {
        let dir = tempdir();
        let outside = tempdir();
        let target = dir.join("document.txt");
        let outside_file = outside.join("secret.txt");
        std::fs::write(&target, "workspace content").unwrap();
        std::fs::write(&outside_file, "outside secret").unwrap();
        let opened = tokio::fs::File::open(&target).await.unwrap();

        std::fs::remove_file(&target).unwrap();
        std::fs::hard_link(&outside_file, &target).unwrap();

        let result = assert_open_path_matches_handle(&dir, &target, &opened).await;
        assert!(result.is_err());
        assert_eq!(
            std::fs::read_to_string(outside_file).unwrap(),
            "outside secret"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[tokio::test]
    async fn write_file_creates_and_renames() {
        let dir = tempdir();
        let stat = write_file_in_root(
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

    #[cfg(unix)]
    #[tokio::test]
    async fn write_file_uses_private_mode_for_new_files_and_preserves_existing_mode() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};

        let dir = tempdir();
        write_file_in_root(
            dir.display().to_string(),
            "new.txt".to_string(),
            "private".to_string(),
        )
        .await
        .unwrap();
        assert_eq!(
            std::fs::metadata(dir.join("new.txt")).unwrap().mode() & 0o777,
            0o600
        );

        let existing = dir.join("existing.txt");
        std::fs::write(&existing, "old").unwrap();
        std::fs::set_permissions(&existing, std::fs::Permissions::from_mode(0o640)).unwrap();
        write_file_in_root(
            dir.display().to_string(),
            "existing.txt".to_string(),
            "new".to_string(),
        )
        .await
        .unwrap();
        assert_eq!(std::fs::metadata(existing).unwrap().mode() & 0o777, 0o640);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn write_file_rejects_content_over_the_read_limit() {
        let dir = tempdir();
        let content = "x".repeat((MAX_FILE_BYTES + 1) as usize);
        let result =
            write_file_in_root(dir.display().to_string(), "large.txt".to_string(), content).await;
        assert!(result.is_err());
        assert!(!dir.join("large.txt").exists());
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
        let result = read_file_in_root(
            dir_abs.display().to_string(),
            format!("../{}", outside.file_name().unwrap().to_string_lossy()),
        )
        .await;
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(result.is_err());
    }
}
