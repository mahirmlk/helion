# Commands

| Command | Description |
|---|---|
| `helion chat` | Start an interactive session (the default: just run `helion`). |
| `helion run -p "..."` | One-shot, non-interactive. |
| `helion run --headless` | Run as a sidecar: JSON-lines `AgentEvent` on stdout, JSON-lines user messages on stdin. |
| `helion run --headless --ipc <path>` | Sidecar over IPC instead of stdio: bind a Unix domain socket / Named Pipe at `<path>` and speak MessagePack frames (`packages/daemon/src/ipc/`). |
| `helion resume <id>` | Resume a previous session. |
| `helion sessions {list,show,delete}` | Manage sessions. |
| `helion doctor` | Provider connectivity, model probes, config sanity. |
| `helion completion <shell>` | Print a shell completion script (bash, zsh, fish, powershell). |
| `helion providers {list,add,remove,test}` | Manage providers. |
| `helion connect` | First-run wizard. |
| `helion kanban` | Show the per-session task board. |
| `helion task {add,move,close,list}` | Manage task board items. |
