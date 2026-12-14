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
