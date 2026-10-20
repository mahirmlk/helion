# Permissions

Every tool call goes through `PermissionEngine.check(action)`. The engine is composed in layers:

1. **Path jail** — a hard lower layer that rejects any file action outside the project root. Cannot be disabled.
2. **Static rules** — read from `permissions.json` and the other config sources (see [`configuration/permissions.md`](../configuration/permissions.md) for where the file comes from and how the sources combine). Three lists: `allow`, `deny`, `ask`. Patterns are `ToolName` or `ToolName(pattern)`, e.g. `Bash(npm test:*)`, `Write(/etc/*)`, `mcp_*`. The tool name may itself contain wildcards.
3. **Interactive prompts** — wraps the static engine; on `ask`, yields a `permission_required` event (with a `requestId`) and waits for the host to resolve the decision. Decisions at this level are recorded in `permissions.local.json` (gitignored) with their scope (`session` or `always`).

```ts
export interface PermissionEngine {
  check(action: PermissionAction): Promise<PermissionDecision>;
  remember?(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void;
}
```

The shell tool, file tool, and network calls all go through this engine, so a rule change applies everywhere at once.

## The decision vocabulary is closed

Only three answers grant execution: `allow`, `allow_session`, and
`allow_always`. Everything else — including a malformed value that arrived
over a trust boundary (an IPC frame, a JSON line on stdin, a keypress) —
**denies**. The check lives at the agent's execution boundary, not in the
prompt handler, so a handler that returns something unexpected cannot turn
into permission to run a tool.

The same applies to the engine's own decision: a decision outside
`allow` / `deny` / `ask` is treated as a denial.

## Tool identity

A rule may name a specific tool or the category it belongs to:

| Rule | `edit` action | `write` action | `bash` action |
|---|---|---|---|
| `Edit(src/*)` | matches | does not match | does not match |
| `Write(/etc/*)` | matches | matches | does not match |
| `Bash(git:*)` | does not match | does not match | matches |

The specific tool comes first, the category second. A category rule keeps
covering the whole category, so a `deny` for `Write(/etc/*)` cannot be dodged
by using the edit tool — while an `Edit(...)` rule can still single out the
edit tool.
