# TUI

The TUI is the Ink-based interactive surface (`packages/cli/src/commands/chat.tsx`, `packages/ui`). Run `helion chat` (or just `helion`) to start it.

## Layout

Three-panel layout with a persistent footer:

```
┌──────────────┬────────────────────────┬──────────────┐
│ Sessions     │  Chat                  │  Context     │
│ (left)       │  (center, flex-grow)   │  (right)     │
│ Ctrl+B       │  message stream, input │  Ctrl+T      │
│              │  permission prompts    │              │
├──────────────┴────────────────────────┴──────────────┤
│ Footer: model | tokens | status | shortcuts          │
└──────────────────────────────────────────────────────┘
```

- Sessions panel (left, collapsed by default in narrow terminals; `Ctrl+B` toggles). The list refreshes live when opened. While the composer is empty, `↑`/`↓` (or `j`/`k`) move, `Enter` resumes, `p` pins/unpins, and `d` deletes after an inline `y`/`n` confirmation. Search sessions with `Ctrl+K`.
- Chat pane (center): header, message stream (markdown renders inline, tool calls collapse to `⚙ name …` / `✓ name · 120ms` / `✗ name · error`), input box with history and autocomplete, permission prompts, help/doctor overlays.
- Context panel (right, collapsed by default; `Ctrl+T` toggles): model, tokens/cost, pending tools, attached files.
- Explorer panel (`Ctrl+E`): file tree.
- Footer: `model │ tokens │ status (⚡ running / 📋 planner / ✓ idle) │ Ctrl+P commands │ Ctrl+K search`. `/perf` shows render-engine metrics (fps, frame latency, dirty rows, cache hit rate).

Panel widths resize with `Ctrl+Shift+←/→` (sessions) and `Alt+Shift+←/→` (context), persisted to `~/.config/helion/layout.json`.

The empty-session welcome adapts to the terminal: at 100+ columns and 26+ rows it shows the Helion lion mark beside the workspace and recent sessions; smaller sizes step down to a compact header, then a plain brand line, then a bare prompt. The app never changes your terminal background or font — it only draws glyphs in the colors of the active theme.

## Keybindings

30 bindings in `packages/cli/src/lib/keybinding-registry.ts`. Overrides via `~/.config/helion/keybindings.json`.

| Key | Action |
|---|---|
| `Ctrl+P` | Command palette |
| `Ctrl+K` | Global search |
| `Ctrl+F` | Search conversation |
| `Ctrl+G` | Show diff |
| `Ctrl+W` | Layouts (saved panel widths) |
| `Ctrl+N` | Cycle model |
| `Ctrl+O` | Switch model |
| `Ctrl+B` | Toggle sessions panel |
| `Ctrl+E` | Toggle explorer panel |
| `Ctrl+T` | Toggle context panel |
| `Alt+T` | Toggle thinking blocks |
| `Ctrl+L` | Cycle autonomy level |
| `Ctrl+U` | Clear screen |
| `Ctrl+Z` | Undo last file change |
| `Ctrl+C` | Interrupt run / exit |
| `Ctrl+D` | Exit |
| `Ctrl+Shift+N` | New session |
| `Shift+Tab` | Cycle auto/spec mode |
| `Ctrl+Shift+←/→` | Resize sessions panel |
| `Alt+Shift+←/→` | Resize context panel |
| `Alt+←/→` | Previous / next session |
| `PgUp` / `PgDn` | Scroll messages |
| `Home` / `End` | Jump to first / latest message |
| `Alt+↑/↓` | Scroll one message |

Text editing: `Ctrl+A` home, `Alt+B` / `Alt+F` word back/forward, `Alt+Backspace` delete word before, `Alt+D` delete word after, bracketed paste supported (ANSI stripped, newlines → space).

Input behaviors: `Enter` sends (queued while running; `Esc` peels the newest queued prompt back into the input), `Tab` completes slash commands or `@`-mentions (subagents, file paths), `?` on an empty line opens help, `Ctrl+C` aborts the current turn, `/exit` (or `Ctrl+D`) quits and saves. Slash dispatch is identity-first: an exact name or alias in any case runs on the first `Enter` (partial input fills the highlighted row instead), `Tab` only completes, unknown commands keep the draft with a suggestion, and `/clear`, `/init`, and `/git-commit` always confirm with a preview before acting — including from the palette, search, and workflows.

Autocomplete menus: `/` filters the 49 slash commands, `@` offers subagent names then file paths (top-level directory walk per path segment, hidden files skipped, capped at 10).

## Overlays

- Command palette (`Ctrl+P`): all slash commands plus panel/model/workspace actions, fuzzy filtered by label + description, category headers, arrows + `Enter` / `Esc`.
- Global search (`Ctrl+K`): sessions, files, commands, history, prompt library; 150ms debounce. `Enter` on a session resumes it, on a file inserts its path. Activating a command goes through the same argument/confirmation policy as typed input.
- Transcript search (`Ctrl+F`): searches this conversation's messages and tool output; `↑`/`↓` move between matches, `Enter` shows the selected match, `Esc` closes.
- Model picker (`Ctrl+O`): configured `(provider, model)` slots with the live entry marked; `Enter` switches (rolling back if the provider is unavailable).
- Permission prompt: modal — every tool call goes through the permission engine before execution. Decisions: allow / deny / allow session / allow always / deny always. Deny is pre-selected and `Esc` denies; a prompt never auto-resolves, and closing the TUI denies pending requests.
- Plan prompt (`--plan` or `/plan`): proposals render as an inline checklist the user approves before `PlanExecutor` runs the steps.
- Help overlay (`/help` or `?`): effective shortcuts plus a command list filterable by typing.
- Paged results: `/doctor` and `/mcp` output pages in place (`PgUp`/`PgDn`/arrows scroll, `Esc` closes) instead of pushing the prompt off-screen.
- Diff overlay: unified diff of the last edit or git diff.

## Features

- **Themes**: `/theme [name]` — `helion-dark` (default), `blackbox-dark`, `dracula`, `nord`, `tokyo-night`. Persisted to `~/.config/helion/theme.json`. Registry in `packages/ui/src/theme/`, values from `themeRegistry`.
- **File mentions**: `@path` injects file contents; `@agent` delegates to a subagent (built-in: augur, critic, aegis, scout, artisan, adversary, scribe, cartographer, herald; project agents from `.helion/agents/*.json` merge in).
- **Workspaces**: `/workspace-save/list/load` persist layout, model, theme, and context files to `~/.config/helion/workspaces/<name>.json`.
- **Context files**: `/context-add/remove/clear/inspect` manage the attached-file list; contents are inlined into each turn.
- **Workflows**: `/workflow run/list/create` — built-ins `review-pr`, `ship-feature`, `bugfix`; custom workflows from `~/.config/helion/workflows/*.json`. Steps support `{{target}}` substitution.
- **Undo/redo**: `Ctrl+Z` / `/undo` / `/redo` walk the edit history; `/diff` shows the last edit.
- **Sessions**: `/resume` `/sessions` `/new` `/rename` `/pin` `/unpin` with pin/archive persisted in session metadata; `sessions audit --verify` checks the hash-chained audit log.
- **Background tasks**: `/bg` `/attach` `/bg-list` `/send` wrap the persistent daemon; the TUI shows live event streams for attached sessions.
- **Performance**: streaming bypasses React/Ink via `StreamPainter` (direct buffer, scheduled at up to 60fps); `/perf` reports the TypeScript render backend, fps, p95 frame time, dirty rows, and cache hit rate. Cold-start and repo-map benchmarks: see [Performance](../performance.md).

## Security in the TUI

The TUI routes tool calls through the permission engine and the configured shell containment path:

- Path jail rejects every file action outside the project root (including symlink/junction escapes).
- Static rules (`permissions.json`) + interactive prompts; unknown decisions deny. `--yolo` removes prompts but an explicit deny still wins. Windows shell uses AppContainer filesystem/network isolation plus Job Object process limits and fails closed if helper setup is unavailable.
- Secret redaction in tool output; sensitive files (`.env`, keys) are excluded from indexing and need a file-specific approval to read.
- Custom command shell snippets from project markdown refuse to run unless `HELION_ALLOW_PROJECT_SHELL=1`; user-scope snippets still pass through the sandbox (which refuses to run when its mechanism is unavailable).
- See [Security](../security/index.md), [Permissions](../concepts/permissions.md), [Sandbox config](../configuration/sandbox.md).

## State

Zustand stores in `packages/cli/src/state/` (`store.ts` for the CLI session, layout/workspaces for panels). Message windowing virtualizes long transcripts (render budget: 16ms p95 frame time at 100+ messages). Undo/redo stacks are module-level (one interactive session per process).
