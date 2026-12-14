# Commands

| Command | Description |
|---|---|
| `helion` / `helion chat` | Start an interactive session (the default). Flags: `-m/--model <model>` `provider:model` syntax, `--cwd <path>`, `--resume <id>`, `--fork <id>`, `--system <prompt>`, `--yolo` (auto-approve prompts — dangerous), `--plan` (plan mode), `--no-git-branches`, `--mcp-config <path>`, `--permissions <path>`. |
| `helion run -p "..."` | One-shot, non-interactive. Actions requiring an `ask` approval are denied; use explicit permission rules for actions the run may perform. `--prompt` is required in every mode except `--headless`. Flags: `-m/--model`, `--cwd`, `--system`, `--session-id`, `--persist`, `--record`, `--plan`, `--mcp-config`, `--permissions`, `--headless`, `--ipc <path>`, `--stream` (direct terminal buffer at 60fps, bypasses Ink). |
| `helion run --headless` | Run as a sidecar: JSON-lines `AgentEvent` on stdout, JSON-lines user messages on stdin. The first prompt may also be supplied with `--prompt`. |
| `helion run --headless --ipc <path>` | Sidecar over IPC instead of stdio: bind a Unix domain socket / Named Pipe at `<path>` and speak MessagePack frames (`packages/daemon/src/ipc/`). This is how the Desktop app starts the sidecar. |
| `helion run --stream -p "..."` | Stream output directly to the terminal buffer (bypasses React/Ink) at up to 60fps. |
| `helion resume <id>` | Resume a previous session by id. Flags: `-m/--model`, `--cwd`, `--mcp-config`. |
| `helion replay <id>` | Replay a recorded session step-by-step without API calls. Flags: `--cwd`, `--data-dir`, `--speed <n>`, `--pause-on <types>`, `--json`. |
| `helion sessions {list,show,audit,delete,merge,diff,keep,branches}` | Manage sessions. `sessions audit <id> [--json] [--verify]` prints and verifies the security audit log. |
| `helion daemon {serve,start,stop,status}` | Manage the background daemon. |
| `helion bg {start,attach,list,abort}` | Run and monitor detached background agent tasks via the daemon. `bg start <task>`, `bg attach <id>`, `bg abort <id>` (graceful — cancels in-flight tools), `bg list`. |
| `helion doctor` | Provider connectivity, model probes, config sanity. Flags: `--cwd`, `--provider <id>` (repeatable). |
| `helion completion <shell>` | Print a shell completion script (bash, zsh, fish, powershell). |
| `helion providers {list,add,remove,test}` | Manage providers. `providers add <id> [--api-key --base-url --model --tool-calling --protocol]`. |
| `helion connect` | First-run wizard. Flag: `--yes` (accept defaults without prompting). |
