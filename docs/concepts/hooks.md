# Hooks

Hooks are operator-configured shell commands that run at tool-execution
lifecycle points. They are wired into every product surface that builds
the shared tool list (interactive CLI, `helion run`, headless sidecar).

## Configuration

`hooks.json` in the Helion config directory (next to `models.yaml`):

```json
{
  "pre-tool-call": "my-lint --check $HELION_TOOL",
  "post-tool-call": "my-logger",
  "pre-edit": "",
  "post-edit": "my-formatter-check"
}
```

Plugins discovered from the user config directory contribute hooks that
merge over the user file. A project `.helion/hooks.json` is **ignored**
unless the operator sets `HELION_ALLOW_PROJECT_HOOKS=1` — repository
files must not be able to install code that runs at every tool call.
Malformed hook config (bad JSON, unknown lifecycle names, non-string
values) fails startup loudly rather than silently disabling hooks.

## Lifecycle

| Hook | When | Non-zero exit |
|---|---|---|
| `pre-tool-call` | Before every tool executes | **Veto**: the tool never runs; the model sees an `E_HOOK_VETOED` error |
| `pre-edit` | Before `edit`/`write`/`update_project_rules` | **Veto**, as above |
| `post-tool-call` | After every tool, with `$HELION_OUTPUT` | Nonfatal warning appended to text results |
| `post-edit` | After edit/write/rules tools | Nonfatal warning, as above |

Post-hook failures are warnings, not errors: the tool already executed
(an edit already committed), and reporting failure would mislead the
caller into retrying a completed mutation.

## Execution environment

Hook commands run inside the same OS sandbox as the `bash` tool
(Seatbelt/Bubblewrap/AppContainer per platform) and fail closed when
they cannot be sandboxed. Secret-shaped environment variables are
stripped (the same denylist as shell children). Tool data is passed as
environment variables — `$HELION_TOOL`, `$HELION_ARGS` (JSON), `$HELION_CWD`,
`$HELION_OUTPUT` (JSON string) — never interpolated into the command
string, so argument content cannot inject shell syntax. Hook output is
capped (100 KB per stream) and runs are time-bounded (30 s, abortable
with the run).

Hooks do not replace the permission engine: they run inside tool
executions that permissions have already authorized, and a hook can
only veto or observe — it cannot grant access.
