# Slash Commands

In-chat commands (49 total) grouped by category. Run `/help` inside `helion chat`
for the same list, or press `Ctrl+P` for the command palette.

## Sessions

| Command | Action |
|---|---|
| `/help` | Show keyboard shortcuts and command help. |
| `/compact` | Show context usage (compaction is automatic). |
| `/clear` | Clear the transcript and start a new session. |
| `/resume <id>` | Resume a different session. |
| `/sessions` | List past sessions. |
| `/new` (`/n`) | Start a new session. |
| `/rename <title>` | Rename the current session. |
| `/pin` | Pin the current session. |
| `/unpin` | Unpin the current session. |
| `/init` | Generate a project `.helion/AGENTS.md`. |
| `/share` | Export session as portable tar.gz. |
| `/export` | Write the transcript to a markdown file. |

## Models

| Command | Action |
|---|---|
| `/model <name>` (`/m`) | Switch model (e.g. `claude-3-5-sonnet`, `ollama:qwen2.5-coder:7b`). |
| `/models` | List available models. |

## Agents

| Command | Action |
|---|---|
| `/stop` | Stop the current agent run. |
| `/status` | Show current agent status. |
| `/bg <task>` | Start a detached background task. |
| `/attach <id>` (`/bg-attach`) | Attach to a background session. |
| `/bg-list` (`/bgl`) | List background daemon sessions. |
| `/send <id> <message>` | Send a follow-up to a background session. |

## Context

| Command | Action |
|---|---|
| `/context-add <path>` (`/ca`) | Add a file to context. |
| `/context-remove <path>` (`/cr`) | Remove file from context. |
| `/context-clear` (`/cc`) | Clear all context files. |
| `/context-inspect` (`/ci`) | Show current context size. |

## Editing

| Command | Action |
|---|---|
| `/undo` | Undo the last file edit. |
| `/redo` | Redo the last undone edit. |
| `/diff [path]` | Show the diff of the last edit. |

## Git

| Command | Action |
|---|---|
| `/git-status` | Show git status. |
| `/git-diff [path]` | Show git diff. |
| `/git-log` | Show recent git log. |
| `/git-commit <message>` | Stage all and commit. |

## MCP

| Command | Action |
|---|---|
| `/mcp` | List loaded MCP servers and their tools. |

## Info

| Command | Action |
|---|---|
| `/usage` | Show token usage for this session. |
| `/cost` | Show $ spent in this session. |
| `/copy [last\|tool\|user\|all]` | Copy the last response, tool output, prompt, or transcript. |

## Workspace

| Command | Action |
|---|---|
| `/workspace-save [name]` (`/ws-save`) | Save the current panel layout as a named workspace. |
| `/workspace-list` (`/ws-list`) | List saved workspaces. |
| `/workspace-load <name>` (`/ws-load`) | Load a saved workspace layout. |

## AI Workflow

| Command | Action |
|---|---|
| `/workflow <run\|list\|create>` | Run or manage workflows. |
| `/plan [target]` | Plan a task (plan mode). |
| `/review [target]` | Review code. |
| `/refactor [target]` | Refactor code. |
| `/test [target]` | Write tests. |
| `/fix [target]` | Fix a bug. |
| `/explain [target]` | Explain code. |

## Theme

| Command | Action |
|---|---|
| `/theme [name]` | Switch theme (helion-dark, blackbox-dark, dracula, nord, tokyo-night). |

## System

| Command | Action |
|---|---|
| `/doctor` | Run diagnostics. |
| `/perf` | Show render engine metrics (fps, frames, backend). |
| `/exit` (`/quit`, `/q`) | Quit (saves session). |

Custom commands from `.helion/commands/*.md` are resolved when a name is not
found. See [Custom Commands](custom-commands.md).
