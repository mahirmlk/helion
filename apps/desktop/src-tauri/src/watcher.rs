use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use notify::event::{CreateKind, ModifyKind, RemoveKind, RenameMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct WatchEvent {
    pub path: String,
    pub kind: String,
    /// Watcher generation: bumped per `watch()` call so a batch produced
    /// by a previous workspace's watcher can never land in the new one.
    pub generation: u64,
}

pub struct WatcherHandle {
    pub watcher: RecommendedWatcher,
}

#[derive(Debug, Clone)]
struct PendingChange {
    path: String,
    kind: String,
}

static NEXT_WATCH_GENERATION: AtomicU64 = AtomicU64::new(1);
const BATCH_WINDOW: Duration = Duration::from_millis(75);

/// Coalesce one collection window: last kind wins per path, first-seen
/// order preserved. An `overflow` sentinel (empty path) is emitted first
/// so the frontend rescans, followed by the deduped paths.
fn coalesce_changes(changes: Vec<PendingChange>, generation: u64) -> Vec<WatchEvent> {
    let mut out: Vec<WatchEvent> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut overflow = false;
    for change in changes {
        if change.kind == "overflow" {
            overflow = true;
            continue;
        }
        match index.get(&change.path) {
            Some(&i) => out[i].kind = change.kind,
            None => {
                index.insert(change.path.clone(), out.len());
                out.push(WatchEvent {
                    path: change.path,
                    kind: change.kind,
                    generation,
                });
            }
        }
    }
    if overflow {
        out.insert(
            0,
            WatchEvent {
                path: String::new(),
                kind: "overflow".to_string(),
                generation,
            },
        );
    }
    out
}

pub fn watch(app: AppHandle, root: &Path) -> Result<WatcherHandle, String> {
    let generation = NEXT_WATCH_GENERATION.fetch_add(1, Ordering::SeqCst);
    let root_owned = root.to_path_buf();
    let (tx, rx) = mpsc::channel::<PendingChange>();

    // Collector thread: notify bursts (build output, formatter passes)
    // coalesce into one emit per path per 75ms window instead of one
    // Tauri event per filesystem touch.
    let app_collector = app.clone();
    std::thread::spawn(move || loop {
        let first = match rx.recv() {
            Ok(change) => change,
            Err(_) => break,
        };
        let mut batch = vec![first];
        let deadline = Instant::now() + BATCH_WINDOW;
        let mut disconnected = false;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            match rx.recv_timeout(remaining) {
                Ok(change) => batch.push(change),
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    disconnected = true;
                    break;
                }
            }
        }
        for event in coalesce_changes(batch, generation) {
            let _ = app_collector.emit("fs://change", event);
        }
        if disconnected {
            break;
        }
    });

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let event = match res {
            Ok(event) => event,
            Err(_) => {
                let _ = tx.send(PendingChange {
                    path: String::new(),
                    kind: "overflow".to_string(),
                });
                return;
            }
        };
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
            let _ = tx.send(PendingChange {
                path: rel,
                kind: kind.to_string(),
            });
        }
    })
    .map_err(|e| format!("watcher init failed: {e}"))?;

    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| format!("watch failed: {e}"))?;

    Ok(WatcherHandle { watcher })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(path: &str, kind: &str) -> PendingChange {
        PendingChange {
            path: path.to_string(),
            kind: kind.to_string(),
        }
    }

    #[test]
    fn coalesces_repeated_touches_to_last_kind_in_first_seen_order() {
        let out = coalesce_changes(
            vec![
                change("a.ts", "modify"),
                change("b.ts", "create"),
                change("a.ts", "modify"),
                change("a.ts", "rename"),
            ],
            7,
        );
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].path, "a.ts");
        assert_eq!(out[0].kind, "rename");
        assert_eq!(out[1].path, "b.ts");
        assert_eq!(out[1].kind, "create");
        assert!(out.iter().all(|e| e.generation == 7));
    }

    #[test]
    fn emits_overflow_sentinel_first_when_present() {
        let out = coalesce_changes(vec![change("a.ts", "modify"), change("", "overflow")], 3);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].kind, "overflow");
        assert_eq!(out[0].path, "");
        assert_eq!(out[1].path, "a.ts");
    }

    #[test]
    fn empty_batch_stays_empty() {
        assert!(coalesce_changes(vec![], 1).is_empty());
    }
}
