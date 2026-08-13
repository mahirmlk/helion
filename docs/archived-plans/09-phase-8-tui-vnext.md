> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 8 was completed as planned. The native render engine (`@helion/native`) provides high-performance terminal rendering with double-buffered `Screen`, incremental `CellPatch` diffs, ANSI/SGR styling, unicode width/wrap/truncate, `FrameScheduler`, `PerformanceMonitor`, and a Rust napi-rs addon with TypeScript fallback. The `StreamPainter` CLI hot path bypasses React/Ink entirely for ~60fps streaming. Animation system (`Tween`, `Spring`, `Spinner`, `Blink`, `Pulse`, `Typewriter`) is operational. See `packages/native/src/render/` and `packages/cli/src/render/` for the current implementations.

---

# Phase 8 — TUI vNext: Premium Terminal UX

**Goal:** Transform the existing Ink-based CLI from a single-column chat view into a premium, keyboard-first, AI-first terminal experience with three-panel layout, command palette, global search, expanded slash commands, theme system, session management, context panel, agent dashboard, prompt library, and workflow automation — without replacing Ink or rewriting the TUI from scratch.

**Duration:** 2–3 weeks

**Exit criteria:** A user can `helion chat` and see a three-panel layout (Sessions | Chat | Context) with collapsible panels. Ctrl+P opens a command palette, Ctrl+K opens fuzzy search, all 40+ slash commands work, switching themes via `/theme` works, the footer always shows `GPT-5 | 24K Tokens | Planner Active | Ctrl+P Commands | Ctrl+K Search`, and all interactions maintain a 16ms p95 render budget.

---

## Tasks

### 8.0 — Theme registry & UI token system (Days 1–3)

The existing `packages/cli/src/theme.ts` is a single hard-coded object. The `packages/ui/` package already has a basic `theme.ts` with raw ANSI codes. Both need to become a multi-theme registry that the CLI and future Desktop can consume.

**`packages/ui/src/theme/` — new files:**

- [ ] `packages/ui/src/theme/registry.ts` — Theme registry. Stores named themes, current theme, and provides `getTheme()` / `setTheme()` / `listThemes()`. Persists to `~/.config/helion/theme.json`.
  ```ts
  export interface HelionTheme {
    name: string;
    id: string;
    colors: {
      // Semantic color tokens — the ONLY way components reference color
      brand: string;
      user: string;
      assistant: string;
      tool: string;
      read: string;
      write: string;
      shell: string;
      network: string;
      error: string;
      success: string;
      warn: string;
      dim: string;
      accent: string;
      accentSecondary: string;
      border: string;
      // Surface tokens
      panelBg: string;
      panelBorder: string;
      panelHighlight: string;
      footerBg: string;
      footerFg: string;
      footerAccent: string;
      // Text tokens
      textPrimary: string;
      textSecondary: string;
      textMuted: string;
    };
    tags: Record<string, string>; // 'userTag', 'assistantTag', 'toolTag', 'modelTag', etc.
    spinners: readonly string[];
  }

  export const themeRegistry = createThemeRegistry({
    default: 'helion-dark',
    persistTo: ThemePersistType.File,
  });
  ```
- [ ] `packages/ui/src/theme/helion-dark.ts` — "Helion Dark" theme (default). Matches the existing `theme` object in `packages/cli/src/theme.ts` but expressed as `HelionTheme` color tokens. Gray→metadata, White→content, Blue→active, Green→success, Yellow→warning, Red→error. Monospace everywhere.
- [ ] `packages/ui/src/theme/blackbox-dark.ts` — "Blackbox Dark" theme. Deep charcoal background, bright cyan accents, muted grays for metadata.
- [ ] `packages/ui/src/theme/dracula.ts` — "Dracula" theme. Purple-pink accents, dark background, high-contrast.
- [ ] `packages/ui/src/theme/nord.ts` — "Nord" theme. Cool blue-gray palette, understated, low-contrast borders.
- [ ] `packages/ui/src/theme/tokyo-night.ts` — "Tokyo Night" theme. Deep navy background, purple-blue accents, warm yellow for warnings.
- [ ] `packages/ui/src/theme/index.ts` — Re-exports all themes, registry factory, and `HelionTheme` type.

**`packages/ui/src/tokens.ts` — update:**

- [ ] Add `panels`, `spacing`, `typography` token groups:
  ```ts
  export const tokens = {
    spacing: { xs: 1, sm: 2, md: 4, lg: 8, xl: 16 },
    panels: {
      minSideWidth: 20,
      maxSideWidth: 40,
      centerMinWidth: 40,
      footerHeight: 1,
    },
    typography: {
      mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    },
  } as const;
  ```

**`packages/ui/src/index.ts` — update:**

- [ ] Export `themeRegistry`, `HelionTheme`, `createThemeRegistry`, `listThemes`, `getTheme`, `setTheme` from `./theme/index.js`.
- [ ] Remove or deprecate the old bare `theme` export; replace with `themeRegistry.getTheme()`.

**`packages/cli/src/theme.ts` — update:**

- [ ] Replace the current single `theme` object with a proxy that reads from `themeRegistry.getTheme()` at render time. This avoids breaking all existing component imports:
  ```ts
  import { themeRegistry } from '@helion/ui';
  import pc from 'picocolors';

  function currentTheme() {
    return themeRegistry.getTheme();
  }

  // Back-compat: export a proxy object that delegates to the current theme.
  // Each function like `theme.brand(s)` calls through to the registry.
  export const theme = new Proxy({} as Theme, {
    get(_target, prop: string) {
      const t = currentTheme();
      const val = t.colors[prop as keyof HelionTheme['colors']]
                  ?? t.tags[prop]
                  ?? (HelionTheme.spinners satisfies unknown ? t.spinners : undefined);
      if (typeof val === 'function') return val;
      if (typeof val === 'string') {
        // picocolors styling functions exist for known ANSI colors;
        // for hex colors, fall back to raw ANSI/truecolor
        return val;
      }
      // For function-typed properties (brand, user, etc.):
      // The Theme type expects `(s: string) => string`.
      // We return a function that applies the color.
      return (s: string) => pc.rgb(...hexToRgb(val), s) ?? s;
    }
  });
  ```
- [ ] Add `hexToRgb` helper for converting theme hex colors to picocolors `rgb()` calls (Ink supports truecolor).
- [ ] Add `/theme` slash command:
  ```ts
  { name: 'theme', args: '[name]', description: 'Switch theme (helion-dark, blackbox-dark, dracula, nord, tokyo-night)', category: 'system' }
  ```
- [ ] Add `/theme` handler in `chat.tsx` `runSlashCommand`: calls `themeRegistry.setTheme(args)`, pushes info message confirming the switch.
- [ ] Persist theme selection: `themeRegistry` writes chosen theme ID to `~/.config/helion/theme.json` on `setTheme()`, reads it on init.

**`packages/ui/test/theme-registry.test.ts` — new file:**

- [ ] Test: `listThemes()` returns all 5 themes.
- [ ] Test: `setTheme('dracula')` + `getTheme()` returns the Dracula theme.
- [ ] Test: `setTheme('nonexistent')` throws or falls back to default.
- [ ] Test: `setTheme()` persists to file (mocked), `getTheme()` reads from file on next init.

**Acceptance:** `bun test` clean. `/theme dracula` in a chat session switches the color scheme visibly. Switching back via `/theme helion-dark` works. Theme persists across restarts. All 5 themes render without errors.

---

### 8.1 — Three-panel layout & global keybindings (Days 3–6)

The current `ChatApp` is a single `<Box flexDirection="column">`. This task wraps it in a three-panel layout with toggle and resize controls, plus a global keybinding handler.

**`packages/cli/src/components/layout.tsx` — new file:**

- [ ] Create `<ThreePanelLayout>` component that renders Sessions (left), Chat (center), Context (right):
  ```tsx
  export type PanelState = 'expanded' | 'collapsed';

  export type LayoutState = {
    sessions: PanelState;   // left panel — default expanded
    context: PanelState;    // right panel — default collapsed
    sessionsWidth: number;   // in columns — default 20
    contextWidth: number;    // in columns — default 30
  };

  export function ThreePanelLayout(props: {
    sessions: React.ReactNode;
    chat: React.ReactNode;
    context: React.ReactNode;
    footer: React.ReactNode;
  }): JSX.Element { ... }
  ```
- [ ] Layout uses `<Box flexDirection="row">` with `<Box width={sessionsWidth}>`, `<Box flexGrow={1}>` for center, `<Box width={contextWidth}>` for right panel.
- [ ] Collapsed panels render as a 1-column gutter with the panel name rotated vertically (or a single `│` border with the label).
- [ ] Resizing: `Ctrl+Shift+←/→` adjusts the active panel width by 2 columns. Store widths in Zustand so they persist.
- [ ] Panel toggle animations: `Ctrl+B` toggles sessions, `Ctrl+]` toggles context. Each toggle switches between `expanded` and `collapsed`.

**`packages/cli/src/state/layout-store.ts` — new file:**

- [ ] Zustand store for layout state:
  ```ts
  export type LayoutStore = {
    sessions: PanelState;
    context: PanelState;
    sessionsWidth: number;
    contextWidth: number;
    activePanel: 'sessions' | 'chat' | 'context';
    toggleSessions: () => void;
    toggleContext: () => void;
    setSessionsWidth: (w: number) => void;
    setContextWidth: (w: number) => void;
    setActivePanel: (p: LayoutStore['activePanel']) => void;
    reset: () => void;
  };
  ```
- [ ] Load initial widths from `~/.config/helion/layout.json` (or defaults: sessions=22, context=30).
- [ ] Persist width changes on toggle/resize (debounced, 300ms).

**`packages/cli/src/keybindings/keybindings.ts` — new file:**

- [ ] Central keybinding registry. All `useInput` calls go through here instead of being scattered:
  ```ts
  export type KeyBinding = {
    key: string;            // e.g. 'ctrl+p', 'ctrl+k', 'ctrl+b'
    description: string;    // e.g. 'Command Palette'
    action: string;         // e.g. 'command-palette', 'global-search'
    when?: () => boolean;   // Optional guard: e.g. only when not in input mode
  };

  export const KEYBINDINGS: ReadonlyArray<KeyBinding> = [
    { key: 'ctrl+p', description: 'Command Palette',     action: 'command-palette' },
    { key: 'ctrl+k', description: 'Global Search',        action: 'global-search' },
    { key: 'ctrl+n', description: 'New Session',          action: 'new-session' },
    { key: 'ctrl+b', description: 'Toggle Sessions Panel', action: 'toggle-sessions' },
    { key: 'ctrl+]', description: 'Toggle Context Panel',  action: 'toggle-context' },
    { key: 'ctrl+l', description: 'Clear Screen',          action: 'clear-screen' },
    { key: 'ctrl+m', description: 'Switch Model',          action: 'switch-model' },
    { key: 'ctrl+f', description: 'Search Conversation',    action: 'search-conversation' },
    { key: 'alt+left',  description: 'Previous Session',    action: 'prev-session' },
    { key: 'alt+right', description: 'Next Session',       action: 'next-session' },
  ];
  ```
- [ ] `useKeyBindings()` hook: registers all global keybindings via Ink's `useInput`. Returns a `handleAction(action: string)` function. When a keybinding fires, it dispatches to the appropriate Zustand action or sets overlay state.

**`packages/cli/src/keybindings/use-keybindings.ts` — new file:**

- [ ] Hook that wires `KEYBINDINGS` into Ink's `useInput`. Handles the `key.ctrl`, `key.meta`, `key.escape` translation from Ink's input system to the action names.
- [ ] Supports a "modal" mode: when `commandPalette` or `searchOverlay` is active, all other keybindings are suppressed and only `Escape` and overlay-specific keys are active.

**`packages/cli/src/components/footer.tsx` — new file:**

- [ ] The always-visible footer bar:
  ```tsx
  export function Footer() {
    const theme = themeRegistry.getTheme();
    const stats = useCliStore(s => s.stats);
    const running = useCliStore(s => s.running);
    const model = useCliStore(s => s.model);
    const planMode = useCliStore(s => s.planMode /* new field */);

    return (
      <Box borderStyle="single" borderColor={theme.colors.border} paddingX={1}>
        <Text color={theme.colors.accent}>{model}</Text>
        <Text color={theme.colors.dim}> │ </Text>
        <Text color={theme.colors.dim}>{formatTokens(stats.inputTokens + stats.outputTokens)} Tokens</Text>
        <Text color={theme.colors.dim}> │ </Text>
        <Text color={running ? theme.colors.warn : theme.colors.success}>
          {running ? '⚡ Running' : planMode ? '📋 Planner' : '✓ Idle'}
        </Text>
        <Text color={theme.colors.dim}> │ </Text>
        <Text color={theme.colors.dim}>Ctrl+P Commands</Text>
        <Text color={theme.colors.dim}> │ </Text>
        <Text color={theme.colors.dim}>Ctrl+K Search</Text>
      </Box>
    );
  }
  ```
  The footer replaces the current `StatusBar` and `Text color="gray" dimColor` hint line at the bottom of `ChatApp`.

**`packages/cli/src/commands/chat.tsx` — update:**

- [ ] Replace the current return JSX from:
  ```tsx
  <Box flexDirection="column" minHeight={20}>
    <Header ... />
    <MessageStream />
    {showHelp && ...}
    {doctorOutput && ...}
    <PermissionPrompt />
    <InputBox />
    <StatusBar />
    <Text color="gray" dimColor>enter to send · tab to complete /commands · ctrl-c to interrupt</Text>
  </Box>
  ```
  with:
  ```tsx
  <ThreePanelLayout
    sessions={<SessionsPanel />}
    chat={<ChatPane showHelp={showHelp} doctorOutput={doctorOutput} />}
    context={<ContextPanel />}
    footer={<Footer />}
  />
  ```
- [ ] `ChatPane` wraps: `<Header>`, `<MessageStream>`, help overlay, doctor overlay, `<PermissionPrompt>`, `<InputBox>`.
- [ ] Move `useInput` out of `ChatApp` and into the `useKeyBindings()` hook. The hook dispatches actions to Zustand stores instead of inline handlers.
- [ ] Retain the `handleSubmit` and `runSlashCommand` functions as before; they're called from the hook.

**`packages/cli/src/state/store.ts` — update:**

- [ ] Add new fields to `CliState`:
  ```ts
  planMode: boolean;
  overlay: 'none' | 'command-palette' | 'search' | 'model-switcher';
  searchQuery: string;
  setPlanMode: (v: boolean) => void;
  setOverlay: (v: CliState['overlay']) => void;
  setSearchQuery: (v: string) => void;
  ```
- [ ] `overlay` defaults to `'none'`. When `'command-palette'`, Ink renders `<CommandPalette>` on top of the layout. When `'search'`, Ink renders `<GlobalSearch>`.
- [ ] `planMode` tracks whether the agent is running in plan mode (set during `ChatAppOptions` initialization).

**`packages/cli/test/layout-store.test.ts` — new file:**

- [ ] Test: `toggleSessions()` flips `sessions` between `'expanded'` and `'collapsed'`.
- [ ] Test: `toggleContext()` does the same for `context`.
- [ ] Test: `setSessionsWidth(30)` persists (mocked file).
- [ ] Test: defaults are loaded from `layout.json` when present.

**`packages/cli/test/keybindings.test.ts` — new file:**

- [ ] Test: every key in `KEYBINDINGS` maps to a valid action string.
- [ ] Test: `useKeyBindings` dispatches the correct action when `Ctrl+P` is pressed.
- [ ] Test: when `overlay === 'command-palette'`, only `Escape` is dispatched (other keys suppressed).

**Acceptance:** `bun test` clean. `helion chat` shows three panels: Sessions (left, 20 cols), Chat (center, flex-grow), Context (right, collapsed). `Ctrl+B` hides/shows the sessions panel. `Ctrl+]` shows/hides the context panel. `Ctrl+L` clears the messages. Footer shows `unknown │ 0 Tokens │ ✓ Idle │ Ctrl+P Commands │ Ctrl+K Search`. No regressions in message streaming or permission prompts.

---

### 8.2 — Command palette (Days 6–8)

The command palette is a modal overlay (~60% width, centered) activated by `Ctrl+P`. It lists all slash commands, plus actions like "New Session", "Switch Model", "Toggle Context Panel". It's the single source of truth for discoverability.

**`packages/cli/src/components/command-palette.tsx` — new file:**

- [ ] Modal overlay component:
  ```tsx
  export type PaletteItem = {
    id: string;
    label: string;          // e.g. '/model claude-3-5-sonnet'
    description: string;    // e.g. 'Switch the current model'
    category: string;       // e.g. 'Sessions', 'Models', 'System'
    action: () => void;     // callback when selected
  };

  export function CommandPalette({ items, onSelect, onDismiss }: {
    items: PaletteItem[];
    onSelect: (item: PaletteItem) => void;
    onDismiss: () => void;
  }): JSX.Element { ... }
  ```
- [ ] Fuzzy filtering: as the user types, filter `items` by label and description using a simple prefix + subsequence matcher (no external fuzzy library needed for ~50 items). Highlight matching characters.
- [ ] Arrow keys navigate the list. `Enter` fires `onSelect`. `Escape` fires `onDismiss`.
- [ ] Categories are shown as dim group headers: `[Sessions]`, `[Models]`, etc.
- [ ] Position: centered box, `borderStyle="round"`, `borderColor="cyan"`, over the chat area.

**`packages/cli/src/commands/palette-items.ts` — new file:**

- [ ] Generates the complete `PaletteItem[]` from the slash command registry + hardcoded action items:
  ```ts
  import { COMMANDS } from './slash.js';

  export function buildPaletteItems(ctx: {
    onNewSession: () => void;
    onToggleSessions: () => void;
    onToggleContext: () => void;
    onSwitchModel: () => void;
    onClearScreen: () => void;
    onSearchConversation: () => void;
    onPrevSession: () => void;
    onNextSession: () => void;
  }): PaletteItem[] {
    const actionItems: PaletteItem[] = [
      { id: 'new-session', label: 'New Session', description: 'Start a new session', category: 'Sessions', action: ctx.onNewSession },
      { id: 'toggle-sessions', label: 'Toggle Sessions Panel', description: 'Show/hide the sessions sidebar', category: 'Sessions', action: ctx.onToggleSessions },
      { id: 'toggle-context', label: 'Toggle Context Panel', description: 'Show/hide context details', category: 'System', action: ctx.onToggleContext },
      { id: 'switch-model', label: 'Switch Model', description: 'Change the active model', category: 'Models', action: ctx.onSwitchModel },
      { id: 'clear-screen', label: 'Clear Screen', description: 'Clear the chat area', category: 'System', action: ctx.onClearScreen },
      { id: 'search-conversation', label: 'Search Conversation', description: 'Fuzzy search current conversation', category: 'Search', action: ctx.onSearchConversation },
      { id: 'prev-session', label: 'Previous Session', description: 'Go to the previous session', category: 'Sessions', action: ctx.onPrevSession },
      { id: 'next-session', label: 'Next Session', description: 'Go to the next session', category: 'Sessions', action: ctx.onNextSession },
    ];

    const slashItems: PaletteItem[] = COMMANDS.map(cmd => ({
      id: `slash-${cmd.name}`,
      label: `/${cmd.name}`,
      description: cmd.description,
      category: categoryLabel(cmd.category),
      action: () => { /* dispatch slash command */ },
    }));

    return [...actionItems, ...slashItems];
  }
  ```
- [ ] The palette items are built once per render cycle and cached with `useMemo`.

**`packages/cli/src/commands/chat.tsx` — update:**

- [ ] When `overlay === 'command-palette'`, render `<CommandPalette>` on top of the layout. Wire `onSelect` to dispatch the appropriate action (slash command or direct Zustand action). Wire `onDismiss` to set `overlay: 'none'`.

**`packages/cli/test/command-palette.test.tsx` — new file:**

- [ ] Test: `buildPaletteItems` returns all slash commands + all action items.
- [ ] Test: filtering "mod" returns `/model` and "Switch Model".
- [ ] Test: `Escape` dismisses the palette.

**Acceptance:** `Ctrl+P` opens the palette. Typing "mod" filters to `/model` and "Switch Model". Pressing `Enter` on `/model claude-3-5-sonnet` dispatches the model switch. `Escape` closes it. All existing slash commands appear in the palette.

---

### 8.3 — Global search (Days 8–10)

Fuzzy search across Sessions, Files, Commands, Agents, History, and Prompts. Activated by `Ctrl+K`.

**`packages/cli/src/components/global-search.tsx` — new file:**

- [ ] Similar overlay to CommandPalette but with a different title and broader search scope:
  ```tsx
  export type SearchResult = {
    id: string;
    type: 'session' | 'file' | 'command' | 'agent' | 'prompt';
    label: string;
    detail: string;        // e.g. file path, session date, command description
    score: number;         // fuzzy match score, lower is better
  };

  export function GlobalSearch({ onDismiss }: { onDismiss: () => void }): JSX.Element { ... }
  ```
- [ ] Search scopes (all searched in parallel):
  - **Sessions**: query `SessionStore.list()`, filter by `title` and `summary`, return type `'session'`.
  - **Files**: query the project directory (`glob` the cwd), return type `'file'` with relative path as `label`.
  - **Commands**: query `COMMANDS` from `slash.ts`, return type `'command'`.
  - **Agents**: not yet implemented (placeholder, returns empty array). Will be populated when agent dashboard is built.
  - **History**: search past messages in the current session's `messages` array.
  - **Prompts**: query the prompt library (built in 8.6). Return type `'prompt'`.

**`packages/cli/src/search/fuzzy.ts` — new file:**

- [ ] Simple fuzzy matcher. No external dependency needed. Implementation:
  ```ts
  export function fuzzyMatch(query: string, target: string): { match: boolean; score: number; indices: number[] } {
    // Subsequence matching: each char in query must appear in order in target.
    // Score = number of gaps + number of non-consecutive matches (lower is better).
    // Returns the matched character indices for highlighting.
  }
  ```
- [ ] Score-based ranking: exact prefix match → score 0, exact substring → score 1, fuzzy subsequence → score 2 + gap count.

**`packages/cli/src/search/index.ts` — new file:**

- [ ] Aggregates all search scopes and returns deduplicated, ranked results:
  ```ts
  export async function searchAll(
    query: string,
    stores: { sessions: SessionStore; cwd: string; commands: CommandSpec[]; messages: DisplayMessage[] },
  ): Promise<SearchResult[]>
  ```
- [ ] Debounce: 150ms before searching files (which can be slow on large projects).

**`packages/cli/src/commands/chat.tsx` — update:**

- [ ] When `overlay === 'search'`, render `<GlobalSearch>` on top of the layout. Wire selection to: sessions → `/resume <id>`, files → display file path, commands → run command, prompts → insert into input.

**`packages/cli/test/fuzzy.test.ts` — new file:**

- [ ] Test: `fuzzyMatch('mod', 'model')` returns `{ match: true, score: 0 }`.
- [ ] Test: `fuzzyMatch('ml', 'model')` returns `{ match: true, score: 2 }`.
- [ ] Test: `fuzzyMatch('xyz', 'model')` returns `{ match: false }`.

**Acceptance:** `Ctrl+K` opens the search overlay. Typing "auth" finds sessions titled "auth middleware", files named `auth.ts`, commands containing "auth". Selecting a session switches to it. Selecting a file inserts its path. `Escape` closes the search. Empty query shows recent items.

---

### 8.4 — Sessions panel (Days 10–11)

A collapsible left panel listing sessions with search, pin, archive, rename, folders, and recent. Keyboard-first.

**`packages/cli/src/components/panels/sessions-panel.tsx` — new file:**

  ```tsx
  export function SessionsPanel(): JSX.Element {
    // Lists sessions from SessionStore.
    // Search bar at top (active when panel is focused).
    // Pinned sessions at top.
    // Recent sessions below.
    // Each session shows: title (truncated), model, relative time.
    // Keyboard: j/k or arrow keys to navigate, Enter to switch, d to delete, a to archive,
    //           p to pin/unpin.
  }
  ```

- [ ] Header: `Sessions` label + search icon + `+` for new session.
- [ ] Pinned section (collapsible): sessions with `pinned: true` in metadata.
- [ ] Recent section: last 20 sessions sorted by `updatedAt`.
- [ ] Session row:
  ```
  🔵 auth middleware improvement     claude-3-5-sonnet  2h ago
  ```
  Blue dot = active session. Title truncated to panel width - 8.
- [ ] Keyboard: `j`/`k` or `↑`/`↓` move focus. `Enter` switches session. `p` pins. `a` archives. `d` deletes with confirmation. `r` renames (inline).
- [ ] Search at top: typing filters the session list by title.

**`packages/sessions/src/index.ts` — update:**

- [ ] Add `pin`, `archive`, `rename` operations to `SessionStore`:
  ```ts
  async pin(id: string): Promise<void>       // set metadata.pinned = true
  async unpin(id: string): Promise<void>     // set metadata.pinned = false
  async archive(id: string): Promise<void>   // set metadata.archived = true
  async rename(id: string, title: string): Promise<void>
  ```
- [ ] Update `SessionMetadata` type:
  ```ts
  export type SessionMetadata = {
    id: string;
    title: string;
    cwd: string;
    model: string;
    createdAt: number;
    updatedAt: number;
    summary?: string;
    pinned?: boolean;       // NEW
    archived?: boolean;     // NEW
    folder?: string;        // NEW — for grouping sessions in the UI
  };
  ```

**`packages/cli/src/state/session-bridge.ts` — new file:**

- [ ] Bridge between the async `SessionStore` and the sync Zustand store. On mount, loads sessions from `SessionStore.list()`. Provides `refresh()` method:
  ```ts
  export function useSessionList(): SessionMetadataWithActive[] {
    // Returns sessions sorted: pinned first, then by updatedAt.
    // Each entry augmented with `isActive: boolean`.
  }
  ```

**`packages/cli/test/sessions-panel.test.tsx` — new file:**

- [ ] Test: renders 5 sessions with correct titles.
- [ ] Test: `j`/`k` navigation changes the focused session.
- [ ] Test: `Enter` on a session calls `onSwitchSession(id)`.
- [ ] Test: search filters sessions by title.

**Acceptance:** `Ctrl+B` shows the sessions panel. It lists all sessions from `~/.config/helion/`. Pinned sessions appear at the top. Typing in the search bar filters. `j`/`k` navigate. `Enter` switches session. Pinned sessions persist across restarts.

---

### 8.5 — Context panel (Days 11–12)

A collapsed-by-default right panel showing current model, active agents, attached files, context size, token usage, and tool status.

**`packages/cli/src/components/panels/context-panel.tsx` — new file:**

  ```tsx
  export function ContextPanel(): JSX.Element {
    const model = useCliStore(s => s.model);
    const stats = useCliStore(s => s.stats);
    const running = useCliStore(s => s.running);
    const pendingToolCalls = useCliStore(s => s.pendingToolCalls);
    const theme = useTheme();

    return (
      <Box flexDirection="column" width={contextWidth}>
        <ContextSection title="Model">
          <Text>{model}</Text>
          {running && <Text color={theme.colors.warn}> ⚡ active</Text>}
        </ContextSection>
        <ContextSection title="Tokens">
          <Text>in: {formatTokens(stats.inputTokens)}</Text>
          <Text>out: {formatTokens(stats.outputTokens)}</Text>
          <Text>cost: ${formatCost(stats.costUsd)}</Text>
        </ContextSection>
        <ContextSection title="Tools">
          {[...pendingToolCalls.values()].map(tc => (
            <Text key={tc.name}>⚡ {tc.name}</Text>
          ))}
        </ContextSection>
        <ContextSection title="Files">
          {/* Listed from the current session's file journal */}
        </ContextSection>
      </Box>
    );
  }
  ```

- [ ] Sections are collapsible (`Enter` or `Space` to toggle).
- [ ] "Model" section shows current model + provider ID.
- [ ] "Tokens" section shows input/output/cost, matching the old status bar.
- [ ] "Tools" section shows pending tool calls (names only, with status icons from `STATUS_ICON`).
- [ ] "Files" section lists files from the session's file journal (name, edit count).
- [ ] "Agents" section is a placeholder (will be populated in 8.5 when agent dashboard is built).

**`packages/cli/src/components/panels/context-section.tsx` — new file:**

- [ ] Reusable section component with collapsible header:
  ```tsx
  export function ContextSection({ title, children }: { title: string; children: React.ReactNode }) {
    const [collapsed, setCollapsed] = useState(false);
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text bold color={theme.colors.accent} onPress={() => setCollapsed(v => !v)}>
          {collapsed ? '▸' : '▾'} {title}
        </Text>
        {!collapsed && <Box marginLeft={2}>{children}</Box>}
      </Box>
    );
  }
  ```

**`packages/cli/test/context-panel.test.tsx` — new file:**

- [ ] Test: renders the model name.
- [ ] Test: renders token stats.
- [ ] Test: renders pending tool calls.
- [ ] Test: `Ctrl+]` toggles the context panel visible/collapsed.

**Acceptance:** `Ctrl+]` shows the context panel on the right. It displays the current model, token counts, pending tool names, and file list. Sections are collapsible. `Ctrl+]` again hides it.

---

### 8.6 — Agent dashboard & tool activity polish (Days 12–13)

Inline agent status badges and streamlined tool activity messages in the chat stream.

**`packages/cli/src/components/agent-badge.tsx` — new file:**

- [ ] Minimal inline status indicator:
  ```tsx
  export type AgentStatus = 'idle' | 'running' | 'waiting' | 'complete' | 'failed';

  const STATUS_DISPLAY: Record<AgentStatus, { icon: string; color: string; label: string }> = {
    idle:     { icon: '○', color: 'gray',   label: 'Idle' },
    running:  { icon: '⚡', color: 'yellow', label: 'Running' },
    waiting:  { icon: '⏳', color: 'yellow', label: 'Waiting' },
    complete: { icon: '✓',  color: 'green',  label: 'Complete' },
    failed:   { icon: '✗',  color: 'red',    label: 'Failed' },
  };

  export function AgentBadge({ status, name }: { status: AgentStatus; name?: string }) {
    const display = STATUS_DISPLAY[status];
    return (
      <Text>
        <Text color={display.color}>{display.icon}</Text>
        {name && <Text color="gray"> {name}</Text>}
        <Text color={display.color}> {display.label}</Text>
      </Text>
    );
  }
  ```

- [ ] Agent status is derived from the Zustand store: `running ? 'running' : (pendingPermission ? 'waiting' : (exitReason === 'completed' ? 'complete' : (error ? 'failed' : 'idle')))`.

**`packages/cli/src/components/tool-call.tsx` — update:**

- [ ] Replace the current expand/collapse behavior with a more streamlined inline display:
  - Running tool: `⚙ read src/app.ts …` (gray, with spinner from `theme.spinners`)
  - Done tool: `✓ read src/app.ts · 120ms` (green, one-line summary)
  - Error tool: `✗ read src/app.ts · ENOENT` (red, error message shown inline)
- [ ] Detailed logs available on demand: `Enter` on a focused tool call expands it (same as current behavior, but now the collapsed state is a single line, not 3+ lines).
- [ ] New "activity verbs" for common tools:
  ```ts
  const TOOL_VERB: Record<string, string> = {
    read: 'Reading',
    write: 'Writing',
    edit: 'Editing',
    bash: 'Running',
    glob: 'Searching',
    grep: 'Searching',
    mcp: 'Calling',
  };

  const TOOL_VERB_PAST: Record<string, string> = {
    read: 'Read',
    write: 'Wrote',
    edit: 'Edited',
    bash: 'Ran',
    glob: 'Searched',
    grep: 'Searched',
    mcp: 'Called',
  };
  ```
- [ ] Show `TOOL_VERB[name] + " files…"`, `TOOL_VERB_PAST[name] + " files."` pattern in the stream.

**`packages/cli/src/commands/chat.tsx` — update:**

- [ ] Before the agent starts, show an `AgentBadge` with `status="idle"`.
- [ ] While running, show `AgentBadge` with `status="running"`.
- [ ] While waiting for permission, show `AgentBadge` with `status="waiting"`.
- [ ] On `session_end`, show `AgentBadge` with `status="complete"` or `status="failed"`.
- [ ] The badge renders as a single line above the message stream, not a separate panel.

**`packages/cli/test/agent-badge.test.tsx` — new file:**

- [ ] Test: each `AgentStatus` renders the correct icon and label.
- [ ] Test: `AgentBadge` with `status="running"` shows `⚡ Running`.

**`packages/cli/test/tool-call.test.tsx` — update:**

- [ ] Test: running tool renders as `⚙ read src/app.ts …` (with spinner).
- [ ] Test: done tool renders as `✓ read src/app.ts · 120ms`.
- [ ] Test: error tool renders as `✗ read src/app.ts · ENOENT`.
- [ ] Test: `Enter` on focused tool call toggles expanded view.

**Acceptance:** Agent status shows inline above the message stream. Tool calls render as single-line status indicators with activity verbs. Expanding a tool call on `Enter` shows the full args and output. The chat stream feels less cluttered.

---

### 8.7 — Slash command expansion & prompt library (Days 13–15)

Extend the slash command registry from 15 commands in 6 categories to 40+ commands in 11 categories. Add a prompt library.

**`packages/cli/src/commands/slash.ts` — major update:**

- [ ] Expand `CommandSpec.category` to include all 11 categories:
  ```ts
  export type CommandCategory =
    | 'session'     // Session management
    | 'agent'       // Agent control
    | 'model'       // Model switching
    | 'context'     // Context management
    | 'file'        // File operations
    | 'search'      // Search
    | 'git'         // Git operations
    | 'workspace'   // Workspace layouts
    | 'ai-workflow' // AI workflow shortcuts
    | 'tool'        // Tool inspection
    | 'system';    // System commands
  ```
- [ ] Add all new commands to `COMMANDS`:
  ```ts
  // Session
  { name: 'new',     aliases: ['n'], description: 'Start a new session', category: 'session' },
  { name: 'rename',  args: '<title>', description: 'Rename the current session', category: 'session' },
  { name: 'delete',  args: '<id>',   description: 'Delete a session', category: 'session' },
  { name: 'archive', args: '<id>',   description: 'Archive a session', category: 'session' },
  { name: 'pin',     description: 'Pin the current session', category: 'session' },
  { name: 'unpin',   description: 'Unpin the current session', category: 'session' },

  // Agent
  { name: 'agent',   args: '<planner|coder|reviewer|researcher>', description: 'Switch agent mode', category: 'agent' },
  { name: 'stop',     description: 'Stop the current agent run', category: 'agent' },
  { name: 'status',   description: 'Show current agent status', category: 'agent' },
  { name: 'agents',   description: 'List available agent modes', category: 'agent' },

  // Model
  { name: 'models',  description: 'List available models', category: 'model' },
  { name: 'switch',  args: '<provider:model>', description: 'Switch to a specific model and provider', category: 'model' },

  // Context
  { name: 'context-add',    aliases: ['ca'], args: '<path>', description: 'Add a file to the context', category: 'context' },
  { name: 'context-remove', aliases: ['cr'], args: '<path>', description: 'Remove a file from the context', category: 'context' },
  { name: 'context-clear',  aliases: ['cc'], description: 'Clear all context files', category: 'context' },
  { name: 'context-inspect',aliases: ['ci'], description: 'Show current context size', category: 'context' },

  // File
  { name: 'file-open',   args: '<path>', description: 'Open a file for reference', category: 'file' },
  { name: 'file-attach',  args: '<path>', description: 'Attach a file to the conversation', category: 'file' },
  { name: 'file-search',  args: '<pattern>', description: 'Search for files in the project', category: 'file' },

  // Search
  { name: 'find', args: '<query>', description: 'Fuzzy search across sessions, files, commands', category: 'search' },

  // Git
  { name: 'status', description: 'Show git status', category: 'git' },
  { name: 'diff',   args: '[path]', description: 'Show the diff of changes (or a specific file)', category: 'git' },
  { name: 'log',   description: 'Show recent git log', category: 'git' },
  { name: 'commit', args: '<message>', description: 'Stage all and commit', category: 'git' },

  // Workspace
  { name: 'workspace-save', args: '<name>', description: 'Save current layout, model, theme, context as a workspace', category: 'workspace' },
  { name: 'workspace-load', args: '<name>', description: 'Load a saved workspace', category: 'workspace' },
  { name: 'workspace-list', description: 'List saved workspaces', category: 'workspace' },
  { name: 'workspace-delete', args: '<name>', description: 'Delete a saved workspace', category: 'workspace' },

  // AI Workflow
  { name: 'plan',      args: '[target]', description: 'Plan a task (optionally targeting a file/directory)', category: 'ai-workflow' },
  { name: 'research',  args: '[target]', description: 'Research a topic (optionally targeting a scope)', category: 'ai-workflow' },
  { name: 'build',     args: '[target]', description: 'Build code (optionally targeting a file)', category: 'ai-workflow' },
  { name: 'debug',     args: '[target]', description: 'Debug an issue (optionally targeting a file)', category: 'ai-workflow' },
  { name: 'review',    args: '[target]', description: 'Review code (optionally targeting a file/directory)', category: 'ai-workflow' },
  { name: 'refactor',  args: '[target]', description: 'Refactor code (optionally targeting a scope)', category: 'ai-workflow' },
  { name: 'test',      args: '[target]', description: 'Write tests (optionally targeting a file)', category: 'ai-workflow' },
  { name: 'fix',       args: '[target]', description: 'Fix a bug (optionally targeting a file)', category: 'ai-workflow' },
  { name: 'explain',   args: '[target]', description: 'Explain code (optionally targeting a path)', category: 'ai-workflow' },
  { name: 'summarize', args: '[target]', description: 'Summarize code or a conversation', category: 'ai-workflow' },

  // Prompts
  { name: 'prompts', description: 'Browse the prompt library', category: 'system' },

  // Theme
  { name: 'theme', args: '[name]', description: 'Switch theme or list available themes', category: 'system' },
  ```
- [ ] Update `categoryLabel` map:
  ```ts
  const CATEGORY_LABELS: Record<CommandCategory, string> = {
    session: 'Sessions',
    agent: 'Agents',
    model: 'Models',
    context: 'Context',
    file: 'Files',
    search: 'Search',
    git: 'Git',
    workspace: 'Workspace',
    'ai-workflow': 'AI Workflow',
    tool: 'Tools',
    system: 'System',
  };
  ```
- [ ] Keep all 15 existing commands. The new commands are additive.
- [ ] Update `helpText()` to use `CATEGORY_LABELS` and list all 40+ commands grouped by category.
- [ ] Update `autocomplete()` to handle multi-word commands like `/context add` (support subcommand completion).

**`packages/cli/src/commands/handlers/` — new directory:**

- [ ] `packages/cli/src/commands/handlers/session-handlers.ts` — handlers for `/new`, `/rename`, `/delete`, `/archive`, `/pin`, `/unpin`. All call `SessionStore` methods.
- [ ] `packages/cli/src/commands/handlers/context-handlers.ts` — handlers for `/context-add`, `/context-remove`, `/context-clear`, `/context-inspect`. Manage a context file list in Zustand store.
- [ ] `packages/cli/src/commands/handlers/git-handlers.ts` — handlers for `/status`, `/diff`, `/log`, `/commit`. Shell out to git via `ShellExecutor`.
- [ ] `packages/cli/src/commands/handlers/workspace-handlers.ts` — handlers for `/workspace-save`, `/workspace-load`, `/workspace-list`, `/workspace-delete`. Persist to `~/.config/helion/workspaces/<name>.json`.
- [ ] `packages/cli/src/commands/handlers/workflow-handlers.ts` — handlers for `/plan`, `/research`, `/build`, etc. Each constructs a system-primed user message and sends it through the agent.

**`packages/cli/src/commands/prompt-library.ts` — new file:**

- [ ] Prompt library: built-in templates stored in `packages/cli/src/commands/prompts/` as markdown files:
  ```ts
  export type PromptTemplate = {
    id: string;
    name: string;
    description: string;
    category: string;      // 'review', 'refactor', 'debug', 'explain', 'custom'
    template: string;      // Markdown body with {{target}} placeholders
    builtIn: boolean;      // true for shipped prompts, false for user-created
  };

  export function listPrompts(): PromptTemplate[];
  export function getPrompt(id: string): PromptTemplate | undefined;
  export function searchPrompts(query: string): PromptTemplate[];
  ```
- [ ] Built-in prompts ship as `.md` files:
  - `packages/cli/src/commands/prompts/code-review.md`
  - `packages/cli/src/commands/prompts/bug-report.md`
  - `packages/cli/src/commands/prompts/refactor-plan.md`
  - `packages/cli/src/commands/prompts/explain-code.md`
  - `packages/cli/src/commands/prompts/test-gen.md`
  - `packages/cli/src/commands/prompts/security-audit.md`
- [ ] User prompts stored in `~/.config/helion/prompts/*.md`. Custom prompts override built-ins with the same `id`.
- [ ] `/prompts` command lists all prompts with categories. Selecting one inserts the template text into the input box, with `{{target}}` placeholders highlighted.

**`packages/cli/src/state/context-store.ts` — new file:**

- [ ] Zustand store for context management (attached files, context size):
  ```ts
  export type ContextStore = {
    files: Array<{ path: string; size: number; addedAt: number }>;
    addFile: (path: string) => void;
    removeFile: (path: string) => void;
    clearFiles: () => void;
    totalTokens: number;  // estimated from file sizes
  };
  ```

**`packages/cli/src/state/workspace-store.ts` — new file:**

- [ ] Zustand store for workspace persistence:
  ```ts
  export type WorkspaceConfig = {
    name: string;
    layout: { sessionsWidth: number; contextWidth: number; sessions: PanelState; context: PanelState };
    model: string;
    providerId: string;
    theme: string;
    contextFiles: string[];
  };
  ```
- [ ] `saveWorkspace`, `loadWorkspace`, `listWorkspaces`, `deleteWorkspace` — persisted to `~/.config/helion/workspaces/<name>.json`.

**`packages/cli/test/slash-expanded.test.ts` — new file:**

- [ ] Test: `parseCommand('/context-add src/app.ts')` returns `{ name: 'context-add', args: 'src/app.ts' }`.
- [ ] Test: `findCommand('plan')` returns the AI workflow command.
- [ ] Test: `helpText()` includes all 11 category headers.
- [ ] Test: `findCommand('context-add')` returns the context handler.
- [ ] Test: `autocomplete('/con')` completes to `/context-`.
- [ ] Test: `/theme dracula` sets the theme in the registry.

**`packages/cli/test/prompt-library.test.ts` — new file:**

- [ ] Test: `listPrompts()` returns all built-in prompts.
- [ ] Test: `searchPrompts('review')` returns the code-review prompt.
- [ ] Test: user prompt files in `~/.config/helion/prompts/` are loaded and merged.

**Acceptance:** `/help` shows 40+ commands in 11 categories. `/context-add src/app.ts` adds a file to the context. `/workspace-save my-layout` persists the current layout and theme. `/prompts` lists the prompt library. `/plan src/` sends an AI workflow message. All new commands appear in the `Ctrl+P` command palette.

---

### 8.8 — Workflow automation (Days 15–16)

Named workflows: `review-pr`, `ship-feature`, `bugfix`. User-defined sequences of slash commands or prompts.

**`packages/cli/src/commands/workflow.ts` — new file:**

- [ ] Workflow engine:
  ```ts
  export type WorkflowStep = {
    action: 'command' | 'prompt' | 'agent';
    value: string;    // e.g. '/diff' or 'Review the changes in {{target}}'
    waitFor?: 'tool_result' | 'message_end' | 'permission'; // wait condition before next step
  };

  export type Workflow = {
    name: string;
    description: string;
    steps: WorkflowStep[];
  };

  export const BUILT_IN_WORKFLOWS: ReadonlyArray<Workflow> = [
    {
      name: 'review-pr',
      description: 'Review the current git diff and provide feedback',
      steps: [
        { action: 'command', value: '/git diff' },
        { action: 'prompt', value: 'Review the above diff for bugs, style issues, and security concerns. Be specific.' },
      ],
    },
    {
      name: 'ship-feature',
      description: 'Full feature shipping workflow: review, test, commit',
      steps: [
        { action: 'command', value: '/git status' },
        { action: 'prompt', value: 'Review the current changes and write comprehensive tests for them' },
        { action: 'command', value: '/git diff', waitFor: 'message_end' },
        { action: 'prompt', value: 'If tests look good, summarize what was changed for the commit message' },
      ],
    },
    {
      name: 'bugfix',
      description: 'Debug a bug: reproduce, diagnose, fix, test',
      steps: [
        { action: 'prompt', value: 'I need to fix a bug. Let me describe it: {{target}}' },
        { action: 'prompt', value: 'Based on the investigation above, implement the fix' },
        { action: 'command', value: '/git diff', waitFor: 'message_end' },
      ],
    },
  ];
  ```

- [ ] `/workflow create` — interactive prompt to define a new workflow. Saves to `~/.config/helion/workflows/<name>.json`.
- [ ] `/workflow list` — lists all built-in and custom workflows.
- [ ] `/workflow run <name>` — executes a workflow step by step. Each step sends a message or slash command to the agent. Steps with `waitFor` pause until the condition is met before proceeding.
- [ ] User workflows: `~/.config/helion/workflows/*.json`. Same format as `Workflow` type.

**`packages/cli/src/commands/handlers/workflow-handlers.ts` — new file:**

- [ ] `handleWorkflowCreate()` — prompts user for name, description, and step definitions interactively.
- [ ] `handleWorkflowList()` — lists built-in + user workflows.
- [ ] `handleWorkflowRun(name: string, target?: string)` — loads the workflow, replaces `{{target}}` with the target argument, and executes steps sequentially.

**`packages/cli/test/workflow.test.ts` — new file:**

- [ ] Test: `BUILT_IN_WORKFLOWS` has 3 entries.
- [ ] Test: `/workflow run review-pr` sends the correct command and prompt.
- [ ] Test: `{{target}}` in step values is replaced with the target argument.
- [ ] Test: custom workflow saved and loaded from `~/.config/helion/workflows/`.

**Acceptance:** `/workflow list` shows `review-pr`, `ship-feature`, and `bugfix`. `/workflow run review-pr` sends `/git diff` then a review prompt. `/workflow create my-flow` prompts for steps and saves the workflow. Custom workflows persist across restarts.

---

### 8.9 — Polish, performance, tests, and demo (Days 16–18)

Final phase: verify render budget, add integration tests, smoke test all interactions, record demo.

**Performance — render budget:**

- [ ] `packages/cli/test/perf/render-budget.test.tsx` — test that `MessageStream` with 100 messages renders within 16ms (Ink):
  ```ts
  // Use ink-testing-library to measure render time.
  // Generate 100 DisplayMessages of various kinds.
  // Assert that the final render completes within 16ms.
  // If Ink's testing library doesn't support timing, use a manual rAF measurement.
  ```
- [ ] Profile `applyEvent` reducer: ensure `text_delta` updates to a 1000-message stream don't cause excessive re-renders. Add `useMemo` / `React.memo` to `MessageStream`, `ToolCallView`, `StatusBar`.
- [ ] Virtualize long message lists: when `messages.length > 200`, only render the last 200 messages, with a "scroll up for older messages" indicator. Add a `maxVisible` prop to `MessageStream`.

**Integration tests — 100+ keyboard interactions:**

- [ ] `packages/cli/test/integration/keybindings.test.ts` — test all 10 global keybindings:
  - `Ctrl+P` opens command palette
  - `Ctrl+K` opens global search
  - `Ctrl+N` starts new session
  - `Ctrl+B` toggles sessions panel
  - `Ctrl+]` toggles context panel
  - `Ctrl+L` clears messages
  - `Ctrl+M` opens model switcher
  - `Ctrl+F` searches conversation
  - `Alt+Left` goes to previous session
  - `Alt+Right` goes to next session
- [ ] `packages/cli/test/integration/slash-commands.test.ts` — test all 40+ slash commands at the handler level (not full agent integration):
  - Each command handler receives correct args and produces the correct side effect.
  - Unknown commands produce an error message.
  - Autocomplete works for all commands.
- [ ] `packages/cli/test/integration/theme-switching.test.ts` — test that `/theme dracula` changes the theme and persists.
- [ ] `packages/cli/test/integration/command-palette.test.tsx` — test palette filtering, selection, and dismissal.
- [ ] `packages/cli/test/integration/global-search.test.tsx` — test search across sessions, commands, and files.
- [ ] `packages/cli/test/integration/sessions-panel.test.tsx` — test session list, pin, search, navigation.
- [ ] `packages/cli/test/integration/context-panel.test.tsx` — test context panel rendering, section collapse, file listing.

**Visual smoke test:**

- [ ] Run `helion chat` with a real provider. Verify:
  1. Three-panel layout renders correctly.
  2. Footer shows `model | tokens | status | shortcuts`.
  3. `Ctrl+P` opens command palette, `Escape` closes it.
  4. `Ctrl+K` opens global search, type to filter, `Escape` closes.
  5. `Ctrl+B` toggles sessions panel. `/pin`, `/rename`, `/new` work in the panel.
  6. `Ctrl+]` toggles context panel. Sections expand/collapse.
   7. `/theme dracula` changes colors. `/theme helion-dark` changes back.
  8. `/workspace-save test` persists layout. `/workspace-load test` restores it.
  9. `/workflow run review-pr` sends the expected sequence.
  10. `/context-add src/index.ts` adds file to context list.
  11. `/plan src/` sends a planning prompt.
  12. All 10 global keybindings work.
  13. `/help` shows all 40+ commands in 11 categories.
  14. Streaming markdown renders without flicker.
  15. Permission prompts appear and resolve correctly.

**Demo recording:**

- [ ] Record a 4–5 minute screencast (using `asciinema` or terminal recorder) demonstrating:
  - Starting `helion chat`
  - The three-panel layout
  - Switching themes
  - Command palette (`Ctrl+P`)
  - Global search (`Ctrl+K`)
  - Session management (pin, rename, switch)
  - Context panel
  - `/workflow run review-pr`
  - `/theme` switching
  - Keyboard navigation
  - Footer always visible

**No regression in eval pass rates:**

- [ ] `bun run evals` — all existing eval cases still pass.
- [ ] `bun test` — all existing + new tests pass.
- [ ] `bun run typecheck` — clean.
- [ ] `bun run check` — clean (Biome lint + format).

---

## Files Created

```
packages/ui/src/theme/
├── index.ts                          # Re-exports theme registry and types
├── registry.ts                       # Theme registry (createThemeRegistry, getTheme, setTheme, listThemes)
├── helion-dark.ts                  # Helion Dark theme (current default, formalized)
├── blackbox-dark.ts                  # Blackbox Dark theme
├── dracula.ts                        # Dracula theme
├── nord.ts                           # Nord theme
└── tokyo-night.ts                    # Tokyo Night theme

packages/ui/src/tokens.ts             # Updated: added panels, spacing token groups
packages/ui/src/index.ts              # Updated: export theme/* and registry

packages/cli/src/components/
├── command-palette.tsx                # Ctrl+P command palette overlay
├── global-search.tsx                  # Ctrl+K global search overlay
├── agent-badge.tsx                    # Inline agent status indicator
├── footer.tsx                        # Always-visible footer bar
├── panels/
│   ├── sessions-panel.tsx             # Left panel: sessions with search/pin/nav
│   ├── context-panel.tsx             # Right panel: model/tokens/tools/files
│   └── context-section.tsx           # Reusable collapsible section component
├── layout.tsx                        # Three-panel layout with collapse/toggle/resize
├── message-stream.tsx                 # Updated: virtualization, maxVisible
├── tool-call.tsx                      # Updated: streamlined inline display
├── status-bar.tsx                     # Kept for backward compat; Footer replaces it in layout
└── permission-prompt.tsx             # Unchanged

packages/cli/src/keybindings/
├── keybindings.ts                    # Central keybinding registry (KEYBINDINGS array)
└── use-keybindings.ts                # Hook wiring keybindings into Ink's useInput

packages/cli/src/state/
├── store.ts                          # Updated: add overlay, searchQuery, planMode fields
├── layout-store.ts                   # Layout state (panel widths, collapsed/expanded)
├── context-store.ts                  # Context files state (add/remove/clear)
└── workspace-store.ts                # Workspace config state (save/load/list/delete)

packages/cli/src/search/
├── fuzzy.ts                          # Simple fuzzy matcher (subsequence scoring)
└── index.ts                          # Search aggregator (sessions, files, commands, prompts)

packages/cli/src/commands/
├── slash.ts                          # Updated: 40+ commands in 11 categories
├── palette-items.ts                   # Build PaletteItem[] from commands + actions
├── prompt-library.ts                  # Prompt template registry (list, get, search)
├── workflow.ts                        # Workflow engine (built-in workflows, run, create)
├── handlers/
│   ├── session-handlers.ts            # /new, /rename, /delete, /archive, /pin, /unpin
│   ├── context-handlers.ts           # /context-add, /context-remove, /context-clear, /context-inspect
│   ├── git-handlers.ts               # /status, /diff, /log, /commit
│   ├── workspace-handlers.ts         # /workspace-save, /workspace-load, /workspace-list, /workspace-delete
│   └── workflow-handlers.ts          # /workflow create, /workflow list, /workflow run
├── prompts/
│   ├── code-review.md
│   ├── bug-report.md
│   ├── refactor-plan.md
│   ├── explain-code.md
│   ├── test-gen.md
│   └── security-audit.md
└── chat.tsx                           # Updated: ThreePanelLayout, keybindings, overlays

packages/cli/src/commands/chat.tsx     # Updated: integrate ThreePanelLayout, Footer, overlays

packages/cli/test/
├── theme-registry.test.ts             # Theme registry unit tests
├── layout-store.test.ts               # Layout state unit tests
├── keybindings.test.ts                # Keybinding registry tests
├── command-palette.test.tsx           # Palette rendering and filtering tests
├── global-search.test.tsx             # SearchOverlay rendering and search tests
├── fuzzy.test.ts                      # Fuzzy matcher unit tests
├── sessions-panel.test.tsx            # Sessions panel rendering and keyboard tests
├── context-panel.test.tsx             # Context panel rendering tests
├── agent-badge.test.tsx               # Agent badge rendering tests
├── slash-expanded.test.ts            # Expanded slash command registry tests
├── prompt-library.test.ts            # Prompt library tests
├── workflow.test.ts                   # Workflow engine tests
├── perf/
│   └── render-budget.test.tsx         # 16ms render budget test
└── integration/
    ├── keybindings.test.ts            # All 10 global keybindings
    ├── slash-commands.test.ts         # All 40+ slash commands
    ├── theme-switching.test.ts        # Theme persistence and switching
    ├── command-palette.test.tsx        # Palette integration
    ├── global-search.test.tsx          # Search integration
    ├── sessions-panel.test.tsx         # Sessions integration
    └── context-panel.test.tsx          # Context panel integration
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Ink's React reconciler chokes on 3-panel layout with rapid state updates | Aggressive `useMemo` and `React.memo` on all panel components. Virtualize message list (`maxVisible` prop). Profile with 1000-message streams before merging. |
| `useInput` conflicts with terminal multiplexers (tmux, screen) | Document that `tmux` users may need `set -g mouse on` and `bind Escape send-keys Alt+Left`. Add `keybindingOverrides` in `~/.config/helion/keybindings.json` for custom key maps. |
| Fuzzy search over project files is slow on large monorepos | Debounce file globbing (150ms). Cache `glob` results for 5s. Cap results at 50. Fall back to prefix match if project > 10k files. |
| Three-panel layout exceeds terminal width on narrow terminals | Hide right panel (context) when terminal < 100 cols. Hide left panel (sessions) when terminal < 70 cols. Show only chat + footer < 50 cols. Document minimum width. |
| Theme registry persistence fails on read-only `~/.config` | Fall back to in-memory theme selection. Log a warning. Don't crash. |
| `/workflow run` steps that require tool results (e.g. `/git diff`) may time out or fail | `waitFor: 'message_end'` means "wait for agent's next `message_end` event before proceeding." If agent errors, show error and halt workflow. Don't auto-retry. |
| Expanding slash commands from 15 to 40+ breaks existing `autocomplete` behavior | `autocomplete()` now uses prefix filtering with subcommand support (`/context-` completes to `/context-add`, `/context-remove`, etc.). Test all existing commands still autocomplete. |
| `Ctrl+P` conflicts with some terminal emulators' paste behavior | On terminals where `Ctrl+P` is intercepted, document `Ctrl+Shift+P` as an alternative (configurable in `keybindings.json`). Also support `:` prefix (like Vim command mode) as a fallback. |
| Breaking change: `StatusBar` replaced by `Footer` may break tests | Keep `StatusBar` export as a thin wrapper around `Footer` for one release cycle with a deprecation comment. Remove in next major. |
| `packages/ui/theme.ts` currently uses raw ANSI codes; the new `HelionTheme` uses hex colors needing `rgb()` rendering | `picocolors` supports `rgb(R, G, B, text)` for truecolor terminals. Fall back to nearest ANSI 256-color on terminals without truecolor. Test in tmux, Windows Terminal, and macOS Terminal. |

---

## Definition of Done (this phase)

- [ ] `helion chat` shows a three-panel layout (Sessions | Chat | Context)
- [ ] `Ctrl+B` toggles the sessions panel; `Ctrl+]` toggles the context panel
- [ ] `Ctrl+P` opens the command palette with all 40+ slash commands and actions
- [ ] `Ctrl+K` opens global fuzzy search across sessions, files, commands, prompts
- [ ] `Ctrl+N` starts a new session
- [ ] `Ctrl+L` clears the chat area
- [ ] `Ctrl+M` opens model switcher
- [ ] `Alt+Left`/`Alt+Right` navigates between sessions
- [ ] Footer always displays `model | tokens | status | Ctrl+P Commands | Ctrl+K Search`
- [ ] Sessions panel supports search, pin, rename, archive, keyboard navigation (`j`/`k`, `Enter`, `p`, `d`)
- [ ] Context panel shows model, tokens, tool status, attached files — collapsed sections expand on `Enter`
- [ ] All 5 themes (`helion-dark`, `blackbox-dark`, `dracula`, `nord`, `tokyo-night`) render correctly
- [ ] `/theme` command switches themes and persists the choice
- [ ] `/workspace-save`, `/workspace-load`, `/workspace-list`, `/workspace-delete` work
- [ ] `/context-add`, `/context-remove`, `/context-clear`, `/context-inspect` work
- [ ] `/workflow create`, `/workflow list`, `/workflow run` work with built-in workflows
- [ ] `/prompts` shows the prompt library
- [ ] AI workflow commands (`/plan`, `/review`, `/debug`, etc.) send appropriate prompts
- [ ] Agent status badge shows inline (idle/running/waiting/complete/failed)
- [ ] Tool activity shows streamlined inline status (not expanded by default)
- [ ] 16ms p95 render budget maintained for streaming with 200+ messages
- [ ] All 10 global keybindings work; overlay modal suppresses other keybindings
- [ ] All 40+ slash commands appear in `/help` grouped by category
- [ ] All 100+ keyboard interactions covered by tests
- [ ] No regression in eval pass rates (`bun run evals` clean)
- [ ] `bun test`, `bun run typecheck`, `bun run check` all clean
- [ ] Recorded demo (4–5 min screencast) demonstrating all major features