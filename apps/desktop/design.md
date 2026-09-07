# Helion Desktop UI — Product & Design Specification

> **Status:** implementation blueprint for `apps/desktop`  
> **Product:** Helion — AI agent harness for desktop development workflows  
> **Visual direction:** warm-white, editorial, precise, calm, premium, tool-first  
> **Primary reference:** the supplied Helion screenshot + third-party agent screenshots as inspiration only. Do **not** reproduce third-party layout, copy, branding, or visual identity.

---

## 1. Design North Star

Helion should feel like a **professional AI workbench**, not a generic chatbot and not a code editor clone.

The experience combines three ideas:

1. **Conversation** — the agent is the primary collaborator.
2. **Work context** — files, project state, tools, permissions and activity remain visible without taking over the conversation.
3. **Control** — every important agent action is inspectable, reversible, and clearly attributable.

The visual language should be noticeably different from the current dark developer-tool aesthetic. The default appearance becomes white/light, with restrained ink-gray typography and one recognizable Helion accent: **electric cobalt / indigo** used sparingly for active state, primary actions and agent intelligence cues.

Avoid excessive rounded cards, large gradients, glassmorphism, oversized hero copy, and dense dashboard chrome. The app should read as a high-end desktop productivity product.

---

## 2. Existing App Baseline

The current desktop app already uses a three-pane `react-resizable-panels` layout: Sidebar → ChatPane → EditorPane, with `TitleBar`, `StatusBar`, and `PermissionModal`. fileciteturn4file0L2-L2

The current chat is functional but visually primitive: a simple header, stacked message rows, plain textarea, Ctrl/Cmd+Enter send behavior, character counter, and Stop button while running. fileciteturn5file0L2-L2

The current sidebar already supports opening a project folder, recent projects, session listing, and error display, but is tightly tied to a dark, terminal-like visual system. fileciteturn6file0L2-L2

The editor already supports file browsing, file selection, a read-only Monaco view, diff mode, and close behavior. fileciteturn7file0L2-L2

The title bar currently exposes project/session/model information and a settings icon, but the settings control has no visible interaction in the component itself. fileciteturn8file0L2-L2

The current global stylesheet declares a dark color scheme and dark semantic variables. Replace this token layer with the new light system rather than scattering hard-coded colors across components. fileciteturn11file0L2-L2

The desktop package is React + Vite + Tauri, with Monaco, Zustand, `react-resizable-panels`, Tauri dialog/fs/shell plugins, and existing Helion UI/core packages. Prefer the existing stack before adding dependencies. fileciteturn10file0L2-L2

---

## 3. Brand Direction — Helion Only

### Brand personality

**Precise · luminous · technical · composed · capable · quiet confidence**

### Visual signature

Use a small **Helion Orbit** motif rather than a text-heavy logo:

- two thin intersecting arcs or a compact orbital mark;
- a single filled nucleus/dot;
- used in the title bar, empty-state illustration, agent activity, and favicon/app icon contexts;
- never animate continuously at idle; animate only during active agent work.

### Accent

Primary brand accent: a vivid cobalt/indigo in the approximate family of `#3D63FF` / `#4F46E5`. Keep it under ~10% of visible UI area.

Secondary semantic colors:

- success: muted emerald
- warning: warm amber
- danger: restrained coral/red
- info: cool blue

Do not use neon rainbow accents.

---

## 4. Color System

Replace the dark token system with semantic light tokens.

```css
:root {
  color-scheme: light;

  --bg-canvas: #f7f8fb;
  --bg-surface: #ffffff;
  --bg-surface-soft: #f3f5f9;
  --bg-surface-hover: #eef1f6;
  --bg-surface-active: #e9edff;
  --bg-overlay: rgba(255,255,255,.92);

  --border-subtle: #e6e9ef;
  --border-default: #d8dde7;
  --border-strong: #c4cad6;
  --border-focus: #6172ff;

  --text-primary: #11131a;
  --text-secondary: #5e6573;
  --text-tertiary: #8b93a1;
  --text-disabled: #b0b6c1;
  --text-on-accent: #ffffff;

  --accent-primary: #4f46e5;
  --accent-primary-hover: #4338ca;
  --accent-soft: #eef0ff;
  --accent-strong: #3341c9;

  --success: #198754;
  --success-soft: #eaf7f0;
  --warning: #b7791f;
  --warning-soft: #fff7df;
  --danger: #c2414f;
  --danger-soft: #fff0f2;
  --info: #2f67b1;
  --info-soft: #edf5ff;

  --shadow-xs: 0 1px 2px rgba(16,24,40,.04);
  --shadow-sm: 0 4px 14px rgba(16,24,40,.06);
  --shadow-md: 0 12px 28px rgba(16,24,40,.10);

  --radius-xs: 6px;
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;

  --font-sans: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
```

Use color tokens everywhere. Eliminate component-level hard-coded `#0b0d12`, `#374151`, etc.

---

## 5. Typography

Primary typeface: **Inter**.

Optional display treatment: slightly tighter, semibold Inter for major headings. Do not use decorative serif display typography; Helion is technical and product-oriented.

Scale:

| Role | Size | Weight | Notes |
|---|---:|---:|---|
| Window chrome | 12 | 500 | compact |
| Sidebar item | 13 | 500 | high readability |
| Body | 14 | 400 | chat reading size |
| Body strong | 14 | 600 | labels / emphasis |
| Section heading | 12 | 700 | uppercase with 0.08em spacing |
| Page title | 20–24 | 650 | settings / overview |
| Hero empty state | 28–34 | 650 | only on landing screen |
| Code | 12–13 | 400 | monospace |

Use generous line-height in assistant responses: 1.55–1.7.

---

## 6. Global Window Architecture

Maintain the desktop-first three-region model, but introduce a **navigation rail + contextual sidebar** hierarchy.

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ Helion mark  Project ▾   Session ▾             Model ▾   Activity   Settings │
├───────────┬────────────────────────────────────────────────┬───────────────────┤
│ rail      │ contextual left sidebar                       │ main work area    │
│ 56 px     │ 248–300 px                                   │ chat/editor/etc.  │
│           │                                                │                   │
│ Home      │ current project / sessions / tools             │                   │
│ Sessions  │                                                │                   │
│ Projects  │                                                │                   │
│ Activity  │                                                │                   │
│          │                                                │                   │
│ Settings  │                                                │                   │
├───────────┴────────────────────────────────────────────────┴───────────────────┤
│ connection · model · tokens · latency · cwd · version                         │
└───────────────────────────────────────────────────────────────────────────────┘
```

### Responsive behavior

- Wide desktop (>1300 px): rail + context sidebar + main + optional inspector.
- Mid desktop (1000–1300 px): rail + sidebar + main; inspector becomes overlay/drawer.
- Narrow (<1000 px): rail collapses; sidebar becomes drawer; editor becomes a tab within the main surface.

Persist pane widths with the existing resizable-panels setup.

---

## 7. Window Chrome / Top Bar

Replace the current plain title bar with a polished **command header**.

### Left

- Helion Orbit mark (click → Home / current session overview).
- Project breadcrumb: project icon + project name.
- Small status dot beside project name.
- Session selector button showing current session title.

### Center

Contextual title only. Do not make the center area noisy.

Examples:

- `Implement authentication`
- `Reviewing src/auth/session.ts`
- `New session`

### Right

- active model pill with dropdown;
- context/usage indicator;
- Activity button (opens activity drawer);
- command menu button;
- Settings button;
- window controls remain native on Windows.

### Interaction

Every item must have a visible hover target and accessible tooltip.

Session selector opens a searchable popover with recent sessions.

Model selector opens model + provider information, context limits, latency/cost metadata if available.

Usage indicator opens token/cost details.

Activity opens live event stream drawer.

Settings navigates to the full settings screen.

---

## 8. Navigation Rail

A permanent 56 px vertical rail provides product-level navigation without consuming a large sidebar.

Items:

- **Home** — project/session landing.
- **Sessions** — all sessions.
- **Projects** — recent and favorite projects.
- **Activity** — tool executions, permissions, errors, background jobs.
- **Settings** — application settings.

Bottom:

- connection status mini-dot;
- keyboard shortcuts/help;
- about/update item.

Rail item behavior:

- hover: surface tint + tooltip;
- selected: accent background + accent icon + left 2 px indicator;
- click: route change without destroying current workspace state;
- middle-click where appropriate: open session in new view/tab if architecture supports it.

---

## 9. Home / No-Project Experience

Do not use the current centered dark card.

Use a light canvas with a subtle orbital line illustration around the Helion mark.

Content:

**Build with Helion**

`Open a project, choose a model, and give the agent a task.`

Primary CTA: **Open project**

Secondary CTA: **Create session** (disabled until project is available, unless session creation can choose a path).

Below the hero, show three quiet capability cards:

- `Code` — inspect and modify a codebase.
- `Investigate` — trace errors, search and reason.
- `Automate` — run repeatable tasks and tools.

Do not make these fake interactive marketing cards. Each should either launch a real flow or be static explanatory UI.

Recent projects appear below as compact rows with:

- icon;
- project name;
- path;
- session count;
- last activity;
- overflow menu.

---

## 10. Project Sidebar

The current sidebar's project/session functionality should remain, but with stronger information hierarchy. fileciteturn6file0L2-L2

Top section:

```text
PROJECT
┌──────────────────────────────────┐
│ ◉ helion                         │
│   ~/dev/helion                  │
│   [Open] [•••]                  │
└──────────────────────────────────┘
```

Actions:

- Open project
- Switch project
- Reveal in Explorer
- Copy path
- Project settings

Sessions section:

Search field + filter button.

Each session row:

```text
○ Refactor provider routing
  today · 4m ago
```

Hover actions:

- rename
- pin
- duplicate/fork
- export
- archive
- delete

Right-click context menu should provide the same commands.

Pinned sessions stay above recent sessions.

---

## 11. Chat Workspace — Core Experience

The chat becomes the main visual focus.

### Chat header

```text
[session icon] Refactor provider routing           [Share] [Activity] [•••]
```

Secondary metadata line:

`helion · 12.4k context · 1.2k output · working tree clean`

Header actions must be interactive:

- rename session inline;
- share/export menu;
- activity drawer;
- more menu: clear conversation, duplicate, archive.

### Conversation area

Messages should not look like generic chat bubbles.

Use **document-style turns**:

```text
YOU                                                  14:32
Please inspect provider routing and fix the auth fallback.

HELION                                               14:32
I’ll trace the provider selection path first.

   ▸ inspected 7 files                         0.8s
   ▸ found 2 fallback paths
   ▸ preparing patch

Here’s what I found...
```

The key differentiation is the **agent activity timeline integrated into the assistant turn**.

### Assistant turn anatomy

- avatar/orbit marker;
- author + timestamp;
- optional state badge (`thinking`, `working`, `waiting`, `complete`, `error`);
- response body;
- collapsible tool activity;
- attachments/artifacts;
- feedback / copy / retry actions.

### User turn

Compact, aligned to the conversation reading column. Avoid large colored bubbles.

### Tool activity

Tool calls appear as compact expandable rows:

```text
⌁ Read  src/state/store.ts                         12ms
⌁ Search "provider" in apps/desktop/src           41ms
⌁ Edit  apps/desktop/src/...                       pending
```

Clicking a tool row opens an inspector with:

- tool name;
- input;
- output;
- elapsed time;
- status;
- affected files;
- retry/re-run when safe.

### Thinking state

Never expose raw hidden chain-of-thought. Show only concise status such as:

`Working · inspecting project`

with an animated orbit indicator.

---

## 12. Composer — High-Quality Interaction Model

The composer should feel like a professional command surface.

```text
┌───────────────────────────────────────────────────────────────┐
│ +   Ask Helion to build, inspect, debug, or explain…          │
│                                                               │
│ 📎  @context   /command                         model · High │
│                                      [Stop / Send]            │
└───────────────────────────────────────────────────────────────┘
```

### Composer controls

Left:

- attachment/add menu;
- context mention button;
- optional command palette trigger.

Center:

- multiline textarea;
- automatic height from 1–8 lines;
- Enter = newline;
- Ctrl/Cmd+Enter = send;
- Esc = clear focus / close popover.

Right:

- reasoning mode selector;
- send/stop action.

### Smart affordances

When typing `@`:

- show context picker for files, folders, symbols, sessions.

When typing `/`:

- show slash command menu.

Examples:

- `/clear`
- `/new`
- `/model`
- `/compact`
- `/inspect`
- `/export`

Suggestions should be functional commands, not decorative chips.

### Composer state

Idle → focused → uploading → sending → streaming → approval required → complete/error.

The visual treatment must change subtly by state.

---

## 13. Context Picker

A searchable command popover triggered by `@` or the add button.

Tabs:

- Files
- Folders
- Symbols
- Sessions
- Clipboard

Each result shows icon + name + path + type.

Keyboard navigation is mandatory.

Enter inserts the context token; Esc closes.

---

## 14. Model Picker

Design as a compact popover rather than a settings-only control.

Each model row:

`Provider / Model name`

badges:

- context size;
- reasoning support;
- vision support;
- local/cloud;
- configured/not configured.

The current model is selected with a check icon.

Selecting a model should preserve the current draft and should not silently create a new session.

---

## 15. Activity Drawer

Add a global activity inspector accessible from the header.

The drawer is 360–440 px wide.

Sections:

- Live
- Recent
- Errors

Live row examples:

```text
● Running  Search files
  src/ • 420ms

✓ Done     Read package.json
  19ms

! Waiting  Permission required
  Execute: bun test
```

Click a row to jump to its originating chat event.

Activity state should remain available even when the drawer closes.

---

## 16. Permission UI

The existing `PermissionModal` should become a branded, contextual approval surface rather than a generic modal.

Modal structure:

```text
HElION REQUESTS ACCESS

Run command
bun test

Working directory
~/dev/helion

Why
Run the test suite to verify the proposed change.

[Allow once] [Always allow] [Deny]
```

Show risk level, tool, command/path, and exact scope.

Do not use frightening red styling for ordinary permissions. Use amber only for elevated risk.

Add a link/button: `View policy` → settings safety page.

---

## 17. Editor / Project Inspector

Keep Monaco because the current app already uses it. fileciteturn7file0L2-L2

Visually, make the editor feel like an integrated **inspection surface** instead of a second application.

### File browser

- compact folder rows;
- file type icon;
- modified indicator;
- Git status badge where available;
- search field;
- collapse/expand all;
- refresh button.

### Editor tabs

Support multiple open files if the underlying state can be extended.

Tab structure:

`● store.ts   ×`

`●` means unsaved/changed.

### Editor toolbar

- filename + path;
- language;
- diff toggle;
- open externally;
- copy path;
- close.

Existing diff support should remain and be upgraded visually. fileciteturn7file0L2-L2

### Agent patch affordance

When the agent proposes a change, display a patch summary above/beside the editor:

`3 files changed · +42 −18`

Actions:

- Review
- Apply
- Revert
- Open diff

These must invoke real existing capabilities where available; do not create fake actions.

---

## 18. Inspector Modes

The right side of the main workspace can switch between:

- **Files**
- **Diff**
- **Activity**
- **Context**
- **Details**

Do not permanently occupy a large right pane when it is unnecessary.

Default when a project is first opened: Files.

When the agent changes files: automatically surface Diff, but do not steal focus.

---

## 19. Settings Architecture

The current top-bar settings icon should now open a complete settings view. fileciteturn8file0L2-L2

Use a full-page settings layout with a narrow settings navigation rail.

```text
SETTINGS
──────────────────────────────────────────────────────────────
General
Appearance
Models & Providers
Agent
Permissions & Safety
Tools
Memory & Context
Notifications
Keyboard Shortcuts
Workspace
Advanced
About
```

### Settings page shell

Top:

`Settings` + search field + close/back action.

Body:

left navigation 220–240 px;
main content 620–760 px;
optional help rail.

Every setting must have:

- clear label;
- description;
- current value;
- reset/restore where relevant;
- immediate persistence or explicit Apply only when necessary;
- validation/error state.

### General

- launch behavior;
- default project;
- session restoration;
- confirm destructive actions;
- telemetry toggle if supported;
- language.

### Appearance

Default **Light**.

Controls:

- Theme: Light / Dark / System
- Accent: Helion / Blue / Violet / Neutral
- Compactness: Comfortable / Compact
- Reduce motion
- Show status bar

The app must start in Light mode for new installations.

### Models & Providers

Provider list, authentication/configuration status, default model, auxiliary models, test connection.

Use cards only where grouping improves comprehension.

### Agent

- default reasoning level;
- streaming;
- auto-context;
- max tool steps;
- confirmation policy;
- parallel tool use where supported.

### Permissions & Safety

- command execution policy;
- file write policy;
- network access policy;
- trusted project folders;
- permission history.

### Tools

Table of enabled integrations/tools with toggle and configuration buttons.

### Memory & Context

- project memory;
- session memory;
- auto compaction;
- context budget indicators.

### Notifications

Desktop notifications, sound, completion notification, permission notification.

### Keyboard Shortcuts

Searchable table with editable shortcut cells and conflict detection.

### Workspace

Pane defaults, restore layout, editor behavior, session history preferences.

### Advanced

Logs, diagnostics, cache reset, developer options.

### About

Helion logo, version, build channel, links, license, update check.

---

## 20. Search / Command Palette

Add a global command palette bound to `Ctrl/Cmd + K`.

Search all navigable actions:

- open project
- new session
- switch session
- switch model
- toggle editor
- toggle activity
- open settings
- copy current path
- run diagnostics

Also search settings.

The command palette is one of the most important usability upgrades and should work from every page.

---

## 21. Notifications / Toasts

Use unobtrusive toasts in the top-right or lower-right, never stacked over the composer.

Types:

- success
- info
- warning
- error

Every toast that represents an actionable event should offer an action.

Examples:

`Project added` · `Undo`

`3 files changed` · `Review`

`Connection failed` · `Open settings`

---

## 22. Empty States

Every empty state needs three pieces:

1. clear status;
2. one sentence explaining what is missing;
3. one direct next action.

Examples:

**No project**
`Open a folder to give Helion working context.`
`Open project`

**No sessions**
`Start a session to begin a conversation with the agent.`
`New session`

**No file selected**
`Choose a file from the project tree to inspect it.`

Avoid vague filler text.

---

## 23. Status Bar

The current bottom status bar is useful but too terminal-like. It should become a **quiet diagnostics strip**. Existing status values include status, model, session, cwd, tokens, cost, version and sandbox backend; preserve the information while changing presentation. fileciteturn9file0L2-L2

Default visible values:

`Ready` · `Model` · `12.4k context` · `~/dev/helion`

Clicking the status area opens detailed diagnostics.

Advanced values such as cost and sandbox backend should be tucked into the diagnostics popover when horizontal space is limited.

---

## 24. Interaction Rules — "Every Small Item Works"

The implementation is not complete when a control only looks interactive.

### Buttons

All buttons:

- have click handlers;
- have hover/focus/pressed/disabled states;
- show tooltip when icon-only;
- have accessible names;
- do not trigger duplicate actions while busy.

### Menus

- keyboard navigable;
- Escape closes;
- clicking outside closes;
- current selection is visible;
- disabled items explain why when useful.

### Resizable panes

- draggable;
- keyboard accessible where library allows;
- persisted;
- minimum sizes respected;
- collapse/restore controls added for sidebar and inspector.

### Tabs

- click switches;
- close works;
- active tab is obvious;
- dirty state protected by confirmation.

### Search

- immediate filtering;
- clear button;
- empty state;
- keyboard navigation where list-like.

### Context menus

Right-click should provide the same actions as visible overflow menus. Avoid duplicate logic: route both through the same command definitions.

### Long-running actions

Buttons must expose busy state and remain cancellable when the underlying action supports cancellation.

### Errors

Never hide an error behind console logging only. Surface it in the nearest relevant UI with recovery action.

---

## 25. Motion

Motion should communicate state, not decorate the interface.

Durations:

- hover/color: 120–160ms;
- popover: 140–180ms;
- pane/drawer: 180–240ms;
- page transition: 180–260ms.

Active agent state:

Use a subtle orbit/halo motion around the Helion mark.

No perpetual decorative motion in idle state.

Honor `prefers-reduced-motion`.

---

## 26. Iconography

Use a single line-icon family with consistent 1.7–1.9 px stroke.

Recommended categories:

- project/folder;
- session/chat;
- activity/pulse;
- settings;
- model/spark;
- tool/wrench;
- file types;
- security/shield;
- keyboard;
- external/open;
- search;
- command;
- pin/archive/delete.

Avoid mixing filled and outlined icon styles except for status dots/badges.

---

## 27. Accessibility

Target WCAG AA contrast for normal text.

Must support:

- keyboard-only navigation;
- visible focus ring;
- screen-reader names on icon-only controls;
- semantic headings/landmarks;
- reduced-motion mode;
- minimum 32–36 px interactive targets for dense desktop controls;
- no color-only status communication.

---

## 28. Data & State Integration Rules

Do not create a second fake state system just for UI.

Use the existing Zustand store and IPC interfaces where possible. The current app already derives chat messages, running state, errors, project cwd, projects, sessions and usage from store/IPC layers. fileciteturn5file0L2-L2 fileciteturn6file0L2-L2

Recommended additions should be layered into the existing architecture:

```text
state/
  store.ts
  types.ts
  ipc.ts
  ui.ts        # persisted UI preferences/layout/selection

components/
  shell/
  navigation/
  chat/
  inspector/
  settings/
  shared/
```

Prefer feature-scoped components rather than making one giant `App.tsx`.

---

## 29. Route / View Model

Add a small explicit application view state:

```ts
type AppView =
  | 'home'
  | 'session'
  | 'projects'
  | 'activity'
  | 'settings';

type InspectorView =
  | 'files'
  | 'diff'
  | 'activity'
  | 'context'
  | 'details'
  | null;
```

Do not require a heavy router unless the product needs deep-linkable URLs. A lightweight stateful view system is sufficient for a Tauri app.

---

## 30. Component Map

Suggested implementation tree:

```text
src/
  App.tsx
  main.tsx
  styles.css
  state/
    ipc.ts
    store.ts
    types.ts
    ui.ts
  components/
    shell/
      AppShell.tsx
      TopBar.tsx
      NavigationRail.tsx
      StatusBar.tsx
    navigation/
      ProjectSidebar.tsx
      SessionList.tsx
      ProjectList.tsx
      CommandPalette.tsx
    home/
      HomeView.tsx
      RecentProjects.tsx
      CapabilityCard.tsx
    chat/
      ChatView.tsx
      ChatHeader.tsx
      MessageList.tsx
      MessageTurn.tsx
      ToolActivity.tsx
      Composer.tsx
      ContextPicker.tsx
      SlashCommandMenu.tsx
      ModelPicker.tsx
    inspector/
      InspectorShell.tsx
      FileInspector.tsx
      ActivityInspector.tsx
      ContextInspector.tsx
      DetailsInspector.tsx
    editor/
      FileTree.tsx
      EditorPane.tsx
      MonacoEditor.tsx
    permissions/
      PermissionModal.tsx
      PermissionPolicy.tsx
    settings/
      SettingsView.tsx
      SettingsNav.tsx
      GeneralSettings.tsx
      AppearanceSettings.tsx
      ProviderSettings.tsx
      AgentSettings.tsx
      SafetySettings.tsx
      ToolsSettings.tsx
      MemorySettings.tsx
      NotificationSettings.tsx
      ShortcutSettings.tsx
      WorkspaceSettings.tsx
      AdvancedSettings.tsx
      AboutSettings.tsx
    shared/
      Button.tsx
      IconButton.tsx
      Popover.tsx
      Menu.tsx
      Tooltip.tsx
      Dialog.tsx
      SearchField.tsx
      Badge.tsx
      EmptyState.tsx
      Toast.tsx
```

Do not mechanically create every file before the feature requires it. Extract components as part of implementation to keep tests and state ownership clear.

---

## 31. CSS / Styling Rules

The current app uses inline styles heavily. fileciteturn4file0L2-L2

For the redesign:

- move shared visual tokens into `styles.css`;
- use semantic CSS classes for repeated patterns;
- use CSS variables for theme values;
- keep component-local styles small;
- avoid one-off color literals;
- centralize focus, hover, disabled, selected and pressed states;
- add a dark theme using the same semantic token names later, but keep Light as default.

Recommended class naming style:

```text
shell__topbar
sidebar__section
chat__turn
chat__tool
composer__input
inspector__header
settings__nav
```

---

## 32. Light Theme Composition

The white theme should not be a blank white canvas.

Use three surfaces:

1. canvas: cool near-white;
2. surface: pure white;
3. soft surface: very light blue-gray.

Use borders instead of shadows to define major regions. Shadows are reserved for popovers/modals.

Visual hierarchy should come from:

- spacing;
- typography;
- border contrast;
- restrained accent color.

This keeps Helion polished without looking like a clone of the reference UI.

---

## 33. Branding Details

Use the name consistently:

- product: `Helion`
- agent author: `Helion`
- session role labels: `You`, `Helion`, `Tool`, `System`

Avoid using a generic robot face, sparkle emoji, or AI brain icon as the main brand symbol.

The Helion Orbit mark is the primary visual identity.

Optional tagline on home only:

**An AI workbench for real software work.**

---

## 34. UX Improvements Beyond the Reference

Add these carefully because they improve the product without turning it into a dashboard:

### Session health strip

At the top of a running session:

`working tree · context · tools · last action`

### Jump-to-current-action

When the agent is running, Activity drawer and composer show a small `View current action` link.

### Smart editor reveal

When a tool changes a file, show a subtle `Changed` badge on its file tab and a `Review changes` button.

### Session rename inline

Double-click title or use menu → Rename.

### Session fork

`Fork from here` creates a new session state from a selected message when supported by the backend.

### Recovery actions

For tool failures, expose:

`Retry · Edit input · Ignore · Stop agent`

### Project trust

Show a small trust state near project name:

`Trusted` / `Needs approval`

Clicking it opens project safety configuration.

---

## 35. Implementation Priority

### Phase 1 — visual foundation

1. Replace dark token system with light semantic tokens.
2. Introduce `AppShell`, top bar, rail and light surfaces.
3. Refactor existing sidebar/chat/editor/status components onto semantic classes.
4. Add proper hover/focus/selected states everywhere.
5. Keep all current functionality working.

### Phase 2 — chat quality

1. Rebuild MessageTurn presentation.
2. Upgrade composer.
3. Add model picker.
4. Add command/context pickers.
5. Add tool activity rows.

### Phase 3 — product navigation

1. Home view.
2. Sessions view.
3. Projects view.
4. Activity drawer.
5. Command palette.

### Phase 4 — settings

1. Settings shell + nav.
2. Appearance.
3. Models/providers.
4. Agent.
5. Safety.
6. Remaining settings.

### Phase 5 — polish

1. Motion.
2. Loading/empty/error states.
3. Accessibility.
4. Keyboard shortcuts.
5. Persistence of UI preferences.
6. Cross-window / restart behavior.
7. Test suite updates.

---

## 36. Acceptance Criteria

The redesign is considered complete only when:

- Light theme is the default on first launch.
- Existing project opening still works.
- Existing sessions remain accessible.
- Existing chat send/stop behavior works.
- Streaming messages remain intact.
- Existing file tree/editor/diff behavior works.
- Permission flows remain functional.
- Settings button opens a real settings view.
- Model selector is functional.
- Activity view reflects real agent/tool events where available.
- Command palette can execute real navigation/actions.
- Every visible icon button has a working action or is explicitly decorative.
- No major interaction relies only on hover.
- Layout remains usable at common desktop resolutions.
- Pane dimensions persist.
- Errors have recovery paths.
- UI remains accessible from keyboard.
- No third-party branding, copy, or cloned layout is used.

---

## 37. Final Visual Checklist

Before shipping, compare the implementation against these qualities rather than pixel-matching the reference screenshots:

**Yes**

- warm white background;
- crisp dark typography;
- cobalt intelligence accent;
- thin borders;
- restrained shadows;
- strong spacing rhythm;
- document-like chat turns;
- integrated agent activity;
- compact but useful project navigation;
- contextual inspector;
- polished settings;
- clear state feedback;
- quiet premium desktop feel.

**No**

- dark terminal aesthetic as default;
- giant generic AI hero card;
- excessive rounded rectangles;
- huge gradient areas;
- decorative controls that do nothing;
- duplicated state logic;
- unexplained abbreviations;
- raw hidden chain-of-thought display;
- Third-party branding/layout imitation.

---

## 38. Engineering Note for the Implementing Agent

When implementing this specification against the current repository, work from the existing desktop app rather than recreating it from scratch. The current app already has React/Tauri/Vite infrastructure, existing state/IPC, Monaco, file tree, chat streaming and resizable panels. fileciteturn3file0L2-L2

Preserve behavior first, then transform presentation and progressively add navigation/settings/inspector features. Avoid breaking existing IPC contracts solely for visual reasons.

Every new visual control should map to one of these categories:

`navigate | mutate state | invoke IPC | open popover | open drawer | open dialog | copy | search | filter | toggle | resize`

If an element cannot be assigned a real behavior, reduce its visual affordance rather than leaving a fake control.
