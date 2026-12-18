# Permissions

Every tool call goes through `PermissionEngine.check(action)`. The engine is composed in layers:

1. **Path jail** — a hard lower layer that rejects any file action outside the project root. Cannot be disabled.
2. **Static rules** — read from `permissions.json` and the other config sources (see [`configuration/permissions.md`](../configuration/permissions.md) for where the file comes from and how the sources combine). Three lists: `allow`, `deny`, `ask`. Patterns are `ToolName` or `ToolName(pattern)`, e.g. `Bash(npm test:*)`, `Write(/etc/*)`, `mcp_*`. The tool name may itself contain wildcards.
3. **Interactive prompts** — when the engine returns `ask`, the agent emits a `permission_required` event (with a `requestId`) and waits for the host to resolve it. `Allow for session` remembers the exact action in the active chat session. The engine cache is reset when a new session starts.

The interactive CLI and Desktop sidecar support project-scoped `allow_always` for one exact action. The decision file lives under `<cwd>/.helion/permissions.local.json`; a per-user trust record outside the repository pins its exact digest to the canonical workspace. Only an explicit approval writes and trusts the resulting bytes, so cloned repo decisions do not grant authority.

Before approval, the CLI and Desktop show the project being authorized and the external tool's origin. For MCP and other extension tools, the CLI displays the complete argument object and Desktop provides an expandable view of the complete arguments. Review these details before choosing the persistent project approval; it grants only that exact action and argument set.

Desktop's `Allow this action for this chat` still remembers the canonical permission action in memory for the active chat. It does not persist across a new chat or a loaded chat.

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
