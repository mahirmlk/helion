# permissions.json

```json
{
  "allow": ["Read", "Glob", "Grep", "Bash(git:*)", "Bash(npm test:*)"],
  "deny":  ["Bash(rm -rf:*)", "Bash(sudo:*)", "Write(/etc/*)"],
  "ask":   ["Bash", "Write", "Edit", "mcp_*"]
}
```

Pattern format: `ToolName` or `ToolName(pattern)`. Decisions cascade: `deny` > `allow` > `ask`.

In the interactive CLI, `Allow for session` remembers the exact approved
action for the current chat session. `Always for this exact action in this
project` persists the action in `<cwd>/.helion/permissions.local.json`. The
CLI records trust for the exact file contents outside the project, in the
user's Helion config directory, only after the user selects that option. A
decision file shipped by a repository is ignored until the user explicitly
approves an action; changing the file later invalidates its trust record.
Approvals are exact, including the complete action digest, arguments, origin,
and workspace. The Desktop prompt offers the same project-scoped option.

The Desktop prompt also offers `Allow this action for this chat`. It remembers
the complete canonical permission action for the active in-memory chat only.
Starting a new chat or loading a saved chat clears those approvals.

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
**ignored** until you review its exact contents. `helion doctor` reports the
workspace-bound digest to approve. Set the variable only in the environment of
Helion runs where you intend to trust this exact file:

```
HELION_TRUST_PROJECT_PERMISSIONS_SHA256=<fingerprint-from-doctor>
```

A repository must not be able to grant itself permission to run shell
commands. The file is only parsed after the configured digest matches both
the canonical workspace and exact file bytes. Any change requires a new
review and digest. The old broad `HELION_ALLOW_PROJECT_PERMISSIONS=1` switch
no longer authorizes project rules.

`helion doctor` reports which sources were applied and which were not.

### Persisted permission decisions

`PermissionLocalStore` supports project-scoped decision files. Project trust
metadata is stored outside the repository under the user's Helion config
directory and binds the canonical workspace path to the exact
`permissions.local.json` bytes. This is distinct from
`HELION_TRUST_PROJECT_PERMISSIONS_SHA256`, which trusts the project's
`permissions.json` policy. The older `HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256`
environment opt-in remains available for manually reviewed files; the CLI
updates the user-local trust record after an explicit exact-action approval.

To clear all persistent approvals for one workspace, run:

```sh
helion permissions revoke-project --cwd .
```

This replaces that project's decision list with an empty file and removes its
user-local trust record. Session approvals remain active until the current
chat ends. Other workspaces are unaffected.

### How the sources combine

- Rule **lists** are unioned across the applied sources. The engine resolves
  them as `deny` > `allow` > `ask`, so a rule from a lower-precedence source
  can never loosen a rule from a higher-precedence one, and a `deny` from any
  source always wins.
- The optional `"default"` decision (what happens when no rule matches) comes
  from the explicit file when it sets one. Otherwise the **most restrictive**
  default among the applied sources wins (`deny` > `ask` > `allow`), so a
  project config cannot loosen your default.
- When no applied config sets `"default"`, the engine keeps its built-in
  per-action defaults (reads are allowed; writes, shell, network, and other
  unmatched actions ask). A configured default applies to every unmatched
  action; matching rules and sensitive-file prompts still take precedence.
  Separately, operator sandbox policy `allowNetwork = false` hard-denies every
  `PermissionAction.network` even when a permission rule or remembered grant
  would allow it. Set `allowNetwork = true` to permit normal permission checks.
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
