# Sandbox Policy

`@helion/security` ships a default TOML policy at
[`packages/security/policy/default.toml`](https://github.com/helion-ai/helion/blob/main/packages/security/policy/default.toml).

The desktop reads it on startup and uses it to populate the `SandboxStatus` reported in the
status bar.

Override with the `HELION_POLICY_FILE` env var, or pass `HELION_SANDBOX` to force a specific
backend (`macos-seatbelt`, `linux-bubblewrap`, `windows-appcontainer`).
