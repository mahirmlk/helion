use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use notify::event::{CreateKind, ModifyKind, RemoveKind, RenameMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct WatchEvent {
    pub path: String,
    pub kind: String,
}

pub struct WatcherHandle {
    pub watcher: RecommendedWatcher,
}

pub fn watch(
    app: AppHandle,
    root: &Path,
) -> Result<WatcherHandle, String> {
    let app_for_event = app.clone();
    let root_owned = root.to_path_buf();

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let Ok(event) = res else { return };
        let kind = match event.kind {
            EventKind::Create(CreateKind::File) => "create",
            EventKind::Create(CreateKind::Folder) => "mkdir",
            EventKind::Modify(ModifyKind::Name(RenameMode::To)) => "rename",
            EventKind::Modify(ModifyKind::Data(_)) => "modify",
            EventKind::Modify(ModifyKind::Metadata(_)) => "metadata",
            EventKind::Remove(RemoveKind::File) => "delete",
            EventKind::Remove(RemoveKind::Folder) => "rmdir",
            _ => return,
        };
        for path in event.paths {
            let rel = path
                .strip_prefix(&root_owned)
                .unwrap_or(&path)
                .to_string_lossy()
                .to_string();
            let _ = app_for_event.emit(
                "fs://change",
                WatchEvent {
                    path: rel,
                    kind: kind.to_string(),
                },
            );
        }
    })
    .map_err(|e| format!("watcher init failed: {e}"))?;

    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| format!("watch failed: {e}"))?;

    let _ = Duration::from_millis(0);
    let _ = Arc::new(0u8);

    Ok(WatcherHandle { watcher })
}
