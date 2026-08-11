> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 4 was completed as planned. Ink-based TUI, slash commands (`/help`, `/model`, `/undo`, `/redo`, `/git-*`, `/bg`, etc.), streaming rendering, permission prompts, session resume, and custom commands are fully implemented. The native render engine (`@helion/native`) provides high-performance terminal rendering. See `packages/cli/` and `packages/native/` for the current implementations.

---

# Phase 4 — CLI Polish

**Goal:** Turn the headless agent into a pleasant CLI. Build the Ink-based TUI, slash commands, streaming rendering, and permission prompts. Make this the surface engineers want to use for 4+ hour sessions.

**Duration:** 2–3 weeks

**Exit criteria:** A user can `bun run helion` in any project, have a long conversation with the agent, see streaming markdown, get prompted for permissions, and switch models on the fly. They can `helion resume <id>` and pick up where they left off.

---

## Tasks

### 4.1 — CLI scaffolding (Week 1)

**`packages/cli/src/`:**

```
bin/helion.ts          # entry, shebang, package.json bin field
app.tsx                # root <App> component
commands/
  ├── chat.tsx         # default: start interactive session
  ├── resume.tsx
  ├── sessions.ts
  ├── doctor.ts
  └── run.ts           # non-interactive: --prompt "..." --exit
components/
  ├── MessageStream.tsx
  ├── ToolCall.tsx
  ├── PermissionPrompt.tsx
  ├── StatusBar.tsx
  └── Markdown.tsx     # renders assistant text
hooks/
  ├── useAgent.ts      # consumes AsyncIterable<AgentEvent>
  ├── useKeybindings.ts
  └── useStdout.ts     # frame-bounded rendering
state/
  └── store.ts         # Zustand store for session
```

- [ ] `bin/helion.ts`:
  ```ts
  #!/usr/bin/env bun
  import { render } from 'ink';
  import { App } from './app.js';
  import { program } from './program.js';  # commander

  const args = process.argv.slice(2);
  // dispatch to subcommands; default: chat
  render(<App command="chat" args={args} />);
  ```
- [ ] Use `commander` for argument parsing; `chalk` for colors (with `picocolors` for lighter weight — pick one and stick with it)
- [ ] Distribution: `bun build --compile packages/cli/src/bin/helion.ts --outfile dist/helion` produces a single binary

**Acceptance:** `bun run helion --help` lists all commands.

### 4.2 — Streaming renderer (Week 1)

The hardest UI problem: render streaming markdown without flicker or reflow thrash.

**`components/MessageStream.tsx`:**

```tsx
type Props = { stream: AsyncIterable<AgentEvent>; onComplete: (msg: Message) => void };

export function MessageStream({ stream, onComplete }: Props) {
  const [text, setText] = useState('');
  const [toolCalls, setToolCalls] = useState<ToolCall[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for await (const event of stream) {
        if (cancelled) return;
        switch (event.type) {
          case 'text_delta':
            setText(prev => prev + event.delta);
            break;
          case 'tool_call_start':
            setToolCalls(prev => [...prev, { id: event.id, name: event.name, args: '' }]);
            break;
          case 'tool_call_delta':
            setToolCalls(prev => prev.map(tc =>
              tc.id === event.id ? { ...tc, args: tc.args + event.arguments_delta } : tc
            ));
            break;
          case 'tool_call_end':
            setToolCalls(prev => prev.map(tc =>
              tc.id === event.id ? { ...tc, args: event.arguments, complete: true } : tc
            ));
            break;
          case 'message_end':
            setDone(true);
            onComplete({ role: 'assistant', content: text, tool_calls: toolCalls });
            break;
        }
      }
    })();
    return () => { cancelled = true; };
  }, [stream]);

  return (
    <Box flexDirection="column">
      {done ? <Markdown text={text} /> : <Text>{text}<Spinner type="dots" /></Text>}
      {toolCalls.map(tc => <ToolCallView key={tc.id} call={tc} />)}
    </Box>
  );
}
```

**Markdown rendering:**
- Use `marked` or `markdown-it` for parsing
- Syntax-highlight code blocks with `shiki` (or `starry-night` for speed)
- Render to Ink's `<Text>` components — convert each AST node to a `<Text color="...">`

**Frame-bounded rendering:**
- Wrap state updates in `requestAnimationFrame` (or Ink's internal scheduler)
- Batch rapid text deltas: collect for 16ms, then `setText` once
- Don't re-render completed code blocks — keep them in `useRef` and only `append` to a frozen list

**Acceptance:** Streaming markdown renders smoothly. No "jumpy" text. Long bash output truncates and shows "press to expand."

### 4.3 — Tool call display (Week 1)

**`components/ToolCall.tsx`:**

- [ ] Show tool name + status icon (⏳ running, ✓ done, ✗ error)
- [ ] Collapsible body: args (truncated to 3 lines) + result (truncated to 10 lines)
- [ ] Press `Enter` on a focused tool call to expand
- [ ] Color coding: read=blue, write=yellow, shell=magenta, error=red
- [ ] For `bash`: live stdout streaming (subscribe to a separate stream from the shell tool)

**Acceptance:** Tool calls are clearly visible and distinguishable in the scrollback.

### 4.4 — Permission prompt (Week 1–2)

**`components/PermissionPrompt.tsx`:**

```
┌─ Permission required ─────────────────────────────┐
│ Tool:   Bash                                       │
│ Action: npm test                                   │
│ Cwd:    /Users/me/project                          │
│                                                      │
│   [Y] Allow once   [S] Allow for session            │
│   [N] Deny         [A] Allow all Bash               │
└──────────────────────────────────────────────────────┘
```

- [ ] Modal overlay using Ink's `<Box>` with `borderStyle="double"`
- [ ] Keyboard: `y` / `n` / `s` / `a` (case-insensitive)
- [ ] After decision, emit an `AgentEvent` of type `permission_resolved`
- [ ] Persistence: `[A] Allow all Bash` writes to `permissions.local.json` so the rule is remembered for the project

**Acceptance:** Permission prompts work and are recorded in the session.

### 4.5 — Slash commands (Week 2)

**`hooks/useCommands.ts`:**

| Command | Action |
|---|---|
| `/help` | Show available commands |
| `/model <name>` | Switch the current model mid-session |
| `/compact` | Force context compaction |
| `/clear` | Start a new session in the same CWD |
| `/resume <id>` | Resume a different session |
| `/sessions` | List past sessions |
| `/usage` | Show token usage for this session |
| `/cost` | Show $ spent in this session (cloud models) |
| `/exit` | Quit (saves session) |
| `/mcp` | List loaded MCP servers and their tools |
| `/doctor` | Run diagnostics (provider connectivity, model probes) |
| `/undo` | Undo the last file edit |
| `/diff` | Show the diff of the last edit |

- [ ] `useInput` hook in Ink to capture keystrokes
- [ ] Commands are parsed at start-of-line: if `text.startsWith('/')` and `Enter` is pressed, dispatch command; else send as message
- [ ] Autocomplete: `Tab` completes slash commands

**Acceptance:** All commands work; `/model` actually switches the provider mid-session.

### 4.6 — Multi-session & resume (Week 2)

- [ ] `helion chat` creates a new session, prints its ID
- [ ] `helion resume <id>` loads the session, prints the transcript up to the resume point, then continues
- [ ] `helion sessions list` shows ID, title, last activity, message count
- [ ] `helion sessions show <id>` prints the full transcript (or opens in `$PAGER`)

**Acceptance:** Resume from a Phase 3 session works seamlessly.

### 4.7 — Doctor command (Week 2)

**`helion doctor`** — runs diagnostics:
- Check each configured provider's connectivity (`curl` the API base, check 200/401)
- For Ollama, list installed models (`ollama list`)
- For each configured model, send a tiny tool-call probe and report whether it supports native tool calling
- Report `models.yaml` issues (missing fields, unknown providers)
- Exit code 0 if all critical checks pass, 1 otherwise

**Acceptance:** Doctor catches common setup issues and prints actionable fixes.

### 4.8 — Distribution (Week 2–3)

- [ ] `bun build --compile` produces a single binary for macOS arm64, macOS x64, Linux x64, Linux arm64, Windows x64
- [ ] Release script: `bun run scripts/release.ts <version>` builds all 5 binaries, signs them (cosign or Apple notarization), uploads to GitHub Releases
- [ ] Homebrew tap: `brew install helion-ai/tap/helion`
- [ ] scoop manifest for Windows
- [ ] Shell completions: `helion completion bash|zsh|fish|powershell` prints a script

**Acceptance:** A user can install via Homebrew/scoop and run `helion` in any project.

---

## Files Created

```
packages/cli/
├── package.json
├── src/
│   ├── bin/helion.ts
│   ├── app.tsx
│   ├── program.ts
│   ├── commands/
│   ├── components/
│   ├── hooks/
│   ├── state/
│   └── theme.ts
├── scripts/
│   └── release.ts
└── test/
    ├── app.test.tsx
    ├── commands.test.ts
    └── stream.test.tsx
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Ink's React reconciler causes flicker on long output | Use `useMemo` and `React.memo` aggressively; virtualize the message list |
| Frame-bounded rendering limits throughput | Test with 1000-token/sec streams; if a bottleneck, drop to a more imperative Ink pattern |
| `bun build --compile` produces a large binary (~80MB) | Use `--minify` and consider UPX compression; document the trade-off |
| Permission prompts can be annoying for power users | `/allow <pattern>` and `--yolo` mode for trusted sessions |
| macOS Gatekeeper blocks unsigned binaries | Notarize via `xcrun notarytool`; document the steps in release script |

---

## Definition of Done (this phase)

- [ ] `helion` runs an interactive session with streaming markdown
- [ ] All 13 slash commands work
- [ ] Permission prompts are inline, modal, and key-driven
- [ ] Sessions persist, list, and resume
- [ ] Single-binary distribution works on macOS, Linux, Windows
- [ ] Homebrew and scoop taps live
- [ ] No regression in eval pass rates
- [ ] A recorded demo: 4-minute screen capture of a real Helion session
