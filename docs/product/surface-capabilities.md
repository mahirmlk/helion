# Product surface capability matrix

This matrix describes behavior that has a runtime path today. A shared package or
UI control alone does not count as a shipped capability. `Partial` means the
surface has a working path with a documented limit; `Deferred` means there is no
supported product path yet.

For this release, CLI and Desktop must both meet the release acceptance bar. A
CLI-only release is not the target. Their terminal-event contract is shared;
other deliberate capability differences are listed in this matrix.

| Capability | CLI / TUI | Desktop | Current boundary |
|---|---|---|---|
| Provider runtime | Supported | Partial | Desktop sidecar uses the Helion runtime and selected model. Provider credential editing is disabled until credentials have a secure store and runtime consumer. |
| Agent turns and plan mode | Supported | Supported | Both use the shared agent builder and event stream. Desktop plan/build state is provided at session start. |
| File reading and agent edits | Supported | Supported | Agent mutations go through the shared permission and filesystem path. Desktop's direct editor save command is removed; its editor is read-only. |
| Shell | Partial | Partial | macOS/Linux use OS containment when available and fail closed if unavailable. Windows uses AppContainer filesystem/network isolation plus Job Object process limits and fails closed if helper setup is unavailable. |
| Session history | Supported | Partial | Desktop lists, opens, and deletes records through the CLI-owned session store and uses persistent sidecar session IDs. Full Desktop journal, replay, and recovery controls are not exposed. |
| Undo and redo | Supported | Deferred | Available in interactive CLI chat. Desktop has no user-facing undo/redo command. |
| Permission prompts | Supported | Partial | Desktop handles exact per-action prompts and decisions. Persistent policy editing and category overrides are not enabled in Desktop settings. |
| MCP | Partial | Deferred | CLI merges user + project `mcp.json` sources (project wins per server; project servers require the exact-config trust fingerprint, `allowLocalhost` is stripped from project servers) with guarded HTTP transport. Isolated stdio process management and Desktop lifecycle parity are unfinished. |
| Hooks | Supported | Supported | `hooks.json` lifecycle hooks (pre/post tool call, pre/post edit) run sandboxed with secret-stripped env via the shared tool assembly (CLI and sidecar). Project hooks require `HELION_ALLOW_PROJECT_HOOKS=1`. See [Hooks](../concepts/hooks.md). |
| Skills | Supported | Deferred | Built-in, user, project, and plugin skills register as slash commands in the CLI (`/<skill> [args]`). Desktop has no skills browser or invocation UI. |
| Subagent definitions | Supported | Supported | `.helion/agents/*.json` and plugin definitions enforce tool allow/deny lists, prompt additions, and model pins inside the subagent tool on both surfaces. `@name` autocomplete is CLI-only. |
| Retrieval and repository map | Supported | Partial | The CLI chat includes RAG snippets and a repository map. Headless/Desktop runs include the repository map but do not query the RAG index. Desktop does not expose a source manifest, pin/exclude controls, or stale-source inspector. |
| Context manifest and compaction inspection | Deferred | Deferred | Context budgeting and compaction exist internally; no supported Lens manifest inspection or pin/exclude workflow is exposed. |
| Project rules and trust review | Partial | Partial | CLI and Desktop sidecar load the first non-empty project rule source as untrusted input and attach its source digest for provenance. Neither surface has an operator flow that promotes rule files to trusted context; project permission-config fingerprint review is a separate control. |
| Record/replay and session export | Supported | Deferred | CLI has session JSON/share/replay paths with redaction. Desktop does not expose equivalent controls. |
| Evaluations and Lab | Partial | Deferred | CLI deterministic, security, and real-model runners exist. Desktop has no evaluation launch/results workflow. |
| Developer diagnostics and export | Deferred | Deferred | Developer mode and diagnostic export are disabled; there is no connected diagnostic-bundle path on either surface. |
| Managed task worktrees | Deferred | Deferred | No isolated task workspace, patch review, or apply/discard product flow is shipped. |
| Telemetry | Unavailable | Unavailable | Telemetry is not implemented; settings are disabled and no telemetry client is active. |
| HTTP/chat gateways | Deferred | Deferred | These integrations are not shipped product surfaces. |

The matrix is intentionally stricter than package presence: features remain
deferred until the end-to-end path and its safety behavior are implemented and
verified. Release acceptance still requires packaged Desktop end-to-end coverage
and the platform checks recorded in the [implementation matrix](../implementation-matrix.md).
