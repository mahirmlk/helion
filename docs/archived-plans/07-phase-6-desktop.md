> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 6 was completed as planned. Tauri-based desktop application with Monaco editor, side-by-side chat + code + diff view, file tree, permission modal, session management, and sidecar process management are fully implemented. The Desktop is a strict superset of the CLI. See `apps/desktop/` and `packages/ui/` for the current implementations.

---

# Phase 6 — Desktop (Tauri)

**Goal:** Build the Tauri-based desktop application. Reuse the same `agent-core`, add Monaco for code editing, a side-by-side chat + code + diff view, and ensure the Desktop is a strict superset of the CLI.

**Duration:** 3–4 weeks

**Exit criteria:** A user can `helion` from the desktop app, watch the agent edit a file with a live diff, approve a permission, and see the result inline — all without leaving the app. Switching between CLI and Desktop preserves the session.

---

## Tasks

### 6.1 — Tauri scaffolding (Week 1)

**`apps/desktop/`:**

```
package.json
src/                        # React frontend
  main.tsx
  App.tsx
  components/
  state/
  styles/
src-tauri/                  # Rust backend
  src/
    main.rs
    lib.rs
    commands/               # Tauri commands (IPC)
    watcher.rs              # file watcher
    sandbox.rs              # shell execution in sandbox
  Cargo.toml
  tauri.conf.json
vite.config.ts
tsconfig.json
```

- [ ] `npm create tauri-app@latest` with React + TypeScript template as starting point
- [ ] Configure `tauri.conf.json`:
  - `productName: "Helion"`
  - `identifier: "ai.helion.app"`
  - `allowlist`: enable `shell`, `fs`, `dialog`, `notification`, `clipboard`
  - `bundle.targets`: `["dmg", "app", "deb", "appimage", "msi", "nsis"]`
- [ ] Set up cross-compilation: GitHub Actions builds for macOS, Linux, Windows

**Acceptance:** `cargo tauri dev` runs the app with a "Hello from Helion" screen.

### 6.2 — Frontend layout (Week 1)

**Three-pane layout:**

```
┌────────────────────────────────────────────────────────────┐
│  [≡] Helion — ~/projects/myapp                  [⚙] [─][□][×] │
├──────────────┬─────────────────────────────┬───────────────┤
│  Sessions    │  Chat                       │  Files        │
│              │                             │               │
│  • main      │  You: add auth middleware   │  src/         │
│    feat-x    │                             │   auth.ts ●   │
│    bug-42    │  Helion: I'll add the       │   middleware  │
│              │  middleware. Let me first   │   app.ts      │
│  + New       │  read the existing code.    │               │
│              │                             │  ── DIFF ──  │
│              │  [Read: src/app.ts]         │  @@ -10,3 +  │
│              │  [Read: src/middleware.ts]  │   - function  │
│              │                             │   + function  │
│              │  Helion: Here is the        │               │
│              │  implementation:            │               │
│              │  ```ts                      │               │
│              │  export const auth = ...    │               │
│              │  ```                        │               │
│              │                             │               │
│              │  [Permission: Write? Y/N]   │               │
│              │                             │               │
│  ──────────  │  ─────────────────────────  │  ──────────   │
│  [model: ▼]  │  [Type a message...    →]   │  [Open in IDE]│
└──────────────┴─────────────────────────────┴───────────────┘
```

- [ ] **Left pane**: session list (Zustand store from Phase 3)
- [ ] **Center pane**: chat stream (reuses CLI's `MessageStream` component where possible)
- [ ] **Right pane**: file tree + Monaco editor + diff viewer (tabs at top)
- [ ] Resizable splitters (use `react-resizable-panels`)
- [ ] Dark mode by default; light mode toggle

**Acceptance:** All three panes render with mock data.

### 6.3 — Monaco integration (Week 1–2)

**`components/Editor.tsx`:**

- [ ] Use `@monaco-editor/react` (the official wrapper)
- [ ] Lazy-load language workers (TypeScript, JSON, Markdown)
- [ ] On file open: read from `FileStore` (via Tauri command), display
- [ ] On external file change (Rust file watcher): prompt "File changed on disk. Reload?" or auto-reload
- [ ] On agent edit: animate the change (highlight the diff region for 1.5s)
- [ ] Read-only mode by default; "Edit" button to switch to writable (rare — most edits go through the agent)
- [ ] Save shortcut: `Cmd+S` to save current file (only if user has switched to writable mode)

**Acceptance:** Open any file, view syntax-highlighted, get notified of external changes.

### 6.4 — Diff viewer (Week 2)

**`components/DiffView.tsx`:**

- [ ] Use Monaco's built-in `DiffEditor` for side-by-side diffs
- [ ] Show the diff for the *last edit* the agent made, in a tab
- [ ] "Accept all" / "Reject all" buttons (sends a `confirm_edit` tool result to the agent)
- [ ] Live diff: while the agent is generating, show the proposed change in a third "preview" pane
- [ ] Color scheme: green for additions, red for deletions, yellow for changed regions (per Git conventions)

**Acceptance:** Open the file tree, click a file the agent just edited, see a clean side-by-side diff.

### 6.5 — IPC bridge (Week 2)

**Rust → TypeScript (Tauri commands):**

```rust
#[tauri::command]
async fn list_projects() -> Result<Vec<Project>, String>;

#[tauri::command]
async fn read_file(path: String) -> Result<String, String>;

#[tauri::command]
async fn watch_project(root: String) -> Result<(), String>;  // emits "file-changed" events

#[tauri::command]
async fn execute_shell(cmd: String, cwd: String) -> Result<ShellResult, String>;

#[tauri::command]
async fn start_agent_session(config: SessionConfig) -> Result<String, String>;  // session ID
```

**TypeScript → Rust (events):**
- `agent_event` — streamed `AgentEvent` from `agent-core` running in Rust
- `file_changed` — from file watcher
- `permission_request` — agent is waiting for user input

**Key design choice:** the agent loop itself runs in **Rust** (via `napi-rs` calling into `agent-core`'s compiled output, OR a separate Rust process spawned by Tauri). The frontend only sees `AgentEvent` streams.

**Acceptance:** Frontend receives `agent_event` and renders it identically to the CLI.

### 6.6 — Sandboxed shell (Week 2–3)

**`apps/desktop/src-tauri/src/sandbox.rs`:**

- [ ] macOS: use `sandbox-exec` (the same primitive other harnesses use)
- [ ] Linux: use bubblewrap (`bwrap`) or firejail
- [ ] Windows: use AppContainer / Job Objects
- [ ] Default policy: deny all network, allow reads in the project dir, allow writes only to the project dir, allow spawning a whitelist of binaries (node, python, git, npm, cargo, etc.)
- [ ] User can relax the policy per-project via `permissions.json` (from Phase 1)

**Acceptance:** Shell commands run inside the sandbox; an attempt to `curl evil.com` is blocked; an attempt to `rm -rf /` is blocked.

### 6.7 — Reuse CLI components (Week 3)

The whole point of the headless core is reuse. The Desktop should *import* CLI components where possible:

- [ ] Extract shared UI components from `packages/cli/src/components/` to `packages/ui/src/`
  - `MessageStream`
  - `ToolCallView`
  - `PermissionPrompt`
  - `Markdown`
  - `StatusBar`
- [ ] Wrap them for web: replace Ink `<Box>`/`<Text>` with HTML/CSS equivalents
- [ ] Storybook: `apps/desktop/.storybook/` with all components

**Acceptance:** A change to `MessageStream` in `packages/ui` propagates to both CLI and Desktop.

### 6.8 — Packaging & distribution (Week 3–4)

- [ ] `cargo tauri build` produces signed installers
- [ ] macOS: `.dmg` + notarization via `xcrun notarytool`
- [ ] Windows: `.msi` + Authenticode signing
- [ ] Linux: `.deb`, `.AppImage`
- [ ] Auto-update: Tauri updater plugin checks GitHub Releases on launch
- [ ] First-run experience: project picker, `helion doctor`, link to docs

**Acceptance:** A user can download `Helion_1.0.0_x64.dmg` from GitHub, install, and run.

---

## Files Created

```
apps/desktop/
├── package.json
├── vite.config.ts
├── index.html
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── components/
│   │   ├── Sidebar.tsx
│   │   ├── ChatPane.tsx
│   │   ├── FileTree.tsx
│   │   ├── Editor.tsx
│   │   ├── DiffView.tsx
│   │   └── PermissionModal.tsx
│   ├── state/
│   │   └── store.ts
│   ├── ipc/
│   │   └── bridge.ts
│   ├── styles/
│   └── .storybook/
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs
│       ├── commands/
│       │   ├── mod.rs
│       │   ├── files.rs
│       │   ├── agent.rs
│       │   └── shell.rs
│       ├── watcher.rs
│       └── sandbox.rs
└── test/
    ├── editor.test.ts
    └── diff.test.ts

packages/
└── ui/                            # shared components
    ├── package.json
    ├── src/
    │   ├── MessageStream.tsx      # web version
    │   ├── ToolCallView.tsx
    │   ├── PermissionPrompt.tsx
    │   └── Markdown.tsx
    └── test/
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Monaco bundle size is huge (~5MB) | Lazy-load; only load the language workers actually used |
| Tauri sandbox differences across OSes | Abstract behind a `Sandbox` trait; per-OS implementations; integration tests on all three platforms |
| Frontend state desync from agent state | Single source of truth: all `AgentEvent`s flow through the Zustand store; no parallel state |
| Webview security (XSS via rendered markdown) | Sanitize with `dompurify`; render code blocks in `<pre>` with `shiki`, not raw HTML |
| Auto-update breaks existing sessions | Auto-update runs only on explicit user action; sessions are stored in user data dir which is preserved |

---

## Definition of Done (this phase)

- [ ] Desktop app launches and shows the three-pane layout
- [ ] Agent runs from Desktop; chat streams identically to CLI
- [ ] Monaco opens files; diff viewer shows live edits
- [ ] Permission prompts appear in a modal
- [ ] Sandboxed shell works on macOS, Linux, Windows
- [ ] Signed installers produced for all three OSes
- [ ] Auto-update works
- [ ] Desktop is a strict superset: every CLI feature is also in the Desktop
