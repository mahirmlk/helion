use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SandboxBackend {
    MacosSeatbelt,
    LinuxBubblewrap,
    WindowsAppContainer,
    None,
}

impl SandboxBackend {
    pub fn display_name(self) -> &'static str {
        match self {
            SandboxBackend::MacosSeatbelt => "macOS sandbox-exec",
            SandboxBackend::LinuxBubblewrap => "Linux bubblewrap (bwrap)",
            SandboxBackend::WindowsAppContainer => "Windows AppContainer (planned)",
            SandboxBackend::None => "none",
        }
    }

    pub fn from_env() -> SandboxBackend {
        if let Ok(b) = std::env::var("HELION_SANDBOX") {
            return match b.as_str() {
                "macos-seatbelt" => SandboxBackend::MacosSeatbelt,
                "linux-bubblewrap" => SandboxBackend::LinuxBubblewrap,
                "windows-appcontainer" => SandboxBackend::WindowsAppContainer,
                "none" => SandboxBackend::None,
                _ => detect_backend(),
            };
        }
        detect_backend()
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
        candidates.push(PathBuf::from(&manifest_dir).join("../../packages/security/policy/default.toml"));
        candidates.push(PathBuf::from(&manifest_dir).join("../../../packages/security/policy/default.toml"));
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
    let target_canon = target_abs
        .canonicalize()
        .map_err(|e| format!("canonicalize target: {e}"))?;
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

pub fn build_bwrap_command(root: &Path, cmd: &[String], allow_network: bool) -> Option<Vec<String>> {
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
    pub allow_network: bool,
    pub policy_path: String,
    pub policy_loaded: bool,
}

pub fn collect_status() -> SandboxStatus {
    let backend = SandboxBackend::from_env();
    let path = policy_path();
    let (allow_network, loaded) = match std::fs::read_to_string(&path) {
        Ok(raw) => {
            let lower = raw.to_ascii_lowercase();
            let allow = lower.contains("allownetwork = true") || lower.contains("allow_network = true");
            (allow, true)
        }
        Err(_) => (false, false),
    };
    SandboxStatus {
        backend,
        allow_network: allow_network,
        policy_path: path.display().to_string(),
        policy_loaded: loaded,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let outside = std::env::temp_dir().join(format!("__escape_test_{}", std::process::id()));
        std::fs::write(&outside, "x").unwrap();
        let result = assert_within_root(&dir, &outside);
        let _ = std::fs::remove_file(&outside);
        assert!(result.is_err());
    }

    fn tempdir() -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!(
            "helion_sandbox_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }
}
