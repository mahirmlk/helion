# Plan: Helion Desktop UI Redesign

> **Source spec:** `C:\Users\DELL\Downloads\design-helion.md` (82 sections, "Proposed redesign")
> **Target:** `apps/desktop` (Tauri + React)
> **Status:** Approved plan for implementation

---

## Current implementation

The revised desktop opens on a project launcher with the official Helion mark. Graphite
is the default, with a light theme available in Appearance. Guided setup is optional
and takes two steps. The inspector starts collapsed and offers Outputs, Run, Sources,
Files and Diff once a project is open. Project and session actions use the existing
desktop commands. These choices supersede the corresponding defaults in the original
plan below.

The launcher accepts a draft and a Build or Plan choice before folder selection.
Opening a folder leaves the draft editable. Only prompts explicitly saved by the
user enter the local prompt library. Projects offers pinned folders, calendar groups,
sorting, and a remembered choice between grid and list views. The title bar follows
the existing navigation history for Back and Forward.

## 1. Summary

Replace the current dark-first three-pane IDE shell with a white-first, premium, keyboard-first
workspace: Global Header → Navigation Rail → Context Sidebar → Main Workspace → contextual
Utility Panel. Introduce a semantic design-token system (light default, dark optional), a
reusable `ui/` primitive library, a real Settings page, a Command Center, and agent-native
features (Agent Activity, Run Summary, Tasks, Artifacts).

## 2. Current State (verified)

- 7 components in `apps/desktop/src/components/`: `App`, `ChatPane`, `EditorPane`, `FileTree`,
  `MonacoEditor`, `PermissionModal`, `Sidebar`, `StatusBar`, `TitleBar`.
- Single dark-first `styles.css` with hardcoded dark surface colors.
- One Zustand store (`state/store.ts`, ~386 lines) holding session, chat, permission, usage,
  projects, openFile.
- Typed IPC in `state/ipc.ts`; types in `state/types.ts`.
- Deps already present: React 18, Zustand 5, `react-resizable-panels`, Monaco,
  Tauri plugins (dialog/fs/shell), Vitest + jsdom. **No router, no icon library** — we add
  neither; routing is a tiny internal Zustand slice (spec §67 is "route identities", not URLs).

## 3. Architecture Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Routing | Zustand `navigation` slice with `Route` union type | Spec §67 wants route identities for palette/deep-linking; no need for a URL router in a desktop shell |
| Styling | CSS custom properties (`--hl-*`) in `styles/` tokens files, class-based styles | Spec §73; no CSS-in-JS dep |
| Icons | Single hand-rolled `ui/icons.tsx` (16/18/20px, 1.6px stroke, rounded joins) | Spec §74; avoids new dep and mixed families |
| State | Split Zustand store into slices per spec §66 in `state/slices/`, re-exported from one `useAppStore` | Keeps existing `useAppStore` import sites working |
| New backend features (terminal, artifact persistence, etc.) | UI renders honest disabled/empty state | Spec §68 "never fake functionality" |
| Virtualization | Hand-rolled windowing only where measured needed (message list); no new dep in Phase 1 | Spec §77 targets, minimal deps |
| Persistence | Small `persist.ts` helper over Tauri localStorage for theme/panes/tabs/shortcuts | Spec §66/§76 |

## 4. Target Structure

```
apps/desktop/src/
├── styles/
│   ├── tokens.css theme-light.css theme-dark.css typography.css motion.css globals.css
├── ui/            ← primitives (§65): Button, IconButton, Input, Textarea, Select,
│                    SegmentedControl, Toggle, Slider, Badge, Tooltip, Popover, Dialog,
│                    Drawer, Toast, Tabs, Menu, ContextMenu, EmptyState, Spinner,
│                    Skeleton, StatusDot, Shortcut, Panel, icons
├── components/
│   ├── shell/     AppShell, GlobalHeader, NavigationRail, ContextSidebar, UtilityPanel
│   ├── chat/      ChatView, ChatHeader, MessageList, UserMessage, AssistantMessage,
│   │              AgentActivity, RunHeader, Composer, ComposerAttachments,
│   │              ComposerCommands, ChatSearch, ConversationTimeline
│   ├── files/     FilesView, EditorTabs, MonacoShell, DiffView
│   ├── terminal/  TerminalPanel (honest disabled state until sidecar support)
│   ├── artifacts/ ArtifactsView
│   ├── activity/  ActivityView
│   ├── tasks/     TasksView
│   ├── settings/  SettingsLayout + one page per §28–§41 section
│   └── overlays/  CommandCenter, GlobalSearch, PermissionDialog, NewSessionSheet,
│                  Onboarding, ToastHost, DialogHost
├── state/
│   ├── slices/    workspace, navigation, sessions, chat, composer, agent, files,
│   │              editor, terminal, artifacts, tasks, settings, overlays, notifications
│   ├── store.ts   (composes slices; keeps useAppStore export)
│   ├── ipc.ts     (existing + new typed commands)
│   └── types.ts
└── lib/           persist.ts, keyboard.ts, fuzzy.ts, history.ts
```

## 5. Phases

Each phase: implement → tests written alongside → `bun run typecheck` + `bun test` green →
review → commit. Commit style: conventional, one logical change per commit.

### Phase 1 — Foundation (spec §4–7, §65, §73, §74)
1. Create `styles/` token files: light theme default (§5 values verbatim), dark theme,
   typography scale (§6), geometry/radii (§7), motion tokens (§62), focus ring (§61).
2. Delete/replace hardcoded dark colors in `styles.css` and all components → semantic tokens.
3. Build `ui/` primitives listed in §65 with all 7 interaction states (§61) + a11y (§63):
   focus rings, ARIA, tooltips on icon-only controls, Escape-to-close, Enter-to-confirm.
4. Build `ui/icons.tsx` single icon family (§74).
5. Wire theme switching (`data-theme` attr on root), default light.
6. Existing components (ChatPane, Sidebar, EditorPane, StatusBar, PermissionModal, TitleBar)
   restyled onto tokens only — **behavior unchanged** in this phase.
- Gate: typecheck + tests green; grep finds no hex colors in components; visual smoke via `vite`.

### Phase 2 — Core workspace (spec §3, §8–14, §48–49, §60, §66–67)
1. `navigation` + `workspace` slices; `Route` union (§67).
2. `AppShell` composing GlobalHeader (52px) / NavigationRail (58–64px) / ContextSidebar
   (260px, 220–360) / Main Workspace / Utility Panel slot; responsive collapse (§60).
3. GlobalHeader: identity menu, project switcher, session selector (title not ID), agent
   status (● Ready / ◌ Working / ! Needs attention) + status popover, model picker, ⌘K
   placeholder, Settings → `/settings/general`. All menus via `ui/Menu`.
4. ContextSidebar: project block, pinned/today/yesterday sessions, hover actions, context menu.
5. Chat workspace: ChatView/ChatHeader/MessageList/UserMessage/AssistantMessage per §12;
   AgentActivity component per §13 (collapsed/expanded, clickable file rows wired to editor);
   RunHeader per §14; message actions per §56.
6. Composer rebuild per §15 (`+`/`@`/`/`/Send, disabled-when-empty, Esc stops, running = Stop).
7. Redesigned sidecar-failure banner (§72), permission dialog (§48), status bar (§49).
8. Navigation slice drives which workspace renders; unknown routes fall back to `/home`.
- Gate: typecheck + tests (store slices, composer, header menus) green; existing streaming
  IPC behavior unchanged.

### Phase 3 — Code workspace (spec §19–23, §69)
1. `files`/`editor` slices: open tabs, pin, order, diff mode.
2. FilesView (§19): toolbar (search/collapse/refresh/sort/filter), tree rows with status.
3. EditorTabs (§20): click, middle-click close, close others/all, pin, reorder, toolbar
   (Diff/Split/⋯).
4. DiffView (§21): CHANGES list (M/A/D), per-file real diff via existing diff-mode
   foundation, footer `+x −y`, Review/Revert actions (Revert only where IPC exists).
5. UtilityPanel (§22): tabs Files/Preview/Diff/Terminal/Inspector, Ctrl+J toggle,
   32% default (22–55%), persisted width.
6. TerminalPanel (§23): honest unavailable state until sidecar support.
- Gate: typecheck + tests green; Monaco behaviors preserved (open/close/diff).

### Phase 4 — Management (spec §24–26, §50–52, §70–71, §76)
1. ActivityView (§25): timeline of agent/file/terminal/permission events with filters,
   click-to-navigate.
2. ArtifactsView (§24): grid of artifacts collected from session file-writes; empty state
   per §45.
3. TasksView (§26): running/queued/blocked derived from agent state; open-session action.
4. Session management (§51): rename/pin/duplicate*/export*/archive/delete with confirm;
   * = disabled honestly if IPC missing. New Session sheet (§52). Project switching guard
   (§50) warns when agent running.
5. Loading skeletons (§70), actionable error states (§71), persistence of layout (§76).
- Gate: typecheck + tests green.

### Phase 5 — Settings (spec §27–41)
1. `settings` slice + persistence; SettingsLayout (220px left nav, 720–900px content).
2. Pages: General, Appearance (theme/accent/density/font/motion/layout-memory), Models,
   Providers (masked credentials), Agent, Tools, Permissions (levels + reset), Memory &
   Context, Workspace, Keyboard (searchable, rebinding, conflict detection), Notifications,
   Privacy, Advanced, About.
3. Settings that map to existing backend (theme, model, provider keys, permissions) are
   live; others render with clear "not yet available" where backend is missing.
- Gate: typecheck + tests green; every settings route reachable.

### Phase 6 — Power features (spec §16–18, §42–44, §46–47, §53–59)
1. Command Center (§42): Ctrl/Cmd+K, fuzzy search over commands/sessions/projects/files/
   settings/models, keyboard nav.
2. Global search (§43): Ctrl+Shift+F, grouped results, opens real context.
3. Chat search (§17) Ctrl+F; ConversationTimeline (§18).
4. Composer queue + prompt history (§16); toasts (§46); shared Dialog primitive (§47).
5. Context Stack inspector (§53) + composer context chips; Run Summary (§54); Message
   actions (§56); clipboard confirmations (§59); drag/drop (§58).
6. Onboarding (§44) 3-step with Skip; empty states (§45).
7. Work Graph (§55) — stretch, only if session data supports it honestly.
- Gate: typecheck + tests green.

### Phase 7 — Quality (spec §61–64, §77–78, §82)
1. Keyboard audit against §64 table; all shortcuts configurable.
2. A11y sweep: focus rings, ARIA, tooltips, contrast, no color-only status, reduced motion.
3. Performance: memoized message rows, debounced search, lazy settings/artifacts, streaming
  selective updates (only active message + counters rerender).
4. Full test pass over §78 matrix; `tsc --noEmit`; `tauri build` validation.
5. Check §82 Definition of Done item by item; update README/ARCHITECTURE.

## 6. Risks / Notes

- **Streaming perf:** current store rerenders broadly; slice split must isolate chat events.
- **No router dep:** nav is state-based; back/forward works via a small history stack in
  `navigation` slice.
- **Honest UI:** terminal/artifacts/duplicate/export features that need new sidecar IPC are
  built as visible-but-disabled until backend work lands (spec §68, §23).
- **Never break existing flows:** session start/stream/stop, permission grants, file loading
  keep their IPC contracts; every phase gate re-runs the test suite.

## 7. Verification Cadence

After every phase: `bun run typecheck` (desktop) → `bun test` (desktop) → code review
(Issues must be fixed before next phase) → commit. Phase 7 additionally runs the full §78
matrix and Tauri build validation.
