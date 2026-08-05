# Helion Pre-Ship Feature Specification

-------

## Performance & Differentiation Roadmap

-----------

## 1. Speculative Tool Execution (PASTE Pattern)

### Problem
Agents waste 30–50% of wall-clock time waiting between the LLM deciding to call a tool and receiving the result. The model streams `tool_call_start` → `tool_call_delta` → `tool_call_end`, then the tool executes. For read-heavy exploration turns, this serializes independent work.

### Solution
Mine historical session patterns from the SQLite store to predict which read-only tools the LLM will request next, and pre-execute them in the background while the LLM is still streaming its reasoning.

### How It Works
- A `SpeculativeExecutor` sits between the `Agent` loop and `ToolRegistry`
- It maintains a lightweight pattern index: "After `read src/auth.ts`, next call is `read src/auth.test.ts` 73% of the time"
- Classify every tool as `safe-to-speculate` (read, glob, grep) or `never-speculate` (write, edit, bash)
- When the LLM streams a `tool_call_start` for a read operation, the executor immediately fires predicted follow-up reads in parallel
- Results are cached in a `Map<toolCallId, Promise<ToolResult>>`
- When the actual `tool_call_end` arrives, if the result was pre-computed, yield it in <1ms instead of waiting for disk/IO

### Safety
- Speculative results are never written to the session history until the LLM explicitly requests them
- If the LLM changes its mind mid-stream, discard the speculative result — no side effects
- Write and shell tools are blacklisted from speculation entirely

### Performance Impact
- 40–50% reduction in exploration-heavy task completion time
- 1.5–2x improvement in perceived turn speed during codebase navigation

### User Value
The agent feels psychic. It has the answer before the user sees the question finish rendering.

---

## 2. Streaming Edit Application (Zero-Latency Writes)

### Problem
Current flow buffers the entire tool call JSON before executing. For a 500-line search/replace block, the user waits 2–3 seconds after the model finishes "thinking" before seeing any file change.

### Solution
Parse partial tool arguments as they stream, and apply edits to the Virtual File System (VFS) incrementally. Show ghost previews in the TUI immediately.

### How It Works
- The `ToolCallParser` already handles streaming JSON deltas. Extend it to detect complete `search`/`replace` pairs inside the delta stream
- As soon as a valid block is detected, apply it to `FileStore` in a speculative transaction
- The TUI renders the change as a ghost diff (dimmed, with a "applying..." indicator)
- If the LLM revises the block mid-stream, roll back the speculative transaction and re-apply the corrected version
- On `tool_call_end`, commit the transaction to the real filesystem via `applyEdit()` and journal it

### Edge Cases
- **Partial match**: If the `search` block arrives but `replace` is still streaming, hold in VFS but don't render yet
- **Revision**: If arguments_delta changes a previously-seen search block, diff the VFS state and re-apply
- **Cancellation**: If the user aborts mid-stream, discard all speculative VFS mutations — the real filesystem is untouched

### Performance Impact
- Perceived latency drops from 2–3 seconds to <100ms for file edits
- Users see files updating *as the agent types*, not after it finishes

### User Value
The agent feels like a pair programmer typing live, not a batch processor.

---

## 3. Parallel Safe Tool Execution

### Problem
The current agent loop executes tool calls sequentially. When the LLM requests `read src/auth.ts`, `read src/auth.test.ts`, and `grep verifyToken src/` in the same turn, each waits for the previous to finish.

### Solution
Build a dependency-aware scheduler that runs independent tools concurrently.

### How It Works
- After collecting all `pendingCalls` from a turn, build a dependency graph:
  - `read` → `read`: independent, parallelize
  - `read` → `write` to same path: dependent, sequential
  - `bash`: always sequential unless explicitly whitelisted (e.g., `bash(git status)`)
  - `write` → `write` to different paths: parallelize
- Group calls into `batches` where each batch contains only independent operations
- Execute batches with `Promise.all`, respecting `AbortSignal` for cancellation
- Yield `tool_result` events as each call completes (order doesn't matter for reads)

### Safety
- The `PermissionEngine` still gates every call individually before execution
- Shell commands never run in parallel unless explicitly marked as safe (e.g., `ls`, `git status`)
- File writes to the same path are automatically sequenced to prevent race conditions

### Performance Impact
- 2–4x faster turns during codebase exploration
- 50–70% reduction in wall-clock time for multi-read turns

### User Value
The agent explores codebases at the speed of thought, not the speed of sequential disk I/O.

---

## 4. Git-Native Session Branches

### Problem
Agent sessions are ephemeral. When the terminal closes, the work is lost or hidden inside an internal checkpoint system. Users can't review, diff, or merge agent work using standard git workflows.

### Solution
Every Helion session automatically creates a git branch. All agent edits happen on this branch. Sessions become first-class git citizens.

### How It Works
- On `session_start`: `git checkout -b helion/session-{ulid}`
- Before every destructive edit (`write`, `edit`, `bash` that modifies files): auto-commit with a generated message
  - Format: `helion checkpoint: before editing {filePath} ({turnNumber})`
- On `session_end`: offer the user three options:
  1. `git merge` — squash and merge into the original branch
  2. `git diff` — show summary and exit
  3. `keep branch` — leave `helion/session-{id}` for manual review
- On `helion --resume`: detect existing `helion/session-*` branches, let the user pick one or create new
- Session forking: `helion --fork session-{id}` creates `helion/session-{new-ulid}` from the existing branch

### Integration
- Store `originalBranch` and `currentBranch` in the `sessions` table
- The `FileStore` operates normally — git handles the branching
- Show branch name in the TUI status bar: `helion/session-ab12... on feature/auth`

### User Value
- **Auditability**: `git log` shows exactly what the agent did, when, and why
- **Safety**: `git reset --hard` to any checkpoint without learning Helion-specific commands
- **Collaboration**: A teammate can `git checkout helion/session-xyz` to review the agent's work
- **Resume**: Session resumption is just `git checkout`, not proprietary state recovery

### Why This Beats Competitors
- Some CLI agents have internal checkpoints (Esc×2 to rewind) but they are invisible to git
- Some CLI agents have no built-in git integration for sessions
- Some CLI agents use worktrees but have no per-session branching

---

## 6. Smart Context Inclusion (Auto-Related Files)

### Problem
The agent wastes 2–3 turns asking for related files that could have been inferred. When editing `src/auth.ts`, it should already know about `src/auth.test.ts` and `src/types/auth.d.ts`.

### Solution
Automatically inject related files into the context window before the agent asks for them.

### How It Works
- When the agent targets a file (via `read`, `edit`, or mentions it in reasoning), trigger `RelatedFileResolver`:
  - **Naming convention pairs**: `auth.ts` → `auth.test.ts`, `auth.d.ts`, `auth.spec.ts`
  - **Repo-map graph**: Files with high edge weight (imports, shared symbols, same directory)
  - **Recent session memory**: Files the user manually opened alongside this one in previous sessions
- Inject related files as a `<related_files>` block in the context window, below the repo map and above working files
- Tag each with its relationship: `<file path="src/auth.test.ts" relation="test-pair" />`
- Cap at 3 related files or 2000 tokens, whichever is smaller

### Token Efficiency
- Costs ~500–1000 tokens upfront
- Saves 2–3 tool calls (3000+ tokens) and 5–10 seconds of user wait time

### User Value
The agent feels like it knows the codebase. It doesn't ask "can you show me the test file?" because it already brought it.

---

## 8. Deterministic Replay & Session Sharing

### Problem
When an agent makes a bad edit, debugging why is impossible. You can't re-run the exact same session against a different model or inspect the LLM's reasoning without burning API tokens.

### Solution
Record every event, every LLM response chunk, and every random seed. Replay sessions step-by-step without API calls.

### How It Works
- During `Agent.run`, append every `AgentEvent` to `session-{id}.replay` as newline-delimited JSON
- Include raw LLM response chunks in the replay so the model doesn't need to be called again
- Store the provider, model, temperature, and any random seed in the replay header
- `helion replay sessions/{id}` — streams events at configurable speed (1x real-time, 10x, or step-by-step)
- `helion replay sessions/{id} --pause-on tool_call` — interactive debugging mode
- Export replay as a shareable `.helion/replay` file that teammates can replay

### Use Cases
- **Debugging**: "Why did the agent delete that function?" Replay and inspect the exact reasoning
- **Regression testing**: Re-run the same session against a new model version and diff the outputs
- **Sharing**: Send a 50KB replay file instead of a screen recording
- **Evals**: Re-run benchmark sessions deterministically to measure improvement between releases

### User Value
Sessions become reproducible, debuggable, and shareable artifacts. Not black boxes.

---

## 11. Background Agent Monitoring (`/bg` Command)

### Problem
Long-running tasks (writing tests, refactoring large modules) block the terminal for minutes. Users must babysit the agent or lose context.

### Solution
Run the agent in a background daemon process. The TUI attaches and detaches at will. Get notified on completion.

### How It Works
- `helion /bg "write tests for all utils"` or `helion --bg -p "refactor auth module"`
- The CLI spawns the task in the `heliond` persistent daemon with a detached session
- Prints immediately: `Background task started: helion/session-xyz. Use 'helion attach xyz' to monitor.`
- The daemon streams events to SQLite as normal, but no UI consumes them
- On completion, push a notification:
  - **Desktop**: Tauri native notification
  - **CLI**: Terminal bell + status message on next prompt
  - **Both**: Write completion summary to `~/.local/share/helion/notifications.log`
- `helion attach session-xyz` — rejoins the live stream or replays missed events from the session store
- `helion bg-list` — shows all running background tasks with progress (turn count, last tool, ETA)

### Integration
- Requires the persistent daemon architecture (heliond)
- Background tasks are just sessions with `detached: true` in the `sessions` table
- The TUI `StatusBar` shows a background indicator when detached tasks are running

### User Value
- Start a 10-minute refactoring task, close the laptop, come back to a completed branch
- Run multiple agents in parallel on different features
- CI-like automation from the interactive CLI

---
