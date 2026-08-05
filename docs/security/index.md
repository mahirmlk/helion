# Security

Helion is built around a single rule: **the agent loop is sacred**. No provider SDK may be
imported in `agent-core`. The provider boundary is the only place where external types
enter the system; everything else is Helion's own types.

For a V1 release, the desktop ships a cross-platform sandbox:

- **macOS:** `sandbox-exec` with a generated Scheme profile.
- **Linux:** `bwrap` with `--bind` / `--ro-bind` / `--unshare-net`.
- **Windows:** AppContainer + Job Objects (planned).

The default policy lives in
[`packages/security/policy/default.toml`](https://github.com/helion-ai/helion/blob/main/packages/security/policy/default.toml):

- `allowNetwork = false`
- `allowProjectWrites = true`
- `allowOutsideReads = false`
- Allowlist of binaries (`node`, `python`, `git`, `cargo`, `npm`, `npx`, `bun`, `bash`, `sh`, `deno`).
- Denylist of binaries (`sudo`, `doas`, `su`, `mount`, `umount`, `fdisk`, `dd`, `mkfs`).
- Deny paths (`/etc`, `/var`, `/usr`, `/System`, `/Library`, `/private`, `/boot`).
- Default decision: `ask`.

Override with `HELION_POLICY_FILE=...` or `HELION_SANDBOX=macos-seatbelt|linux-bubblewrap|windows-appcontainer|none`.
