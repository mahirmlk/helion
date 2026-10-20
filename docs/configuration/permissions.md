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

## Where the file is read from

Helion reads permission rules from up to three places. From lowest to highest
precedence:

| Source | Path | Trusted? |
|---|---|---|
| built-in defaults | — | always |
| user config | `<config-dir>/permissions.json` | yes |
| project config | `<cwd>/permissions.json` | **only with an opt-in** |
| explicit file | `--permissions <path>` | yes, highest precedence |

`<config-dir>` is `~/.config/helion` on Linux/macOS and `%APPDATA%\helion` on
Windows (override with `HELION_CONFIG_DIR`).

### The project config is untrusted by default

A project `permissions.json` can arrive with a cloned repository, so it is
**ignored** unless you set:

```
HELION_ALLOW_PROJECT_PERMISSIONS=1
```

A repository must not be able to grant itself permission to run shell
commands. The project file is not even read when the opt-in is absent — an
untrusted file cannot influence the session, not even by failing to parse.

`helion doctor` reports which sources were applied and which were not.

### How the sources combine

- Rule **lists** are unioned across the applied sources. The engine resolves
  them as `deny` > `allow` > `ask`, so a rule from a lower-precedence source
  can never loosen a rule from a higher-precedence one, and a `deny` from any
  source always wins.
- The optional `"default"` decision (what happens when no rule matches) comes
  from the explicit file when it sets one. Otherwise the **most restrictive**
  default among the applied sources wins (`deny` > `ask` > `allow`), so a
  project config cannot loosen your default.
- A config file that cannot be parsed is a hard error — the session refuses to
  start rather than running with rules you did not intend. An unknown key, a
  non-array rule list, an empty rule, or an unknown `default` value is an
  error for the same reason.

## Rule grammar

- `ToolName` matches every call of that tool.
- `ToolName(pattern)` matches calls whose argument matches `pattern`. The
  pattern is anchored at both ends: `Bash(git push)` matches exactly
  `git push`, never `git push --force`.
- In an unquoted argument, `*` matches any run of characters and `?` matches
  exactly one. `Bash(git:*)` is the "prefix" idiom: it matches `git status`
  and `git push --force`, but not `npm test`.
- The tool name itself may contain `*` and `?`: `mcp_*` matches every MCP
  tool, `mcp_github_*` matches the GitHub server's tools.
- A rule naming a **specific** tool only matches that tool, but a rule naming
  the **category** still covers every tool in it. `Edit(src/*)` matches the
  `edit` tool only; `Write(/etc/*)` still covers edits as well as writes, so
  a deny rule for `/etc` cannot be dodged by using the edit tool.

## Autonomy and `--yolo`

The TUI's autonomy level (`/autonomy`) contributes *allow* rules on top of
the configured ones. `--yolo` (and the `high` level) auto-approve every
permission *prompt* — but an explicit `deny` rule still wins. `--yolo` means
"do not ask me", not "ignore the policy".
