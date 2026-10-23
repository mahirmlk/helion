# Commands

| Command | Description |
|---|---|
| `helion chat` | Start an interactive session (the default: just run `helion`). |
| `helion run -p "..."` | One-shot, non-interactive. `--prompt` is required in every mode except `--headless`. |
| `helion run --headless` | Run as a sidecar: JSON-lines `AgentEvent` on stdout, JSON-lines user messages on stdin. The first prompt may also be supplied with `--prompt`. |
| `helion run --headless --ipc <path>` | Sidecar over IPC instead of stdio: bind a Unix domain socket / Named Pipe at `<path>` and speak MessagePack frames (`packages/daemon/src/ipc/`). This is how the Desktop app starts the sidecar. |
| `helion resume <id>` | Resume a previous session. |
| `helion replay <id>` | Replay a recorded session transcript. |
| `helion sessions {list,show,audit,delete,merge,diff,keep,branches}` | Manage sessions. `sessions audit <id> [--json] [--verify]` prints and verifies the security audit log. |
| `helion daemon {serve,start,stop,status}` | Manage the background daemon. |
| `helion bg {start,attach,list}` | Run and monitor detached background tasks. |
| `helion doctor` | Provider connectivity, model probes, config sanity. |
| `helion completion <shell>` | Print a shell completion script (bash, zsh, fish, powershell). |
| `helion providers {list,add,remove,test}` | Manage providers. |
| `helion connect` | First-run wizard. |
