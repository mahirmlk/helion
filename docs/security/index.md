# Security

Helion is built around a single rule: **the agent loop is sacred**. No provider SDK may be
imported in `agent-core`. The provider boundary is the only place where external types
enter the system; everything else is Helion's own types.

For a V1 release, the desktop ships a cross-platform sandbox:

- **macOS:** `sandbox-exec` with a generated Scheme profile.
- **Linux:** `bwrap` with `--bind` / `--ro-bind` / `--unshare-net`.
- **Windows:** a Job Object (process-tree containment), created by
  `packages/sandbox-helper`.

### What each platform actually enforces

The permission engine decides *whether* a command may run. The OS sandbox
decides *what the command can reach* once it does. They are separate
controls; neither replaces the other, and `--yolo` (or the `high` autonomy
level) only removes the prompt — the command still runs inside the sandbox.

| | macOS (seatbelt) | Linux (bubblewrap) | Windows (Job Object) |
|---|---|---|---|
| writes outside the project | denied | denied (read-only mount) | **not isolated** |
| reads outside the project | allowed | allowed | allowed |
| network when the policy denies it | denied | denied | **not isolated** |
| process tree containment | — | pid/ipc/uts namespaces | job object, killed on exit |
| process / memory limits | — | — | process count and memory |

Reads are **not** restricted by the OS sandbox on any platform: the
filesystem is mounted read-only rather than hidden, because a read allowlist
narrow enough to be meaningful does not let a shell start at all (the
dynamic loader, the dyld shared cache and the toolchain all live outside
any fixed set of directories). What the sandbox enforces is the part that
matters: **nothing outside the project can be changed, and the network is
denied unless the policy allows it.** Reads stay the business of the
permission engine and the path jail.

On Windows the Job Object contains the *process tree* — a backgrounded
grandchild cannot outlive the run, and a process bomb hits the job's limit.
Filesystem and network isolation on Windows need an AppContainer, which
needs a privilege a standard user does not have and would mean editing the
project's ACLs, so this build does not create one. The filesystem and
network escape probes are therefore reported as **unverified** on Windows,
never as passing. The process-tree probe is verified on Windows (2026-11-06:
`windows-process-tree` PASS); the permits-to-write-within-the-project probe
may report `Access is denied` there when the Job Object applies a read-only
ACL to the working directory — that errs on the deny side (fail-closed), not
an escape.

When the platform's mechanism is unavailable — no `sandbox-exec`, no `bwrap`,
or no sandbox helper on Windows — the command is **refused**. It is never
run unrestricted as a fallback. The one way to run without containment is an
explicit `backend = "none"` in the policy, and the status reports it.

Every shell command goes through the sandbox: the shell tool, the project
hooks, and the shell snippets in slash commands. A snippet that comes from a
project's markdown is still a command the project can influence, so it gets
the same boundary.

A policy file cannot set `backend = "none"` — a policy file may live inside
the directory the agent can write to, and disabling containment is an
operator's decision, made through `HELION_SANDBOX`.

The default policy lives in
[`packages/security/policy/default.toml`](https://github.com/helion-ai/helion/blob/main/packages/security/policy/default.toml):

- `allowNetwork = false`
- `allowProjectWrites = true`
- `allowOutsideReads = false`
- Allowlist of binaries (`node`, `python`, `git`, `cargo`, `npm`, `npx`, `bun`, `bash`, `sh`, `deno`).
- Denylist of binaries (`sudo`, `doas`, `su`, `mount`, `umount`, `fdisk`, `dd`, `mkfs`).
- Deny paths (`/etc`, `/var`, `/usr`, `/System`, `/Library`, `/private`, `/boot`).
- Default decision: `ask`.

Override with `HELION_POLICY_FILE=...` or `HELION_SANDBOX=auto|macos-seatbelt|linux-bubblewrap|windows-appcontainer|none`.

A policy file that cannot be read or parsed is an **error**: the command is
refused rather than run under the built-in defaults. A policy that silently
degrades to "no restrictions" is worse than no policy at all.

### Verifying the sandbox

`bun run verify:sandbox` runs the escape probes against the *real* sandbox
and reports each one as `PASS`, `FAIL`, or `SKIP` (unverified). A probe that
cannot be checked on this machine is reported as unverified — never as
passing. The script fails when nothing at all could be verified: a machine
with no working sandbox must not look verified.

The probes use canaries (a temporary file, a local HTTP server, a marker
path) rather than the literal destructive commands their names suggest: a
sandbox that is broken must not be able to damage the machine running the
test. The outcome is read from the canary's *state*, not from what the
command printed — `rm -rf` on a path that does not exist exits 0, so a
marker is not evidence.

Where each platform's sandbox is verified:

| | mechanism | verified by |
|---|---|---|
| macOS | `sandbox-exec` | the `Verify (macOS)` CI job |
| Linux | `bwrap` | the `Verify` CI job, inside a privileged container |
| Windows | Job Object | the `Verify (Windows)` CI job |

The Linux runner itself cannot run bubblewrap: its AppArmor profile blocks
the user-namespace uid map (`bwrap: setting up uid map: Permission
denied`), so the job runs the verification in a container where the
mechanism works. The runner prints what the mechanism said either way, so
the situation is diagnosable from the log.

`--allow-unavailable` makes the script exit 0 when nothing could be
verified, for machines that cannot run the mechanism at all. It still says
so.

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
