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
| Malicious or injected repository instructions | Project rules and retrieved content are handled as data; permissions remain a separate check. Sensitive paths are excluded from retrieval. | Trust/provenance is not yet uniform across every context source; prompt wording cannot enforce security. |
| Unauthorized tool or file action | Permission packages, tool schema checks, filesystem path jail, and managed `FileStore` writes. | Authorization is not yet a complete effect-bound, single-use action broker; external shell effects are harder to classify and reconcile. |
| Shell escape or destructive command | macOS/Linux shell uses a reduced filesystem profile/mount view when the sandbox self-test succeeds; Windows shell is refused by default and the Job Object provides process containment only when the operator explicitly opts in; missing mechanisms fail closed. | Native macOS and Ubuntu validation is pending and Linux resource ceilings are not enforced. Explicit Windows opt-in allows access to files and network resources available to the user account. |
| Symlink, reparse point, or concurrent file modification | Canonical path checks, grounding metadata, atomic managed writes, and undo conflict checks. | Handle-relative traversal and universal race-free commit guarantees are not established on every platform. |
| Malicious MCP response or server | Guarded HTTP requests, URL checks, tool schema validation, and output handling. | DNS rebinding/connection-target enforcement, per-server trust, subprocess isolation, credential brokerage, and uncertain mutation recovery require further validation. |
| Credential exposure through context or logs | Sensitive path detection, retrieval exclusions, child environment filtering, and common-format output redaction. | Detection is best-effort; unknown, encoded, split, or provider-transformed secrets may not be recognized. |
| Local IPC tampering or cross-session access | Authenticated daemon handshake, named pipe/UDS support, MessagePack size checks, and bounded TypeScript-side queues. | Full protocol versioning, runtime schemas, authorization scoping, bounded native queues, and native desktop command review remain under implementation. |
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
- Windows shell execution is disabled by default because filesystem and
  network isolation are unavailable. An explicit operator opt-in allows the
  process-only path and does not claim filesystem/network isolation.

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

