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
| `windows-appcontainer` | Force the Windows Job Object helper. |
| `none` | **Disable** OS-level containment. The command runs without it. |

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
