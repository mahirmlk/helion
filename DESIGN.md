# Helion Desktop — UI Feature Specification & Design System

---

## Part 1: UI Feature Manifest

How the seven pre-ship features translate into visible, interactive surface area across the Desktop app.

---

### 1. Speculative Tool Execution

**What the user sees:** Nothing explicit. The agent simply feels faster.

**Subtle indicators:**
- A faint pulsing dot in the status bar when speculative reads are warming in the background
- File names in the sidebar highlight with a 10% opacity tint *before* the agent formally requests them
- Tool results appear with a `✓` badge instead of a loading spinner when served from the speculative cache

**Design principle:** Invisible infrastructure. Speed without noise.

---

### 2. Streaming Edit Application

**What the user sees:** Files update live as the agent streams its reasoning.

**UI behaviors:**
- Monaco diff viewer renders changes in real-time with a ghost overlay (dimmed, 40% opacity) while the stream is active
- A thin amber progress bar tracks the edit application across the file
- On `tool_call_end`, the ghost overlay snaps to full opacity with a 150ms ease-out
- If a speculative edit is rolled back, the ghost fades out with a 100ms dissolve — no jarring flash
- A micro-toast appears: "3 files updated" with an undo button (valid for 5 seconds)

**Interaction:** Hovering a ghost diff shows the original line in a tooltip for comparison before commit.

---

### 3. Parallel Safe Tool Execution

**What the user sees:** The status bar becomes alive with concurrent activity.

**UI behaviors:**
- Status bar shifts from "Running grep..." to "3 operations in flight" with a stacked icon
- Each running tool gets a micro-card in a slide-out tray (bottom-right, 200px wide, auto-dismiss on completion)
- Tool results stream into the chat panel as they complete — order matches completion, not request
- A subtle progress ring around the session avatar shows parallel load intensity

**Interaction:** Clicking the tray expands a timeline view of the current turn's execution graph.

---

### 4. Git-Native Session Branches

**What the user sees:** Git becomes a first-class citizen of the workspace.

**UI behaviors:**
- Session list items show a branch pill: `helion/session-a7f3...` with a git branch icon
- Active session header displays the branch name with a color dot (green = clean, amber = uncommitted changes, red = merge conflicts)
- Monaco gutter shows git change indicators: green bars for new lines, amber for modified, red for deleted
- A "Checkpoint" timeline appears in the right panel — vertical line with dots, each dot is an auto-commit
- Hovering a checkpoint dot shows the commit message and diff stat

**Interactions:**
- Click any checkpoint dot → diff viewer loads that snapshot vs. previous
- "Merge into main" button in the session header → opens a merge preview modal with three panes: base, agent branch, merged result
- "Fork Session" in the overflow menu → creates a new branch from current state, opens in a new session tab

---

### 5. Smart Context Inclusion

**What the user sees:** The agent seems to already know the codebase.

**UI behaviors:**
- Related files appear in a collapsible "Context" strip above the chat input
- Each file chip shows: filename, relationship tag (`test-pair`, `type-def`, `import-graph`), and a remove button
- When the agent references a related file in its response, the chip pulses once to draw attention
- If the agent was wrong about a related file, the user clicks ✕ on the chip → feeds back to the cross-session memory system

**Design note:** This strip is collapsed by default and expands on hover. It should never push the chat content down — it overlays with a frosted glass background.

---

### 6. Deterministic Replay

**What the user sees:** A time machine for every session.

**UI behaviors:**
- Every session in the list has a "Replay" icon. Clicking it opens the replay player.
- Replay player is a minimal control bar: play/pause, speed (0.5x, 1x, 2x, 10x), step-forward, step-backward
- The chat panel becomes read-only during replay, replaying events exactly as they happened
- A scrubber bar at the bottom shows the session timeline — tool calls are marked as diamonds, text deltas as thin lines
- Dragging the scrubber jumps to any point in the session instantly

**Interactions:**
- Pause on any tool call → inspect the exact arguments and result
- "Export Replay" → downloads a `.helion` file that can be shared or re-imported
- "Diff Models" → load the same replay against a different model provider to compare outputs side-by-side

---

### 7. Background Agent Monitoring (`/bg`)

**What the user sees:** Agents that work while you work.

**UI behaviors:**
- A "Run in Background" toggle in the chat input toolbar (moon icon)
- When toggled, the send button shifts from primary blue to a muted indigo
- Active background tasks appear as compact cards in the left sidebar, below the session list
- Each card shows: task name, progress bar (turn count / estimated turns), last activity timestamp, and an "Attach" button
- Completed tasks show a green check with a summary: "14 tests written, 2 failures"
- Failed tasks show a red warning with a "Review" button that jumps to the error turn

**System integration:**
- Tauri native notification when a background task completes or fails
- System tray icon shows a badge count of active background agents
- Clicking the badge opens the app directly to the background tasks panel

---

## Part 2: Design System

### Philosophy

**"Invisible until needed. Beautiful when noticed."**

The UI should feel like a native extension of the terminal — precise, fast, and respectful of the developer's attention. No decorative noise. Every pixel earns its place.

---

### Color Palette

**Base**
| Token | Value | Usage |
|---|---|---|
| `bg-primary` | `#0d0d0f` | Main background — deep void, not pure black |
| `bg-secondary` | `#141417` | Sidebar, panels, elevated surfaces |
| `bg-tertiary` | `#1a1a1e` | Input areas, hover states, cards |
| `bg-glass` | `rgba(20, 20, 23, 0.72)` | Overlays, modals, context strips |
| `border-subtle` | `rgba(255, 255, 255, 0.06)` | Dividers, separators |
| `border-active` | `rgba(255, 255, 255, 0.12)` | Focused elements, selected states |

**Text**
| Token | Value | Usage |
|---|---|---|
| `text-primary` | `#e8e8ec` | Headings, primary content |
| `text-secondary` | `#8a8a93` | Labels, metadata, timestamps |
| `text-tertiary` | `#5a5a63` | Disabled, placeholder, ghost states |
| `text-accent` | `#7dd3fc` | Links, interactive hints |

**Semantic Accents** (used sparingly)
| Token | Value | Usage |
|---|---|---|
| `accent-blue` | `#60a5fa` | Primary actions, agent messages |
| `accent-amber` | `#fbbf24` | Warnings, speculative states, ghost edits |
| `accent-emerald` | `#34d399` | Success, completed operations, git clean |
| `accent-rose` | `#fb7185` | Errors, destructive actions, git conflict |

---

### Typography

| Role | Font | Size | Weight | Tracking |
|---|---|---|---|---|
| UI headings | Inter | 13px | 600 | +0.01em |
| Body text | Inter | 12px | 400 | 0 |
| Code / mono | JetBrains Mono | 13px | 400 | 0 |
| Status bar | JetBrains Mono | 11px | 500 | +0.02em |
| Micro labels | Inter | 10px | 500 | +0.03em |

**Line height:** 1.5 for prose, 1.4 for code blocks.

---

### Layout & Spacing

**Three-pane structure** (from ARCHITECTURE.md, refined):

```
┌─────────────────────────────────────────────────────────────────────┐
│  Title Bar (38px)                                                   │
│  Helion  ·  session-a7f3  ·  claude-sonnet  ·  $0.04              │
├──────────┬──────────────────────────────────────┬───────────────────┤
│          │                                      │                   │
│  Left    │           Center                     │    Right          │
│  (240px) │           (fluid)                      │    (320px)        │
│          │                                      │                   │
│  Sessions│  Chat Stream                        │  File Tree        │
│  list    │  ├── Message bubbles                │  ├── src/         │
│  + bg    │  ├── Tool call cards                │  ├── tests/       │
│  tasks   │  ├── Diff viewers                   │  ├── docs/        │
│          │  └── Input bar                      │                   │
│          │                                      │  Context strip    │
│          │                                      │  (collapsible)    │
│          │                                      │                   │
│          │                                      │  Git timeline     │
│          │                                      │  (checkpoint dots)│
│          │                                      │                   │
└──────────┴──────────────────────────────────────┴───────────────────┘
```

**Spacing scale:** 4px base unit. All padding, margins, and gaps are multiples of 4.

| Token | Value |
|---|---|
| `space-1` | 4px |
| `space-2` | 8px |
| `space-3` | 12px |
| `space-4` | 16px |
| `space-6` | 24px |
| `space-8` | 32px |

---

### Elevation & Depth

No heavy drop shadows. Use layered backgrounds and subtle borders to create depth.

| Layer | Background | Border | Effect |
|---|---|---|---|
| Base | `bg-primary` | none | — |
| Card | `bg-secondary` | `border-subtle` | 1px inset glow |
| Overlay | `bg-glass` | `border-subtle` | `backdrop-filter: blur(12px)` |
| Modal | `bg-secondary` | `border-active` | `box-shadow: 0 8px 32px rgba(0,0,0,0.4)` |

---

### Motion & Animation

**Timing:** All animations use `cubic-bezier(0.4, 0, 0.2, 1)` (ease-out).

| Interaction | Duration | Behavior |
|---|---|---|
| Panel slide-in | 200ms | Left/right panels slide from edge |
| Message appear | 150ms | Fade + 4px translateY up |
| Tool card expand | 100ms | Height expand with opacity |
| Ghost edit apply | 150ms | Opacity 0.4 → 1.0 |
| Status bar update | 0ms | Instant — never animate data |
| Hover feedback | 100ms | Background color shift |
| Toast enter/exit | 200ms / 150ms | Slide up + fade / fade out |

**Rule:** Never animate during heavy operations (streaming, tool execution). Animations resume only when the system is idle.

---

### Component Language

**Message Bubbles**
- User messages: right-aligned, `bg-tertiary` background, sharp bottom-right corner
- Agent messages: left-aligned, no background, full-width with left border accent (`accent-blue`, 2px)
- Tool call cards: nested inside agent messages, `bg-secondary` with `border-subtle`, monospace header

**Input Bar**
- Single line by default, auto-expands to 5 lines
- "Run in Background" toggle as a moon icon to the left of the send button
- Send button: circular, 32px, `accent-blue` background, paper plane icon
- Disabled state: `bg-tertiary`, no color

**Status Bar**
- Fixed at bottom, 28px height
- Left: git branch pill + session ID
- Center: model name + token count (e.g., `claude-sonnet · 12.4k / 200k`)
- Right: cost tracker (`$0.04`) + connection status dot

**Permission Modal**
- Centered overlay, `bg-glass`, max-width 480px
- Shows: tool name, arguments preview, risk level (low/medium/high via color)
- Buttons: "Allow Once" (secondary), "Allow Session" (primary), "Deny" (ghost)

---

### Iconography

- **Style:** Outline-only, 1.5px stroke, 16×16px default, 20×20px for toolbar
- **Set:** Lucide React (consistent, developer-focused)
- **Color:** `text-secondary` default, `text-primary` on hover, `accent-blue` for active states

**Key icons:**
| Feature | Icon |
|---|---|
| Background task | `Moon` |
| Git branch | `GitBranch` |
| Replay | `PlayCircle` |
| Speculative cache hit | `Zap` (faint, only in status bar) |
| Parallel tools | `Layers` |
| Smart context | `Sparkles` |
| Checkpoint | `GitCommit` |

---

### Responsive Behavior

The Desktop app is not responsive in the traditional sense — it has a fixed three-pane layout. But it adapts gracefully:

- **Below 1024px width:** Right panel collapses to a flyout tab (file tree, git timeline become toggles)
- **Below 768px width:** Left panel collapses to a hamburger menu. Not recommended for primary use, but functional.
- **Fullscreen:** Center chat expands, side panels maintain fixed width. Max line length in chat: 80ch for readability.

---

### Accessibility

- All interactive elements have visible focus rings (`accent-blue`, 2px offset)
- Color is never the sole indicator — icons and text labels accompany semantic colors
- Keyboard shortcuts for every action:
  - `Cmd/Ctrl + Enter` → Send
  - `Cmd/Ctrl + Shift + Enter` → Send in Background
  - `Cmd/Ctrl + B` → Toggle background tasks panel
  - `Cmd/Ctrl + G` → Focus git timeline
  - `Cmd/Ctrl + R` → Start replay (if session selected)
  - `Esc` → Cancel streaming / Close modal

---

## Summary Table: Feature → UI Element

| Feature | Primary UI Surface | Supporting UI |
|---|---|---|
| Speculative Execution | Status bar pulse dot | Sidebar file pre-highlight |
| Streaming Edits | Monaco ghost diff overlay | Micro-toast with undo |
| Parallel Tools | Status bar "N operations" | Slide-out execution tray |
| Git Branches | Branch pill in header | Checkpoint timeline, gutter markers |
| Smart Context | Collapsible context strip | Related file chips above input |
| Deterministic Replay | Replay player control bar | Scrubber, export button |
| Background `/bg` | Background task cards in sidebar | System tray badge, native notification |

---
