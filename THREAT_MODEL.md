# Helion threat model

## Scope

This model covers the current local CLI, Tauri desktop, daemon, tool, provider,
session, and sandbox paths. It describes present controls and their limits; a
planned feature or a passing unit test is not evidence that a platform
boundary is enforced. The requirement inventory is tracked in
[`docs/implementation-matrix.md`](docs/implementation-matrix.md).

## Assets

- Provider credentials, MCP credentials, IPC authentication material, and
  environment variables.
- Host files and directories, including SSH/GPG material, cloud credentials,
  browser data, shell history, sockets, and local application state.
- Workspace contents, user edits, Git metadata, managed file journals, and
  session databases.
- Permission policy, approvals, tool arguments/results, prompts, retrieved
  context, and generated summaries.
- Build, package, update, and release artifacts and any signing material used
  by a release process.

## Security principals and trust boundaries

| Principal or boundary | Trust treatment |
|---|---|
| Local operator and OS account | Owns policy, credentials, workspace, and approval decisions. A compromised account can access its ordinary files. |
| Helion core and trusted installed code | Validates tool inputs, applies permission policy, builds context, and records sessions. It must not treat model output as authorization. |
| Project files, dependencies, hooks, rules, skills, commands, and local MCP configuration | Untrusted until their specific execution or trust decision is reviewed. Opening a directory does not make its contents trusted. |
| Model/provider output | Untrusted input. Tool calls and instructions are validated and authorized before effects. |
| Remote provider or MCP server | Receives only data sent to its endpoint, but may be unavailable, compromised, malicious, or return hostile content. Provider credentials must not be passed to MCP tools. |
| OS sandbox/helper | A separate containment boundary. Its capability is platform-specific and must be measured; permission approval alone is not containment. |
| Session database, journals, and IPC | Local sensitive state. Access and replay must be scoped to the intended process, workspace, and session. |
| Build and release infrastructure | Trusted only when workflows, dependencies, signing, and artifact provenance are verified. |

## Data flow

The operator supplies a task and selects a provider. Helion combines the task
with repository, session, and tool context, then sends a request to the chosen
provider. The provider can return text or structured tool calls. Helion
validates and authorizes each tool call, executes it through managed file
operations or the configured shell/MCP path, and returns bounded results to the
provider and user interface. Session and audit data may persist locally.
Cloud providers receive the request content sent to them; local-only operation
must be configured and checked as such.

## Threats and current controls

| Threat | Current controls | Residual risk |
|---|---|---|
| Malicious or injected repository instructions | Project rules are untrusted input; selected project rules, permission files, and MCP configuration use exact-byte fingerprints tied to the canonical workspace. Sensitive paths are excluded from retrieval. | Trust/provenance is not yet uniform across every context source; prompt wording cannot enforce security, and project trust review is not surfaced consistently in every UI. |
| Unauthorized tool or file action | Permission packages, tool schema checks, a short-lived single-use grant bound to the normalized action and argument digest, filesystem path jail, and managed `FileStore` writes. Built-in file, shell, planned verification, and MCP effects consume grants at the effect boundary. | Extension/delegation paths and nested fault-revocation cases are not all brokered. A permission approval is not OS containment; external effects can remain uncertain after a crash. |
| Shell escape or destructive command | macOS/Linux shell uses a reduced filesystem profile/mount view when the sandbox self-test succeeds; Windows uses a workspace-scoped AppContainer, retains Windows-default readable resources and private profile storage, denies sibling user files, skips reparse points, rejects workspace hard links before granting access, applies the selected network capability, and uses Job Object process limits. The runtime probes profile setup and refuses shell execution if the helper or capability setup fails. | Windows' independent boundary verifier and shared capability/escape release gate passed locally at standard integrity on 2026-12-10 using a byte-identical helper copy from a standard-integrity temp directory. Hosted release-candidate CI and native macOS/Linux release-candidate checks must still pass; Linux resource ceilings are incomplete. |
| Symlink, reparse point, or concurrent file modification | Canonical path checks, grounding metadata, atomic managed writes, and undo conflict checks. | Handle-relative traversal and universal race-free commit guarantees are not established on every platform. |
| Malicious MCP response or server | Guarded HTTP requests, URL checks, tool schema validation, and output handling. | DNS rebinding/connection-target enforcement, per-server trust, subprocess isolation, credential brokerage, and uncertain mutation recovery require further validation. |
| Credential exposure through context or logs | Sensitive path detection, retrieval exclusions, child environment filtering, and common-format output redaction. | Detection is best-effort; unknown, encoded, split, or provider-transformed secrets may not be recognized. |
| Local IPC tampering or cross-session access | Protocol-v1 authenticated daemon and sidecar handshakes, MessagePack size checks, Windows pipe creation with cross-user read/write disabled, active-session binding for Desktop messages, exact sidecar command schemas with UTF-8 field limits, a 16-message / 1 MiB pending user-message cap, and validation of known Tauri event types and required fields before forwarding to the webview. Malformed permission decisions become denials. The Tauri frontend capability is limited to event listen/unlisten and folder picking. | Standard-user Windows pipe ACL behavior needs platform verification; native connection/request quotas, per-message authorization, and full command/origin review remain open. Native IPC inbound queue bounds are not established. |
| Crash during edits or external effects | SQLite/session journals, atomic writes, replay, and managed undo. | Recovery across every crash boundary and unknown shell/MCP/network side effects is not yet proven. Unknown external effects must not be blindly replayed. |
| Compromised dependency or release artifact | CI and package build workflows exist. | Immutable workflow pinning, complete supply-chain attestations, signed release verification, and clean-machine distribution gates remain incomplete. |

## Assumptions and out of scope

- The kernel, OS administrator, and installed Helion binaries are not already
  compromised.
- Malware running as the same user may be able to read that user's files and
  interact with same-user processes. Helion does not claim to defend against a
  hostile administrator or kernel.
- A Git worktree, permission prompt, project-local policy, prompt delimiter,
  or path-text scanner is not an OS sandbox.
- A cloud provider necessarily receives request data sent to its configured
  endpoint. Endpoint and provider behavior are outside Helion's control.
- Windows uses an AppContainer for workspace-scoped filesystem and network
  isolation and a Job Object for process-tree cleanup and resource limits. If
  profile creation or capability setup fails, the helper refuses the command.

## Fail-closed behavior and validation

Malformed or unreadable policy files must not fall back to a permissive policy.
An unavailable required sandbox must refuse the shell action. Explicitly
disabling containment is reported as such. Capability probes must inspect real
canary state and distinguish `passed`, `failed`, and `unverified`; skipped or
unsupported probes are never counted as passes. Cross-platform release claims
remain restricted until the relevant filesystem, network, process, and resource
probes run on the advertised platform.

The baseline and phase evidence are recorded in
[`docs/implementation-matrix.md`](docs/implementation-matrix.md). The current
workspace's Windows baseline exposed one failed permitted project-write probe;
that result remains a failure to investigate, not evidence of a pass.

