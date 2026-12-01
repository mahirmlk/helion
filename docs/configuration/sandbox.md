# Sandbox Policy

`@helion/security` ships a default TOML policy at
[`packages/security/policy/default.toml`](https://github.com/helion-ai/helion/blob/main/packages/security/policy/default.toml).

The policy decides two things: which binaries and paths a shell command may
touch, and which OS sandbox mechanism runs it. The desktop reads it on startup
and uses it to populate the `SandboxStatus` reported in the status bar.

Override with the `HELION_POLICY_FILE` env var, or pass `HELION_SANDBOX` to force a specific
backend:

| `HELION_SANDBOX` | Meaning |
|---|---|
| `auto` | Use the platform's mechanism (the default). |
| `macos-seatbelt` | Force `sandbox-exec`. |
| `linux-bubblewrap` | Force `bwrap`. |
| `windows-job-object` | Force the Windows Job Object helper. This limits the process tree but does not isolate filesystem access or networking. |
| `windows-appcontainer` | Deprecated alias for `windows-job-object`; accepted for existing configurations. |
| `none` | **Disable** OS-level containment. The command runs without it. |

On Windows, shell execution is disabled by default because the Job Object does
not isolate filesystem or network access. To opt in to that unisolated shell
path from a trusted operator environment, set
`HELION_UNSAFE_WINDOWS_SHELL=1`. This setting cannot be enabled from a project
policy file. The CLI reports the Job Object's process and memory limits, but
does not describe the shell as filesystem- or network-isolated. Managed file
tools remain available through the permission engine and path jail.

`none` is an explicit opt-out, not a fallback: when the platform's mechanism
is unavailable, the command is **refused** rather than run unrestricted. A
policy file that cannot be read or parsed is an error, and the command is
refused too.

**A policy file cannot set `backend = "none"`.** A policy file may live
inside the directory the agent can write to; if it could turn the sandbox
off, so could the agent. Disabling containment is an environment-level
decision, made by the operator through `HELION_SANDBOX`.

See [the security overview](../security/index.md) for what each mechanism
actually enforces, and [escape tests](../security/escape-tests.md) for how the
containment is verified.
