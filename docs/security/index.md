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

A policy file that cannot be read or parsed is an **error**: the command is
refused rather than run under the built-in defaults. A policy that silently
degrades to "no restrictions" is worse than no policy at all.

## Secrets

Files that conventionally hold credentials — `.env`, private keys, `.npmrc`,
`credentials.json`, and similar — are treated specially:

- **They are never indexed for retrieval.** The retrieval index skips them, so
  a snippet can never hand the model a credential.
- **Reading one is never a default-allowed operation.** A blanket `Read` rule
  does not allow it: the permission engine asks (or denies, under the
  fail-closed default engine) unless a rule names the file itself — for
  example `Read(.env)`. The permission prompt says the file is sensitive.
- **Command output is redacted.** Well-known credential shapes (OpenAI-style
  API keys, GitHub tokens, AWS access key ids, Slack tokens, PEM private key
  blocks) are replaced with a placeholder in the shell tool's output, which
  is what reaches the model, the terminal, and the session transcript.

The redaction is a best-effort filter over a small set of unambiguous
credential formats. It cannot detect a secret in a format it does not know,
and it cannot detect one that has been encoded or split. It is not a
guarantee, and it is not the only control — the permission prompt and the
file exclusions are.
