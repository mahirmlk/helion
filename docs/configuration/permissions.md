# permissions.json

```json
{
  "allow": ["Read", "Glob", "Grep", "Bash(git:*)", "Bash(npm test:*)"],
  "deny":  ["Bash(rm -rf:*)", "Bash(sudo:*)", "Write(/etc/*)"],
  "ask":   ["Bash", "Write", "Edit", "mcp_*"]
}
```

Pattern format: `ToolName` or `ToolName(pattern)`. Decisions cascade: `deny` > `allow` > `ask`.

Decisions made at the interactive prompt are recorded in `permissions.local.json` with
their scope (`session` or `always`).
