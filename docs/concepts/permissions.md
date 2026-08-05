# Permissions

Every tool call goes through `PermissionEngine.check(action)`. The engine is composed in layers:

1. **Path jail** — a hard lower layer that rejects any file action outside the project root. Cannot be disabled.
2. **Static rules** — read from `permissions.json`. Three lists: `allow`, `deny`, `ask`. Patterns are `ToolName` or `ToolName(pattern)`, e.g. `Bash(npm test:*)`, `Write(/etc/*)`, `mcp_*`.
3. **Interactive prompts** — wraps the static engine; on `ask`, yields a `permission_required` event (with a `requestId`) and waits for the host to resolve the decision. Decisions at this level are recorded in `permissions.local.json` (gitignored) with their scope (`session` or `always`).

```ts
export interface PermissionEngine {
  check(action: PermissionAction): PermissionDecision | Promise<PermissionDecision>;
  remember?(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void;
}
```

The shell tool, file tool, and network calls all go through this engine, so a rule change applies everywhere at once.
