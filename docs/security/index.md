# Security

Helion is built around a single rule: **the agent loop is sacred**. No provider SDK may be
imported in `agent-core`. The provider boundary is the only place where external types
enter the system; everything else is Helion's own types.

The CLI and Desktop shell paths use platform-specific OS containment:

- **macOS:** `sandbox-exec` with a generated Scheme profile.
- **Linux:** `bwrap` with `--bind` / `--ro-bind` / `--unshare-net`.
- **Windows:** an AppContainer (workspace filesystem and network boundaries)
  plus a Job Object (process-tree, process-count and memory limits), created by
  `packages/sandbox-helper`.

### What each platform actually enforces

The permission engine decides *whether* a command may run. The OS sandbox
decides *what the command can reach* once it does. They are separate
controls; neither replaces the other, and `--yolo` (or the `high` autonomy
level) only removes the prompt — the command still runs inside the sandbox.

| | macOS (seatbelt) | Linux (bubblewrap) | Windows (AppContainer + Job Object) |
|---|---|---|---|
| reads | workspace, approved toolchain and selected system configuration paths | workspace, approved toolchain and minimal system configuration paths; other top-level paths masked | workspace and Windows-default AppContainer resources remain accessible; sibling user files are denied when profile setup succeeds |
| writes outside workspace | denied except temporary storage | denied except temporary storage | sibling user files are denied; private AppContainer profile storage remains available |
| network when policy denies it | denied | denied | denied when profile setup succeeds |
| process tree containment | unverified | pid/ipc/uts namespaces and parent cleanup | job object, killed on exit |
| process / memory limits | unavailable | unavailable | process count and memory |

macOS and Linux build reduced filesystem views to support the dynamic loader,
system tools and configured project toolchains without exposing the host root.
Linux masks unrelated top-level paths and explicitly mounts runtime paths.
macOS uses a Seatbelt read allowlist. The sensitive-path deny list is
additional defense. Native macOS and Ubuntu sandbox probes passed in CI run
`eefa7c8`; rerun them for the release candidate. Windows AppContainer filesystem
and network isolation is wired and fails closed when profile setup is
unavailable. The independent boundary verifier and shared capability/escape
release gate passed locally at standard integrity on 2026-12-10 using a
byte-identical helper copy from a standard-integrity temporary directory.
Hosted current-source Windows CI must confirm the result before staging.

The desktop Content Security Policy blocks remote images by default. This
prevents repository or tool-provided Markdown from silently loading an image
URL and disclosing that the content was viewed. Images embedded as local data
or served by the application remain available.

The webview does not receive the Tauri filesystem plugin's default permissions.
Native file and session commands require the canonical workspace selected by
the active sidecar. Permission decisions and other session actions must match
the active random session ID. These checks constrain command arguments; they do
not replace OS-level isolation or protect against a compromised operating
system account.

On Windows the helper creates an AppContainer profile scoped to the canonical
workspace, adds network capability only when policy permits it, and starts the
command suspended inside a Job Object. The explicit workspace grant combines
with AppContainer ACL enforcement: sibling user files are denied, Windows'
default AppContainer-readable resources and private profile storage remain
available, and network access follows the selected capability. The Job Object
contains the process tree and applies process-count and memory limits. Helion
refuses shell commands if helper discovery,
profile creation, or capability setup fails. `bun run verify:sandbox` and the
Windows AppContainer boundary script are release gates; unverified probes do
not pass.

When the platform's mechanism is unavailable — no `sandbox-exec`, no `bwrap`,
or no sandbox helper on Windows — the command is **refused**. It is never
run unrestricted as a fallback. Source-based development supports an explicit
`HELION_SANDBOX=none` opt-out; compiled product binaries reject that setting.

Shell commands from the shell tool, project hooks, and slash-command snippets
share the same policy path. Each platform allows shell execution only when its
sandbox mechanism passes its runtime self-test. A snippet from project Markdown
is still project-controlled input and receives no additional authority.

The shell package's `getSandboxCapabilityReport()` API reports filesystem
reads/writes, network, process-tree containment, process-count, memory, CPU,
and disk limits individually as `enforced`, `not enforced`, `unavailable`, or
`unverified`.
`available` means the selected mechanism can be planned; it does not mean all
capabilities are enforced. For example, Windows reports filesystem and network
isolation as `enforced` only after the Windows helper's AppContainer profile
probe succeeds. `bun run verify:sandbox` and the platform escape tests provide
runtime boundary evidence, and any missing probe remains unverified.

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

Override with `HELION_POLICY_FILE=...` or `HELION_SANDBOX=auto|macos-seatbelt|linux-bubblewrap|windows-appcontainer|windows-job-object|none`. `windows-job-object` is a legacy alias for AppContainer plus Job Object containment.

A policy file that cannot be read or parsed is an **error**: the command is
refused rather than run under the built-in defaults. A policy that silently
degrades to "no restrictions" is worse than no policy at all.

The `allowNetwork` setting is also a hard ceiling for agent network actions:
when false, it denies them before permission rules or remembered grants. When
true, normal permission authorization is still required. The `web_read` tool
also uses pinned fetch and SSRF destination checks. Windows shell networking is
restricted by the AppContainer's selected network capability when profile
creation succeeds; if it fails, product shell execution is refused.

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
| Windows | AppContainer + Job Object | the Windows AppContainer verifier and `Verify (Windows)` CI job |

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

Spawned shell commands also have credential-shaped environment variables and
Helion's operator security overrides removed. This prevents a child command
from inheriting the host's unsafe Windows shell opt-in, sandbox selection, or
policy-file override. It does not restrict which ordinary host files a shell
can read on macOS or Linux.
