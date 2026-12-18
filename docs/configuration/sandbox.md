# Sandbox Policy

`@helion/security` ships a default TOML policy at
[`packages/security/policy/default.toml`](https://github.com/helion-ai/helion/blob/main/packages/security/policy/default.toml).

The policy decides which binaries and paths a shell command may touch, which
OS sandbox mechanism runs it, and whether network-capable agent actions may be
authorized. The desktop reads it on startup and uses it to populate the
`SandboxStatus` reported in the status bar.

Override with the `HELION_POLICY_FILE` env var, or pass `HELION_SANDBOX` to force a specific
backend:

| `HELION_SANDBOX` | Meaning |
|---|---|
| `auto` | Use the platform's mechanism (the default). |
| `macos-seatbelt` | Force `sandbox-exec`. |
| `linux-bubblewrap` | Force `bwrap`. |
| `windows-appcontainer` | Force Windows AppContainer filesystem and network isolation with Job Object process limits. The helper must pass its profile capability probe or shell execution is refused. |
| `windows-job-object` | Legacy alias for `windows-appcontainer`; it no longer selects process-only containment. |
| `none` | **Disable** OS-level containment in source-based development. Compiled product binaries reject it. |

On Windows, shell commands run in a workspace-scoped AppContainer profile and
under a Job Object. The helper grants access to the workspace and requests the
`internetClient` capability only when policy allows network access. Profile
creation and required capability setup are probed before shell is enabled;
failure is closed. A project can write inside its workspace but cannot access
sibling files; network denial blocks loopback as well as external connections.

`allowNetwork = false` is a hard deny for `PermissionAction.network` actions,
including `web_read`; a user allow rule or remembered approval cannot override
it. Setting it to `true` only removes this policy ceiling. The permission engine
must still authorize the action, and `web_read` still applies pinned-fetch and
SSRF protections.

**Staging gate:** Q-001 requires real filesystem and network isolation before
staging. Windows release CI runs the AppContainer boundary verifier and the
shared filesystem/network escape probes; both must pass before packaging.

## Resource ceilings

Policy fields `maxCpuSeconds` (default 600), `maxProcesses` (64),
`maxProcessMemoryMb` (2048), `maxJobMemoryMb` (4096), and `maxFileSizeMb`
(1024) bound what a sandboxed command can consume; the matching
`HELION_MAX_*` environment variables override them. Out-of-range or
non-integer values are a policy-load error, never silently ignored.

- **Windows:** the Job Object enforces all of them — per-process and
  per-job CPU time (`PerProcessUserTimeLimit`/`PerJobUserTimeLimit`),
  active-process count, and per-process/whole-job memory. There is no
  Job Object disk quota, so total disk use is not enforced.
- **Linux/macOS:** the payload runs under `RLIMIT_CPU` (the configured
  `maxCpuSeconds`) and a per-file `RLIMIT_FSIZE` cap
  (`maxFileSizeMb`, in the shell's 512-byte block units — the effective
  cap is within 2× of the configured value on shells with larger block
  units). Memory and process-count ceilings are **not** enforced on
  POSIX: an `RLIMIT_AS` low enough to matter breaks mainstream
  runtimes, and `RLIMIT_NPROC` counts all host processes of the real
  uid. The capability report (`helion doctor` / Desktop status) states
  `cpu: enforced` and `memory`/`processCount`/`disk: not enforced` for
  these backends accordingly; a per-file cap is not a disk quota there
  either.

`none` is an explicit source-development opt-out, not a fallback: when the
platform's mechanism is unavailable, the command is **refused** rather than
run unrestricted. Compiled product binaries reject this setting. A
policy file that cannot be read or parsed is an error, and the command is
refused too.

**A policy file cannot set `backend = "none"`.** A policy file may live
inside the directory the agent can write to; if it could turn the sandbox
off, so could the agent. Disabling containment is an environment-level
decision, made by the operator through `HELION_SANDBOX`.

See [the security overview](../security/index.md) for what each mechanism
actually enforces, and [escape tests](../security/escape-tests.md) for how the
containment is verified.
