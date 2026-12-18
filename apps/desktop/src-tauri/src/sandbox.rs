use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SandboxBackend {
    MacosSeatbelt,
    LinuxBubblewrap,
    WindowsAppContainer,
    WindowsJobObject,
    None,
}

impl SandboxBackend {
    pub fn display_name(self) -> &'static str {
        match self {
            SandboxBackend::MacosSeatbelt => "macOS sandbox-exec",
            SandboxBackend::LinuxBubblewrap => "Linux bubblewrap (bwrap)",
            SandboxBackend::WindowsAppContainer => "Windows AppContainer",
            SandboxBackend::WindowsJobObject => "Windows Job Object",
            SandboxBackend::None => "none — OS-level containment is disabled",
        }
    }

    /// What the backend actually enforces.
    ///
    /// The status bar shows the selected mechanism and its actual guarantees.
    pub fn guarantee(self) -> &'static str {
        match self {
            SandboxBackend::MacosSeatbelt => {
                "writes outside the project are denied, the network is denied unless the policy allows it"
            }
            SandboxBackend::LinuxBubblewrap => {
                "writes outside the project are denied, the network is denied unless the policy allows it"
            }
            SandboxBackend::WindowsAppContainer => {
                "the workspace is explicitly granted, sibling user files are denied, Windows system and private AppContainer profile resources remain accessible, and network follows policy"
            }
            SandboxBackend::WindowsJobObject => {
                "the process tree is contained and killed with the run; the filesystem and the network are NOT isolated"
            }
            SandboxBackend::None => "no OS-level containment — commands run unrestricted",
        }
    }

    pub fn from_env() -> SandboxBackend {
        if let Ok(b) = std::env::var("HELION_SANDBOX") {
            return from_env_value(&b);
        }
        detect_backend()
    }
}

fn from_env_value(value: &str) -> SandboxBackend {
    match value {
        "macos-seatbelt" => SandboxBackend::MacosSeatbelt,
        "linux-bubblewrap" => SandboxBackend::LinuxBubblewrap,
        "windows-appcontainer" => SandboxBackend::WindowsAppContainer,
        "windows-job-object" => SandboxBackend::WindowsJobObject,
        "none" => SandboxBackend::None,
        _ => SandboxBackend::None,
    }
}

pub fn detect_backend() -> SandboxBackend {
    if cfg!(target_os = "macos") {
        SandboxBackend::MacosSeatbelt
    } else if cfg!(target_os = "linux") {
        SandboxBackend::LinuxBubblewrap
    } else if cfg!(target_os = "windows") {
        SandboxBackend::WindowsAppContainer
    } else {
        SandboxBackend::None
    }
}

pub fn policy_path() -> PathBuf {
    if let Ok(p) = std::env::var("HELION_POLICY_FILE") {
        return PathBuf::from(p);
    }
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("./packages/security/policy/default.toml"),
        PathBuf::from("../packages/security/policy/default.toml"),
        PathBuf::from("../../packages/security/policy/default.toml"),
    ];
    if !manifest_dir.is_empty() {
        candidates
            .push(PathBuf::from(&manifest_dir).join("../../packages/security/policy/default.toml"));
        candidates.push(
            PathBuf::from(&manifest_dir).join("../../../packages/security/policy/default.toml"),
        );
    }
    for c in candidates {
        if c.exists() {
            return c;
        }
    }
    PathBuf::from("./packages/security/policy/default.toml")
}

pub fn assert_within_root(root: &Path, target: &Path) -> Result<(), String> {
    let root_canon = root
        .canonicalize()
        .map_err(|e| format!("canonicalize root: {e}"))?;
    let target_abs = if target.is_absolute() {
        target.to_path_buf()
    } else {
        root_canon.join(target)
    };
    // canonicalize() fails when the target does not exist yet (write_file
    // creates it inside root). Walk up to the nearest existing ancestor and
    // canonicalize that, so a not-yet-created file inside the root passes
    // while anything escaping the root (symlink, `..`, absolute elsewhere)
    // is still caught.
    let mut probe = target_abs.clone();
    let mut suffix: Vec<std::ffi::OsString> = Vec::new();
    let target_canon = loop {
        match probe.canonicalize() {
            Ok(canon) => {
                let mut full = canon;
                for part in suffix.iter().rev() {
                    full.push(part);
                }
                break full;
            }
            Err(_) => {
                let name = probe.file_name().map(|s| s.to_os_string());
                match (name, probe.parent()) {
                    (Some(name), Some(parent)) if !parent.as_os_str().is_empty() => {
                        suffix.push(name);
                        probe = parent.to_path_buf();
                    }
                    _ => {
                        return Err(format!(
                            "canonicalize target: {} does not exist and has no readable ancestor",
                            target_abs.display()
                        ));
                    }
                }
            }
        }
    };
    if target_canon.starts_with(&root_canon) {
        Ok(())
    } else {
        Err(format!(
            "path escape: {} is outside of {}",
            target_canon.display(),
            root_canon.display()
        ))
    }
}

pub fn build_seatbelt_profile(root: &Path, allow_network: bool) -> String {
    let net = if allow_network {
        "(allow network*)"
    } else {
        "(deny network*)"
    };
    format!(
        r#"(version 1)
(deny default)
(allow file-read* file-write* (subpath "{root}"))
(allow process-exec)
{net}
(allow sysctl-read)
"#,
        root = root.display(),
        net = net
    )
}

pub fn build_bwrap_command(
    root: &Path,
    cmd: &[String],
    allow_network: bool,
) -> Option<Vec<String>> {
    if cmd.is_empty() {
        return None;
    }
    let mut out: Vec<String> = vec![
        "bwrap".to_string(),
        "--ro-bind".to_string(),
        "/".to_string(),
        "/".to_string(),
        "--bind".to_string(),
        root.display().to_string(),
        root.display().to_string(),
        "--dev".to_string(),
        "/dev".to_string(),
        "--tmpfs".to_string(),
        "/tmp".to_string(),
        "--proc".to_string(),
        "/proc".to_string(),
    ];
    if !allow_network {
        out.push("--unshare-net".to_string());
    }
    out.extend_from_slice(cmd);
    Some(out)
}

pub fn build_windows_job_object_command(cmd: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(cmd.len() + 1);
    out.push("cmd.exe".to_string());
    out.push("/C".to_string());
    out.extend_from_slice(cmd);
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxStatus {
    pub backend: SandboxBackend,
    pub shell_allowed: bool,
    /// The human-readable name of the mechanism.
    pub backend_name: String,
    /// What the mechanism actually enforces.
    pub guarantee: String,
    pub allow_network: bool,
    pub policy_path: String,
    pub policy_loaded: bool,
}

/// Read a `key = value` setting from a policy file.
///
/// The file is TOML; this is a deliberately small reader, because the status
/// only needs two booleans and must not fail on a file the runtime can
/// parse.
fn policy_setting(raw: &str, key: &str) -> Option<String> {
    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        if name.trim() != key {
            continue;
        }
        let value = value.trim();
        let value = value
            .strip_prefix('"')
            .and_then(|v| v.strip_suffix('"'))
            .unwrap_or(value);
        return Some(value.to_string());
    }
    None
}

pub async fn collect_status(app: &tauri::AppHandle) -> SandboxStatus {
    let path = policy_path();
    let (allow_network, loaded, backend) = match std::fs::read_to_string(&path) {
        Ok(raw) => {
            let allow = matches!(
                policy_setting(&raw, "allowNetwork").as_deref(),
                Some("true")
            ) || matches!(
                policy_setting(&raw, "allow_network").as_deref(),
                Some("true")
            );
            // The policy may select the mechanism, or disable it. `auto` means
            // "the platform's mechanism", which is what the runtime does.
            let backend = match policy_setting(&raw, "backend").as_deref() {
                Some("macos-seatbelt") => SandboxBackend::MacosSeatbelt,
                Some("linux-bubblewrap") => SandboxBackend::LinuxBubblewrap,
                Some("windows-appcontainer") => SandboxBackend::WindowsAppContainer,
                Some("windows-job-object") => SandboxBackend::WindowsJobObject,
                Some("none") => SandboxBackend::None,
                _ => SandboxBackend::from_env(),
            };
            (allow, true, backend)
        }
        Err(_) => (false, false, SandboxBackend::from_env()),
    };
    let mut status = SandboxStatus {
        backend,
        shell_allowed: shell_allowed(backend),
        backend_name: backend.display_name().to_string(),
        guarantee: backend.guarantee().to_string(),
        allow_network,
        policy_path: path.display().to_string(),
        policy_loaded: loaded,
    };
    if backend == SandboxBackend::WindowsAppContainer
        && !probe_appcontainer(app, allow_network).await
    {
        status.shell_allowed = false;
        status.backend_name.push_str(" (unavailable)");
        status.guarantee = "AppContainer profile setup failed; shell execution is refused".into();
    }
    status
}

async fn probe_appcontainer(app: &tauri::AppHandle, allow_network: bool) -> bool {
    use tauri_plugin_shell::{process::CommandEvent, ShellExt};

    let Ok(mut command) = app.shell().sidecar("helion-sandbox") else {
        return false;
    };
    if allow_network {
        command = command.args(["--probe-appcontainer", "--allow-network"]);
    } else {
        command = command.args(["--probe-appcontainer"]);
    }
    let Ok((mut events, _child)) = command.spawn() else {
        return false;
    };
    while let Some(event) = events.recv().await {
        match event {
            CommandEvent::Terminated(payload) => return payload.code == Some(0),
            CommandEvent::Error(_) => return false,
            _ => {}
        }
    }
    false
}

fn shell_allowed(backend: SandboxBackend) -> bool {
    backend != SandboxBackend::WindowsJobObject && backend != SandboxBackend::None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_windows_backend_does_not_claim_filesystem_isolation() {
        // The Job Object contains the process tree. It does not isolate the
        // filesystem or the network, and the status must not imply that it
        // does.
        let guarantee = SandboxBackend::WindowsJobObject.guarantee();
        assert!(guarantee.contains("NOT isolated"));
        assert!(SandboxBackend::WindowsJobObject
            .display_name()
            .contains("Job Object"));
        assert!(!SandboxBackend::WindowsJobObject
            .display_name()
            .contains("AppContainer"));
    }

    #[test]
    fn appcontainer_backend_matches_the_runtime_contract() {
        let backend = from_env_value("windows-appcontainer");
        assert_eq!(backend, SandboxBackend::WindowsAppContainer);
        assert!(shell_allowed(backend));
        let guarantee = backend.guarantee();
        assert!(guarantee.contains("sibling user files are denied"));
        assert!(guarantee.contains("Windows system"));
        assert!(guarantee.contains("network follows policy"));
    }

    #[test]
    fn a_disabled_sandbox_says_so() {
        assert!(SandboxBackend::None
            .guarantee()
            .contains("no OS-level containment"));
        assert!(SandboxBackend::None.display_name().contains("disabled"));
        assert!(!shell_allowed(SandboxBackend::None));
    }

    #[test]
    fn the_policy_reader_finds_a_setting() {
        let raw = "# comment\nbackend = \"none\"\nallowNetwork = true\n";
        assert_eq!(policy_setting(raw, "backend").as_deref(), Some("none"));
        assert_eq!(policy_setting(raw, "allowNetwork").as_deref(), Some("true"));
        assert_eq!(policy_setting(raw, "missing"), None);
    }

    #[test]
    fn the_policy_reader_ignores_comments_and_blank_lines() {
        let raw = "\n# backend = \"none\"\n\n  backend = \"auto\"  \n";
        assert_eq!(policy_setting(raw, "backend").as_deref(), Some("auto"));
    }

    #[test]
    fn seatbelt_profile_includes_root_and_default_deny() {
        let root = Path::new("/tmp/proj");
        let profile = build_seatbelt_profile(root, false);
        assert!(profile.contains("/tmp/proj"));
        assert!(profile.contains("(deny default)"));
        assert!(profile.contains("(deny network*)"));
    }

    #[test]
    fn seatbelt_profile_can_allow_network() {
        let root = Path::new("/tmp/proj");
        let profile = build_seatbelt_profile(root, true);
        assert!(profile.contains("(allow network*)"));
    }

    #[test]
    fn bwrap_command_includes_root() {
        let root = Path::new("/tmp/proj");
        let cmd = vec!["echo".to_string(), "hi".to_string()];
        let full = build_bwrap_command(root, &cmd, false).unwrap();
        assert!(full.contains(&"bwrap".to_string()));
        assert!(full.contains(&"--unshare-net".to_string()));
        assert!(full.iter().any(|s| s.contains("/tmp/proj")));
        assert_eq!(full.last().unwrap(), "hi");
    }

    #[test]
    fn bwrap_can_allow_network() {
        let root = Path::new("/tmp/proj");
        let cmd = vec!["curl".to_string(), "example.com".to_string()];
        let full = build_bwrap_command(root, &cmd, true).unwrap();
        assert!(!full.contains(&"--unshare-net".to_string()));
    }

    #[test]
    fn bwrap_returns_none_on_empty_cmd() {
        let root = Path::new("/tmp/proj");
        assert!(build_bwrap_command(root, &[], false).is_none());
    }

    #[test]
    fn windows_command_uses_cmd_exe() {
        let cmd = vec!["echo".to_string(), "hi".to_string()];
        let full = build_windows_job_object_command(&cmd);
        assert_eq!(full[0], "cmd.exe");
        assert_eq!(full[1], "/C");
        assert_eq!(full[2], "echo");
    }

    #[test]
    fn assert_within_root_allows_inside() {
        let dir = tempdir();
        let inside = dir.join("sub.txt");
        std::fs::write(&inside, "x").unwrap();
        assert!(assert_within_root(&dir, &inside).is_ok());
    }

    #[test]
    fn assert_within_root_blocks_outside() {
        let dir = tempdir();
        // Canonicalise first: when tempdir() falls back to the relative
        // target/ path, the parent-derived sibling would also be relative —
        // and assert_within_root would (correctly) treat a relative target as
        // relative-to-root. Absolute paths keep this test about the jail,
        // not about path relativity.
        let dir_abs = std::fs::canonicalize(&dir).unwrap();
        let outside = dir_abs
            .parent()
            .map(|p| p.join(format!("__escape_test_{}", std::process::id())))
            .unwrap_or_else(|| PathBuf::from(format!("/__escape_test_{}", std::process::id())));
        std::fs::write(&outside, "x").unwrap();
        let result = assert_within_root(&dir_abs, &outside);
        let _ = std::fs::remove_file(&outside);
        assert!(result.is_err());
    }

    fn tempdir() -> std::path::PathBuf {
        let base = std::env::temp_dir();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let p = base.join(format!("helion_sandbox_test_{stamp}"));
        if std::fs::create_dir_all(&p).is_ok() {
            return p;
        }
        // System temp dir not writable (e.g. under the DSH sandbox): fall back
        // to a temp dir under the crate's target dir.
        let fallback = PathBuf::from(format!("target/test-temp-{stamp}"));
        std::fs::create_dir_all(&fallback).unwrap();
        fallback
    }
}
