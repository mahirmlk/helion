# Helion TUI redesign and command repair

**Implementation brief for the coding agent**  ·  18 December 2026  ·  Windows Terminal first, portable across terminals

**First milestone** — From a fresh launch with no provider, type `/`, scroll through every command, open `/help`, close it, run `/status` and create a session from the palette. The process must stay alive, the cursor must stay visible and no provider call or Git staging may occur. Use an isolated test workspace with Git session branches disabled. Pass this before polishing the home screen.

**Deliverable** — Repair the existing TypeScript, React and Ink terminal UI. Keep the existing agent, session, permission and rendering infrastructure. Leave the Tauri desktop, landing page and headless CLI behavior outside this change. Do not start a second TUI implementation. The visuals below are targets. The fixtures contain invented data and cannot establish product readiness.

[Welcome and eight more views](Helion_TUI.html) · [Terminal lion mask](lion.mjs) · [Command test sheet](COMMAND_QA.csv) · [Original artwork](Helion-Transparent.png)

![Welcome screen. A copper lion sits to the left of the workspace and recent sessions. One prompt stays below.](Helion_Welcome.png)

## 1. Establish the baseline

I inspected [mahirmlk/helion at 5eb1bb6](https://github.com/mahirmlk/helion/tree/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116) on `update/rc-integration`. The GitHub comparison put that snapshot 68 commits ahead of the inspected `main`, with the older `feat/tui-backend` history included. The screenshot shows a local session branch and no commit hash. **Record the user's actual HEAD and compare the files below before applying line-specific changes.** Treat the pin as evidence, not a request to switch the user's branch.

I ran the unmodified slash registry and an isolated copy of the slash candidate function under Node 24.24.0. All 49 names and 13 aliases resolved through `parseCommand` and `findCommand`. The candidate results below are observed. Key routing, run behavior and terminal clipping are assessed from source. I did not run Helion in the user's Windows Terminal, make a model call or run the repository's full test suite. The screenshot alone cannot distinguish a hidden menu from missing keystrokes.

### Reproduce in a disposable checkout

Use PowerShell at the repository root. Record versions and local changes first. Respect the repository's pinned toolchain and lockfile. Never reset, stash, clean or change branches under the user's working session.

```powershell
Set-Location "$HOME\Documents\Projects\Helion"
git status --short --branch
git rev-parse HEAD
node --version
bun --version
bun run dev:cli
```

That last line reproduces the screenshot. Default chat can create or switch a session branch and write session records. For the controlled second pass use a clean fixture checkout with test configuration, no credentials, no live MCP processes and no valuable files. In that checkout, install with `bun install --frozen-lockfile` if required, then run the exact entry point without the package runner's echoed line.

```powershell
node --import tsx packages/cli/src/bin/helion.ts chat --no-git-branches
```

Use one interactive instance per workspace. Repeat with a fake provider and a temporary initialized Git repository with branches enabled. Check both startup and in-app session changes. After the source build passes, repeat with the built CLI. Keep those logs separate. A package runner banner, an external Node warning and app-owned diagnostics have different owners.

### Compare the two screenshots

| Observation | Decision for Helion |
|---|---|
| The reference puts identity, model and useful next actions into one bounded area. The prompt has a stable relationship to status. | Use one contiguous welcome frame. Put the lion and live model on the left, workspace and recent work on the right, then one prompt directly below. |
| The reference reserves many empty rows for unavailable services, a long tip and an update announcement. | Empty sections collapse. Keep one actionable warning when needed. Do not advertise LSP, shell prefixes, update commands or provider shortcuts borrowed from another product. |
| Current Helion has a fractured gray wordmark on a red gradient, a dim example with a block after it, and large vertical gaps. | Replace the shadowed lettering with a transparent foreground glyph. The cursor goes at the first editable cell. Use one stable placeholder, no timed rotation. |
| A long generated branch wraps under its label. Multiple rows say “Untitled session”. The footer combines “none”, a zero, idle and several long shortcuts. | Keep branch suffixes, use meaningful session labels and show a real next step for missing configuration. Move secondary metadata into status and help. |
| The same terminal appears in both images. The red background varies from bright to dark across a row. | Respect the user's terminal background. Test both gradient and solid profiles. The app controls glyphs, spacing, emphasis and color. The terminal controls the font and line height. |

## 2. What to fix in the repository

Paths here are relative to `packages/cli/src/` unless qualified. The launch path is [root package script](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/package.json#L42) → [bin/helion.ts](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/bin/helion.ts#L35-L84) → [program.ts](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/program.ts#L20-L46) → [commands/chat-runtime.ts](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat-runtime.ts#L45-L60) → [ChatApp](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L282). The visible input component paints state. The parent owns keyboard routing and submission. Editing the welcome component alone cannot repair commands.

### P0 · Make actions reliable and reversible

| Source evidence at the pin | Required change and proof |
|---|---|
| [Inline candidates](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L133-L186) take the first 14 canonical prefixes. [Registry helpers](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/slash.ts#L205-L233) understand aliases. [Enter](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L734-L759) compares the raw token with the selected canonical name. | Unify these paths. `/n`, `/m` and `/HELP` can currently complete instead of dispatching on first Enter. `/ca` has no inline candidate even though the parser resolves it. Test exact, alias, mixed-case and unambiguous partial input. |
| [The menu is a sibling after the layout](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2217-L2227). [Layout](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/layout.tsx#L35-L76) includes the footer and uses a minimum height. [MessageStream](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/message-stream.tsx#L60-L87) and [autocomplete](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2270-L2295) separately estimate available rows. | Allocate rows once. Mount suggestions immediately above the one composer. A viewport can clip or scroll the menu even when matching works. Prove visibility with the final rendered grid at 80×18 and 60×12. |
| [Palette](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2024-L2050) creates a second New Session action calling `exitApp()`. [The actual shortcut](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L596-L605) runs `new`. | Remove the duplicate. Every entry points to one action ID. Spy on exit, session creation and journal rebinding. One activation must create exactly one session and zero exits. |
| [Palette and global search](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2170-L2195) pass empty arguments. [Git commit](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1332-L1351) supplies a fallback message. [gitCommit](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/lib/git.ts#L194-L199) stages all changes. | Never dispatch on highlight. Collect required arguments, show scope including untracked files and the existing index, then require explicit confirmation. Cancel or a changed preview must cause zero staging or committing. Cover every entry point, including workflows. |
| [readInput](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L844-L848) clears before validation. [Store input writes](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/state/store.ts#L259-L267) reset selection but leave completion mode. History and some edits bypass synchronization. [Submission](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L904-L945) acquires its lock before awaited context work, with [cleanup](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L974-L998) starting later. | Derive suggestions from the latest editor state. Clear only on acceptance. Enclose preparation, construction, streaming and cleanup in one error boundary with `finally`. Inject a rejected context read, verify the next submit works, and never clear a newer draft. |
| [Runtime](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat-runtime.ts#L87-L150) binds a Git branch and mutation journal at launch. [Journal](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/lib/session-journal.ts#L11-L25) captures the ID. [In-app resume/new](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1552-L1595) resets store state. | Audit journal, branch, provider, attachment, queue and display identity as one transaction. No equivalent rebind appears in those handlers. Treat cross-session writes as a risk to test. Block mutation until a switch is consistent. |
| [The composer looks disabled during a run](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2124-L2129), yet [the input listener](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L827-L835) still accepts text and [submission](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L904-L932) queues it. | Use distinct editable, queue, blocked and modal states. During work show “Queue a follow-up…” with a live cursor, queue count and stop binding. During a decision only its owner reads keys. |

### P1 · Repair the remaining mismatches

| Evidence | Implementation direction |
|---|---|
| [WelcomePanel](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/welcome-panel.tsx#L31-L123) caps width at 84, uses a fixed 38-cell column, rotates placeholders and hardcodes “Memory Ready”. [Logo](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/welcome-panel.tsx#L149-L216) assumes a dark background. [ChatApp](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L319-L325) also tries to set/reset terminal background through OSC. | Remove the timed example, fake health and shadow cells. Stop changing global terminal background by default. Use the live center-pane width. Remove idle timers from Home. |
| [InputBox](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/input-box.tsx#L22-L79) uses full terminal columns and code points. The placeholder is printed before the cursor. [Footer](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/footer.tsx#L24-L45) budgets with string lengths and omits queue text from the initial estimate. | Use one cell-width function and the allocated pane dimensions. Reserve the cursor, queue count, clipping marks and gaps before fitting content. |
| [CLI theme adapter](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/ui/src/theme/cli-adapter.ts#L50-L79) returns picocolors string formatters. Several Ink components pass `theme.textPrimary('')` or similar as a color. | Supply valid Ink colors through a typed palette. Keep ANSI string formatting for ordinary CLI output. Test every theme with and without color. Do not pass formatted empty strings as color values. |
| [Session list](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/sessions-panel.tsx#L13-L45) renders rows. [Runtime](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat-runtime.ts#L110-L150) creates placeholder records and snapshots five sessions. [Docs](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/docs/cli/tui.md#L20-L26) promise richer interaction. | Add focus, live refresh, paging and resume. Support rename and pin through the same command handlers. Only expose archive or deletion if implemented, confirmed, persisted and tested. Remove unsupported promises from docs. |
| [Ctrl+F and Ctrl+K](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L499-L506) share [a search view fed sessions and commands](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L2180-L2195). Ctrl+O currently prints a hint. | Give Ctrl+F transcript matches with next/previous and scroll restoration. Ctrl+K searches sessions and actions. Ctrl+O opens the real model picker. Label Ctrl+W “Layouts” for saved panel widths. |
| [Provider construction](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/bin/helion.ts#L38-L67) can return null. [Startup](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat-runtime.ts#L145-L150) writes `none`. [Dispatch](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L904-L932) handles commands before checking the provider. | A missing provider can explain chat failures. It does not explain local `/help` failing. Return redacted failure categories. Keep local actions usable. If configuration is invalid and startup must fail, display a precise recovery path and preserve the nonzero exit. |
| [Model listing](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1660-L1673) marks the first slot. [The cycle](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/state/store.ts#L284-L295) starts from an empty collection. [buildModelCycle](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/lib/models-config.ts#L222-L238) includes provider identity. | Populate the cycle on boot and explicit reload. Compare live provider ID and model, not position. Verify same-named models on two providers, selection rollback and whether the actual turn uses the chosen provider. |
| [Custom loader](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/lib/commands-loader.ts#L72-L129) has a partial collision set. [Custom expansion](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1073-L1105) resubmits text. [Workflow](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1974-L2008) has another dispatch path. | Build a shared index including aliases with source and trust metadata. Keep discovery free of side effects. Treat expanded prompt content as data. Only declared workflow command steps can dispatch, through the same validation and confirmation path. |
| [Review and plan](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1871-L1895) put a diff snippet into an info message and submit a generic review request, or ask for a plan in prose. [Turn construction](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L942-L977) passes explicit model messages and a plan flag. | Verify the actual fake-provider payload. Pass bounded diff content and selected target explicitly. Enforce planning in runtime policy when advertised. A local message or mode label is insufficient evidence. |

## 3. Screen design and typography

**A quiet workspace with a warm lion.** One reading path from project to recent work to the prompt. Use the reference's two-column welcome layout, a conversation-first reading order in chat, and short tool summaries with inspectable output. No nested decorative cards, imitation window chrome, fake metrics or permanent sidebars.

### Welcome

At 112×28, using zero-based coordinates, draw the outer frame from x=2 to 109, y=1 to 21. Break the top rule for `Helion` and the actual version. Divider at x=36. Center the 26×13 lion on rows 3–15. Show the live model and provider on rows 17–18. Right content starts at x=40. Use rows 3–7 for a greeting, workspace, branch and supported counts. Row 9 separates the most recent three nonempty sessions. Prompt on row 23, rule on 24 and status on 26. Reserve the final column for terminals that auto-wrap. All coordinates are for the reference fixture only.

- First launch with no recent work replaces the list with two or three real actions, such as `/models`, `/help` and `@`. Explain that saved sessions will appear here. Do not leave three blank slots.
- For a returning user, prefer manually set titles. Otherwise use a short local, sanitized label from existing metadata, or “Session · <date> · <short ID>”. Never send prompts to a model to title the home screen. Exclude current and empty placeholder records before limiting. Do not delete old records. Use a label per row and a right-aligned time. A missing branch removes its subline.
- Start in the composer. Ctrl+B opens the focused browser. Only show a selected session there. Enter on Home submits the draft, never an incidental session. An overlay should restore the previous screen and cursor exactly.
- For a long branch, retain the distinctive suffix, for example `helion/session-…kq64l6uy`. Show the full value in status. Entire rows disappear when metadata is missing. Distinguish a detached HEAD from a non-Git directory.
- Show “No provider” and a recovery route when necessary. Keep the user's prompt editable. Offer `/models` and `/doctor`. `helion connect` is a shell command. A palette action to reload configuration must invalidate the cached config, rebuild slots, verify a provider and require a new explicit Send. Until implemented, instruct the user to save their draft and restart. Do not offer a dead reload control.
- Never hide a meaningful project trust message. In interactive mode summarize it in one line, with the full sanitized detail reachable from diagnostics. Keep the project key and endpoint restrictions intact. Preserve warnings on stderr in noninteractive use. Handle Node's SQLite warning through supported toolchain testing and documented startup behavior. Do not disable all process warnings or erase shell scrollback.

### One responsive layout calculation

Use the **usable center width** after sidebars, gutters and borders, plus the available terminal rows. A shared layout function feeds the welcome view, stream, menus, approval UI, editor and footer. Trigger recalculation on resize, panel animation and modal changes.

| Usable size | Composition |
|---|---|
| ≥100 columns and ≥26 rows | Full logo, one thin frame, two columns. At 26 rows collapse a gutter and a metadata row. At widths above 132 cells cap the welcome block, align prompt and footer with it, and keep chat free to use extra width. |
| 72–99 columns, or 18–25 rows | One header with name, version and model, one short workspace row, up to three one-line sessions, prompt and status. No graphic. Sidebars become focused replacement views if needed. |
| 40–71 columns, or 10–17 rows | Plain brand, essential state, single-column content, up to three visible suggestions. Replace rather than overlap the transcript when rows are scarce. |
| Below 40 columns or 10 rows | Keep a one-line editor and the active action when feasible. For an unreadable permission or diff request, pause with resize and deny options. Never hide a decision behind a clipped prompt. |
| Non-TTY or accessibility mode | No unsolicited raw-mode UI, global terminal changes, animations or cursor controls. Preserve existing headless contracts. Provide plain text labels and explicit choice numbers for an accessible interactive alternative. |

Apply the most restrictive dimension first. Reserve rows for decisions or editor, status, borders, then menu, then content. If space is insufficient, remove decoration, metadata and the logo in that order. Recompute until the entire active surface fits. No hard minimum taller than the terminal. Use one mounted editor for Home and chat. When an empty-session slash menu opens, substitute a compact project header for the lion while keeping the prompt on the same row. Reserve one spare row if the active Ink renderer needs it.

### Lion asset

Use the supplied [white transparent master](Helion-Transparent.png) as the brand source. [lion.mjs](lion.mjs) holds the 26×13 cell mask, corrected around the eye and muzzle for legibility. For implementation, copy the constant data to `packages/cli/src/components/brand/lion.ts` and create a memoized `LionMark`. Ship static strings so startup does not decode images, read the asset from disk or require terminal image protocols. The mask below makes this document usable on its own.

```ts
export const lionRows = [
  '         ▄████▄▄',
  '        █▀  ▄▄█████▄▄',
  '    ▄▄███▄████████  ▀██▄▄',
  '  ▄██████████▀█████████▀',
  ' ██████████▀ ▄███████████',
  '█████████▀ ▄█████████████',
  '███████▀ ▄███████▀▀▀▀▀▀▀',
  '██████▀ ▄██████▀',
  ' █████  ██████',
  '  ▀███  █████',
  '    ▀▀▄ ▀███▀',
  '          ▀█',
  '            ▀',
].map(row => row.padEnd(26, ' '))
```

Each half-block maps two vertical pixels to a single terminal cell. Render one Ink Text row per line using a stable index, no background and no bold. Use the supplied pale-gold to copper ramp for a known dark truecolor profile. Prefer a single high-contrast foreground on unknown or image backgrounds. If any of `▀▄█` is missing, double width or visibly separated, or if the user requests plain mode, use `Helion`. Provide a persistent “Logo · Auto / Text / Off” preference. Always retain the product name. No animation. The lion disappears on the first real turn.

### Type and color

Recommend **Cascadia Mono Regular at 12–14 pt** as an optional Windows Terminal starting point. JetBrains Mono or the user's normal system monospace is fine. Start with normal line spacing, no artificial bold for the whole profile and no ligature-dependent symbols. The application must not change the terminal profile. A solid dark profile most closely matches the visual reference. The original warm gradient is supported by the alternate preview. Preview fixtures approximate a 1:2 cell.

| Role | Dark profile | Use |
|---|---|---|
| Primary | `#F2F1ED` | Input, answers, active title. Bold for one level of hierarchy only. |
| Secondary / muted | `#B8BEC9` / `#99A4B4` | Placeholder, labels, elapsed time. Avoid stacking ANSI dim on muted text. |
| Accent / selection | `#FFB175` / `#322820` | Prompt, selected action, focused header. Pair with a visible pointer. |
| Success / failure | `#89D6B7` / `#FF9387` | Pair with explicit state or result. Never depend on color alone. |
| Rule / example canvas | `#505865` / `#111316` | Rules are decorative. The canvas is the preview background, not a terminal override. |

Preserve existing themes. Add typed Ink tokens alongside the CLI adapter and resolve them once per theme change. For ANSI-16 use terminal foreground, yellow, green, red and inverse selection with a pointer. For `NO_COLOR` suppress styling. Offer a separate ASCII mode for glyph fallback. Light terminals need dark text or inherited foreground. Validate essential text at 4.5:1 or better on defined solid profiles. Do not claim a contrast guarantee on arbitrary wallpaper.

Use grapheme boundaries for navigation and deletion, terminal display cells for placement and slicing. Convert explicitly to and from the store's code-point indexes or migrate the whole editor contract together. Never slice an ANSI escape, combining mark, wide glyph or emoji sequence. Test a Devanagari filename, Chinese branch name, combining accent, emoji, Windows paths with spaces and a 300-cell prompt. While empty, render the caret **before** the example. Keep only one visible cursor. Long input horizontally scrolls inside the available pane.

## 4. Command and keyboard contract

![Five results above the composer with an explicit Enter action.](Helion_Commands.png)

### One action per key

Create one focus owner at the root. Existing Ink listeners should be gated by the same focus value or replaced with callbacks from this controller. Processing order is permission → plan decision → modal or picker → focused panel → completion → composer → unhandled global action. Treat interruption as an explicit route for each owner. Never let a consumed Enter flow through to a newly mounted view. Read the current store snapshot at event time. Do not let stale hook closures select another session or action.

| Input | Proposed behavior |
|---|---|
| `/` at start of a draft | Open a searchable, scrollable list. Show 5–7 rows when there is space, fewer on short terminals. Show index and count. Preserve every result. A lone slash plus Enter cannot call the model or implicitly choose a destructive action. |
| Typed exact name or alias | Case-insensitive identity match wins unless the user explicitly moved to a different row. Enter executes a valid safe action exactly once, opens required arguments, or asks for confirmation. Match `/model` ahead of `/models`. `/n` starts one new session. |
| Partial name, e.g. `/re` | Show matching commands in deterministic order. Enter fills the selected token and stays in the editor. Tab always completes without execution. Show “Enter Fill”, “Enter Run”, “Enter Choose” or “Enter Review” according to the next state. |
| Up / Down, PgUp / PgDn | Move the highlighted row or page in the visible order. Keep it in view. Outside the list, preserve existing history and transcript controls. No history movement under a modal. |
| Space or arguments | End name matching. Preserve the remainder, including spaces and quoted paths. Required missing arguments get a field or picker with an example. Optional arguments show the actual default. |
| Escape | Close one layer, preserve draft and cursor. With no layer, recover the newest queued prompt before interrupting work. Protect a nonempty current draft from replacement. Ctrl+C is the explicit stop path during work. |
| Unknown command | Show “Unknown command /hepl. Try /help.” Keep input editable and offer a suggestion. Never silently submit a slash attempt as a model prompt. Support a documented literal escape such as `//` for a prompt beginning with `/`. |
| `@` | Offer agent and file candidates with origin, scoped path and preview. Insert a quoted path when required. Completion edits text. Enter on a selected mention never sends the rest of the draft by accident. |
| Paste, history, delete, word edit, queue recovery | Recompute from the same latest draft. Treat bracketed paste as data only. Strip terminal control sequences. Never auto-submit pasted newlines or treat them as approvals. |
| Ctrl+P / Ctrl+K | Palette and global search resolve the same canonical ID as slash input. Preserve the underlying draft on cancel. Only distinct actions appear, in the same order they will be traversed. |
| Empty editor + `?` | Searchable help with commands, aliases, usage, effective shortcuts and availability. Inside a draft, insert the character normally. |

**Observed parser probes** — `/` yielded 14 rows ending at `/models`. `/m` yielded model, models and mcp. `/n` yielded new. `/q`, `/ca` and `/ws-load` yielded no inline rows, yet the registry mapped them to exit, context-add and workspace-load. `/HELP` matched a lowercase candidate. Those are different failure modes. Aliases with no menu can still reach the parser on Enter. Recheck raw keys before attributing every symptom to this mismatch.

### Implementation outline

1. Keep `commands/slash.ts` authoritative for built-ins. Add structured argument requirements, availability, action kind, safety checks and a canonical handler ID. Replace duplicate built-in lists with generated indexes. Preserve aliases, case behavior and usage. Validate handlers exhaustively at compile time and in tests.
2. Build a workspace-scoped index of trusted metadata for custom commands, plugins and skills. Normalize collisions with built-ins and aliases first. Label origin. Never execute a template, read referenced file contents, launch a shell or contact a provider while searching. Reject cycles and bound expansion depth. Preserve all existing trust, sandbox and workspace checks.
3. Route keyboard, typed command, search, palette, picker and explicit workflow steps through the same resolver. Resolve exact identity before prefix selection. Keep the whole ranked list, slice only for painting. Never regroup a sorted list after selecting its index. Keep selection by ID when results refresh.
4. Return explicit outcomes to the UI. Every path ends in visible success, an actionable error, a deliberate wait or cancellation. Any failure restores the correct draft. Handle rejection of async actions from Ink listeners. Use a request ID and session generation so late results cannot overwrite a newer session. Do not block `/stop` behind the turn lock.
5. For ordinary prompts validate provider availability before clearing. Acquire the run lock synchronously before the first await. Initialize cancellation before context gathering and use a single cleanup path. Mark “Stopping” until confirmed. Drain FIFO once after successful completion. Retain the queue after cancellation, switch failure or provider error for user review.

```ts
// Proposed boundary. Adapt naming to repository conventions.
type Source = 'typed' | 'palette' | 'search' | 'binding' | 'workflow'
type Intent = { id: string, args: string, source: Source, sessionId: string }
type Outcome =
  | { kind: 'edit', draft: string, hint: string }
  | { kind: 'pick', picker: string }
  | { kind: 'confirm', summary: string, intent: Intent }
  | { kind: 'done', message: string }
  | { kind: 'blocked' | 'failed', reason: string, recovery: string }
  | { kind: 'cancelled' }
```

An outcome is descriptive. A confirmation must be tied to the exact action, scope, current session and previewed state. Revalidate before effects. A string from a model, plugin or user file cannot supply permission. Preserve explicit denial precedence.

## 5. Complete the surrounding interactions

### Conversation, tools and decisions

- **Conversation.** Collapse Home into one header showing project, branch, model and meaningful state. Keep one transcript, one prompt and one status row. Label speakers once per message group. Preserve streaming, selection, copy, scrollback and code indentation. Auto-follow only at the live edge. If scrolled up, show new output count and an End hint. Preserve the same message anchor across resize.
- **Tool output.** Show verb, target, status and elapsed time on one line. Expand a focused tool into a scrollable sanitized detail view. Display provenance for external tools. Use explicit text for failure and a retry path that never silently repeats a side effect. Keep full details reachable when [message summaries are capped](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/message-stream.tsx#L218-L225).
- **Permission.** Replace the editor with the action, origin, working directory, target, scope, arguments, consequences and choices. Long arguments must be inspectable before approval. Preserve the actual four [choices](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/components/permission-prompt.tsx#L25-L60) and labels. Proposed safer default is Deny. Reset selection for each request. Escape denies this request. Confirm persistent grants separately with exact scope. Ignore buffered Enter and paste from the preceding screen. Test typed hotkeys individually. For plans and ordinary runs, supply the same arguments and workspace metadata. Compare [ordinary](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L959-L972) and [plan](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L1036-L1046) request paths.
- **Plans.** Show numbered steps, affected files and commands, unresolved scope and Approve / Reject. Protect the first Enter from prior focus. Execution begins only after explicit approval. Reject returns to the draft. An approved plan still obeys permission policy for each action. Show active step and terminal outcome.
- **Results.** Long `/doctor`, `/mcp`, Git, diff, theme, usage and workflow output share a paged result view. Header names the command. Preserve the prompt underneath. Escape returns to its original state. A short success such as rename belongs in status. A blocking error remains visible until addressed.

### Panels, keyboard and sessions

[The default registry](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/lib/keybinding-registry.ts#L12-L41) contains 30 actions. Build help and hints from effective bindings after overrides. Test the application under terminals that intercept Ctrl+W, Ctrl+Shift+N or similar chords. Offer a palette route even if a host never delivers the chord.

| Existing controls | Behavior to verify |
|---|---|
| Ctrl+B, Alt+Left / Right, Ctrl+Shift+N | Focus or dismiss sessions, move to adjacent session, create one new session. Preserve draft and guard in-flight work. |
| Ctrl+E, Ctrl+T, Ctrl+W | Explorer tree, context panel and saved layouts. Arrow ownership must be visible. Enter expands a folder or offers an explicit file action. A layout switch changes widths only. |
| Ctrl+Shift+Left / Right, Alt+Shift+Left / Right | Resize sessions and context independently. Clamp to usable width. Persist deliberate choices after resize settles. |
| Ctrl+P, Ctrl+K, Ctrl+F, Ctrl+G | Palette, global search, transcript search and diff. Distinguish a journal diff from an unstaged Git diff. Focused result selection must match the displayed row. |
| Ctrl+O, Ctrl+N | Pick or cycle live model. While a turn is active, defer explicitly to the next turn or block with feedback. Keep current turn identity accurate. |
| Shift+Tab, Ctrl+L, Alt+T | Show what mode actually changes. Confirm autonomy increases with scope. Only show reasoning summaries supported by the provider. Never promise access to hidden reasoning. |
| Ctrl+U, Ctrl+Z | Clear view while retaining history, or review an undo. Distinguish view clearing from `/clear` and from file mutation. |
| PgUp / PgDn, Home / End, Alt+Up / Down | Scroll by page, boundary or message. Completion and modals consume navigation first. Suppress background raw Home/End handlers under all decisions. |
| Ctrl+C, Ctrl+D | Stop the active turn without quitting. When idle preserve existing exit behavior with a guard for unsaved drafts. On exit settle requests exactly once, cancel pending work and restore the terminal. |

**Session switch procedure**

1. Capture the active ID, draft, queue, attachments, layout, branch policy and journal owner. Refuse an unsafe switch during preparation, a pending decision or running tools. Never silently discard queued work.
2. Validate target record and workspace scope. Check branch policy. Respect `--no-git-branches`. Preview a necessary checkout. Refuse on conflicts and never auto-stash, reset, stage, commit or discard unrelated work to switch.
3. Load or create the session, bind its mutation journal and session-local approvals, clear incompatible caches, bind the correct branch metadata and restore only that session's history, files and model information. On failure, restore the prior consistent state or enter a clear read-only recovery state. No mixed-ID mutation is allowed.
4. Commit one UI state transition, refresh metadata and titles, restore appropriate draft focus. Prevent late callbacks crossing sessions. Display a transient notice for a new session instead of adding a message that hides Home.
5. Prove this in both branch modes. Start A, create B, edit a fixture only in B, resume A, inspect undo and journal, return to B, undo there and restart the app. A must remain unchanged. Verify no duplicate provider call on resume.

### Failure triage for the agent

| Symptom | First observation to capture | Next check |
|---|---|---|
| Even `/` does not appear | Are stdin and stdout TTYs, is raw input supported, and which focus owner received the key? | Compare direct Node launch with Bun. Inspect startup errors, overlay, permission and pending plan state. Never log raw text. |
| A slash appears but no menu | Record completion mode, match count, center width, allocated rows and whether the selected row was painted. | Inspect clipping, aliases, stale mode, host zoom and panel widths. |
| First Enter only inserts text | Record match kind, selected ID and whether the user navigated. | Compare exact name, alias, mixed case and prefix paths. |
| Menu disappears without a result | Record action ID, validation result, dispatch count, result view and cleanup. | Exercise missing arguments and a rejected handler. Verify no unhandled promise rejection. |
| Only prompts or AI commands fail | Record provider state category and redacted reason. | Test `/help` and `/status` first, then a fake provider. Never put secrets into screenshots or issue logs. |
| Shortcuts fail but slash input works | Compare effective binding against a synthetic key and a real host key. | Check host interception and key collisions. Offer the same operation in the palette. |

For diagnosis, add an opt-in local trace in test or debug builds with event category, focus owner, command ID for built-ins only, match count, viewport dimensions, elapsed time and result code. Never store prompt text, key bytes, arguments, file contents, paths, API keys or terminal escape sequences. Disable it by default.

## 6. Command acceptance matrix

All rows below are **required outcomes for the redesign**, including proposed fixes. They are not current pass results. Registry count at the review pin is 49 built-ins plus 13 aliases. Reconcile new or removed entries with the target checkout. The [CSV](COMMAND_QA.csv) also preserves the registry's argument declarations. Test typed command, alias, palette and global search independently. Use fakes for side effects, then isolated integration fixtures. No live account is required.

| ID | Command and aliases | Expected effect | Negative or edge test |
|---|---|---|---|
| C01 | `/help` | Open searchable commands and effective bindings. Escape restores the prompt. | Narrow viewport paginates all rows. |
| C02 | `/compact` | Report context usage and explain automatic compaction. | Unknown model limit stays unknown. Never imply a manual compaction ran. |
| C03 | `/clear` | Confirm a fresh session, keeping the old one resumable. | Cancel preserves ID, prompt and history. Distinguish Ctrl+U. |
| C04 | `/resume` | Pick or load an ID, update transcript, workspace and journal together. | Missing ID, dirty branch or busy turn keeps the current session. |
| C05 | `/sessions` | Show a searchable, paged list with current session identified. | More than 20 sessions are reachable. Empty and read error differ. |
| C06 | `/new` `/n` | Create one fresh session and show Home with a transient notice. | The application stays open. No exit, duplicate record or prior context. |
| C07 | `/rename` | Collect a title with spaces. Update all lists after save. | Empty title, failure or cancel keeps the old title. |
| C08 | `/pin` | Persist pin and rerank once. | Repeated pin is idempotent. |
| C09 | `/unpin` | Persist removal and rerank once. | A missing record never reports success. |
| C10 | `/init` | Preview target and create the documented project files after confirmation. | Existing files survive. Decline writes nothing. |
| C11 | `/share` | Show archive contents summary, sensitive data warning and local destination. | No implicit upload or overwrite. Report failure. |
| C12 | `/export` | Support an optional Markdown target and display exact result path. | Out-of-scope target or existing file requires safe handling. No silent clobber. |
| C13 | `/model` `/m` | Show current model and picker or switch to requested provider and model. | Factory failure keeps the previous provider and selection. |
| C14 | `/models` | Show configured slots deduplicated by provider and model. Mark live choice. | Missing credentials differ from an empty list. |
| C15 | `/stop` | Abort the active turn once. Report stopping, then the actual outcome. | Idle gives feedback. No queued work starts on cancellation. |
| C16 | `/status` | Read live session, provider, running state, attachments and task count. | Works without provider. Stale metadata never says Ready. |
| C17 | `/bg` | Collect a task and disclose detached execution before dispatch. | Missing service or refusal starts nothing. No duplicate job. |
| C18 | `/attach` `/bg-attach` | Select background ID and stream bounded updates with a return action. | Unknown ID or disconnection returns control. Detach does not cancel. |
| C19 | `/bg-list` `/bgl` | List background jobs by current status and ID. | Distinguish unavailable daemon from an empty list. |
| C20 | `/send` | Collect ID and full message, show target, deliver once. | Stale or missing target never falls back to foreground chat. |
| C21 | `/context-add` `/ca` | Validate readable workspace file and show attachment. | Spaced paths work. Reject escapes, invalid files and duplicate aliases. |
| C22 | `/context-remove` `/cr` | Remove the named attachment and update the count. | Unknown file leaves other attachments intact. |
| C23 | `/context-clear` `/cc` | Remove attachments in this session only. | Never delete files. Empty state is explicit. |
| C24 | `/context-inspect` `/ci` | Show paths, counts and measured size or unavailable marker. | Missing or changed files marked before send. |
| C25 | `/undo` | Preview the active session change, confirm and restore from journal. | Conflicting disk edit or wrong session blocks mutation. |
| C26 | `/redo` | Preview and reapply the matching undone edit. | Diverged history blocks stale redo. |
| C27 | `/diff` | Show last journaled edit or selected path with a named source. | If falling back to Git, label it. Never claim no edit from an error. |
| C28 | `/git-status` | Show working tree state in a scrollable result. | Non-repo and clean tree differ. |
| C29 | `/git-diff` | Render actual Git diff, optionally scoped to a literal path. | Empty, truncated and failed results differ. |
| C30 | `/git-log` | Browse recent commits by short hash and subject. | Repository without commits explains why. |
| C31 | `/git-commit` | Require message, preview stage-all scope, confirm before touching index. | No args, cancel or changed file set leaves index alone. Never push. |
| C32 | `/mcp` | Display loaded tools with origin, trust and availability. | Skipped or failed server stays distinct from no configured servers. |
| C33 | `/usage` | Show reported token totals and their scope. | No data differs from reported zero. |
| C34 | `/cost` | Show known price with currency and session scope. | Unpriced usage is unavailable, never presented as free. |
| C35 | `/copy` | Allow last, tool, user or all. Identify copied scope. | Unavailable clipboard and invalid target report failure. |
| C36 | `/workspace-save` `/ws-save` | Save panel widths under name or default, then refresh list. | Confirm overwriting. Failed write leaves current layout. |
| C37 | `/workspace-list` `/ws-list` | List named layouts with dimensions. | Empty list suggests save. |
| C38 | `/workspace-load` `/ws-load` | Pick a layout or load by name, clamp to current viewport. | Unknown name leaves layout intact. No directory change. |
| C39 | `/workflow` | List, create safely or run named steps in sequence with progress. | Missing name, recursion, rejection and failed step stop safely. |
| C40 | `/plan` | Enter enforced planning with a review step before execution. | A prompt asking for a plan alone cannot authorize tools. |
| C41 | `/review` | Send selected diff and target as bounded explicit model context. | Empty or failed diff does not start a misleading review. |
| C42 | `/refactor` | Pass exact target to a single model turn. Keep normal approvals. | No provider preserves draft. Rejected edit writes nothing. |
| C43 | `/test` | Request tests for the specified target, with ordinary tool policy. | Generated tests and executed tests have distinct outcomes. |
| C44 | `/fix` | Request diagnosis and fix for target with one tracked turn. | Cancellation preserves draft and stops tools. |
| C45 | `/explain` | Explain selected target in one turn. | Empty target shows the documented default. No silent scope change. |
| C46 | `/theme` | List usable IDs and current choice, preview, apply, persist. | Escape rolls back preview. Invalid ID or failed save is visible. |
| C47 | `/doctor` | Open scrollable redacted diagnostics with a return key. | Partial failures remain readable and do not bury the input. |
| C48 | `/perf` | Show actual renderer and last-run counters with scope. | Unavailable engine metrics display as unavailable. |
| C49 | `/exit` `/quit` `/q` | Settle prompts, stop work, flush, close once, restore terminal. | Unsaved draft or running work gets a safe choice. No queue drain. |

## 7. Implementation and release checks

### Suggested review sequence

Work from the agreed integration base in clean, reviewable branches. Keep existing branches. Reuse repository conventions where they differ from these names. Write tests that expose the current failures first. Each review must be independently understandable and reversible.

| Order | Suggested branch | Responsibility | Exit gate |
|---|---|---|---|
| 1 | `fix/tui-command-routing` | Registry, pure resolver, focus ownership, argument collection, result and error handling. Fix New Session and Git fallback immediately. | No empty-argument side effects. Exact aliases work on first Enter. Local commands work offline. |
| 2 | `fix/tui-session-lifecycle` | Session transaction, journal, approval scope, model picker, queue and abort. | A/B recovery, failure injection and provider isolation pass. |
| 3 | `feat/tui-lion-layout` | Typed Ink palette, lion, welcome, shared dimensions, prompt, menu, footer and theme fallbacks. | Visual and keyboard fixtures pass at all required sizes. |
| 4 | `feat/tui-panels-and-results` | Sessions, search, explorer, help, diagnostics, tool details, diff, plan and decisions. | Every advertised action can be reached, used, cancelled and reopened. |
| 5 | `test/tui-release-gates` | PTY coverage, accessibility, performance, fixtures, docs and packaged checks. | Attach evidence to the exact candidate commit. No unresolved P0. |

Suggested new modules under `packages/cli/src` include `commands/resolve-action.ts`, `commands/dispatch-action.ts`, `lib/terminal-layout.ts`, `lib/display-cells.ts`, `hooks/use-input-router.ts`, `components/brand/lion.ts` and `components/command-menu.tsx`. Keep command implementations in ordinary testable functions. Let ChatApp assemble dependencies and views. Retire redundant handlers only after parity tests. Keep `packages/ui` formatting support for other consumers.

### Tests to add or extend

- **Registry.** Iterate the real command registry, all aliases, mixed case, trimmed input, every required argument, empty arguments, no match, conflicting project names, skills and plugin discovery. Assert selected ID, result type, dispatch count and side effects. Add a check that help and docs reflect current behavior. [slash-docs.test.ts](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/test/slash-docs.test.ts) checks documentation parity. It cannot establish that Enter works.
- **Ink integration.** Mount the real ChatApp against fake provider, journal, Git, clock, session store, clipboard and tools. Start with no messages, real editor and no provider. Send one printable key per event and separately test a pasted chunk. Assert the visible final frame and which handler ran. Run the same cases from an active transcript, with sidebars, and after dismissing help. Track focus and cursor after every transition.
- **Regression sequences.** `/help → Enter → Esc → /status → Enter` must show help once, return to an empty prompt with no stale menu, then show local status. `/n → Enter` must create exactly one session. `/m → Enter` opens the picker. `/ca → Tab` fills the canonical command. `/re → Down → Tab` fills the highlighted row. `/git-commit → Enter → Esc` must leave index and HEAD byte-for-byte unchanged. A command-only run must not send a model prompt.
- **Failure paths.** Inject rejected setup, unavailable model, malformed configuration, failed write, clipboard failure, stale results, missing session, denied action, partial tool output, rapid double Enter and repeated Ctrl+C. Verify the next action still works. Exercise the real permission and plan prompts with immediate queued input. Never approve on mount, paste, resize or focus change.
- **Terminal.** Capture a real Windows Terminal / ConPTY trace plus supported macOS and Linux PTY checks. Use 160×44, 132×34, 112×28, 100×26, 99×25, 80×24, 80×18, 60×12 and 39×9. Resize both directions while editing a long mixed-width draft, browsing the last result, streaming and reviewing a permission. Assert no off-screen selected row, double cursor, broken frame, background action or accidental scrollback loss. Test ANSI-16, truecolor, warm wallpaper, light, no-color and ASCII.
- **Persistence.** Test launch, resume, switch and restart through the actual interactive runtime. Extend `test/chat-runtime.test.ts`, `test/session-branches.test.ts`, `test/permission.test.tsx`, `test/commands-loader.test.ts`, `test/store.test.ts` and `test/undo-redo.test.ts` under `packages/cli` as applicable. Add targeted component and PTY tests. Run Git cases only in throwaway repositories with synthetic files.
- **Production behavior.** Check that packaged entry points use the same assets and bindings as source, and that help/version, headless JSON and piped CLI outputs remain unchanged. Review `docs/cli/tui.md`, `docs/cli/slash-commands.md`, shortcuts, troubleshooting and release notes against observed behavior.

### Performance targets

Measure before changing speed-sensitive code. These are proposed budgets, not measurements. Use a consistent machine, power profile, terminal, checkout, dependency cache and fixture. Record Node and Bun versions, CPU, RAM, screen dimensions and build type. Report samples, median and p95. Record real-provider latency separately from local UI work.

| Scenario | Proposed target | How to measure |
|---|---|---|
| Local command input | p95 key to visible updated row ≤50 ms | 500 edits in a real PTY with a warm command index. Timestamp injection and parsed output, not React state alone. |
| Slash menu and keyboard navigation | First list p95 ≤75 ms, selection ≤33 ms | 100 opens, then 500 moves with built-ins plus 200 synthetic extensions. No provider or filesystem work in filtering. |
| Warm packaged launch | p95 prompt ready ≤1 s in a small local fixture | 30 fresh process launches, no external services. Send `/status` to prove input readiness. Record cold and development launches separately. |
| Stream and resize | Visible update p95 ≤100 ms under a synthetic stream | Replay 10,000 mixed messages, resize, page and type during updates. Bound the rendered window. Preserve manual scroll. |
| Idle and cleanup | Zero periodic Home repaints after settling, no leaked listeners or monotonic retained heap growth | Observe 60 s idle, then 100 overlay and session cycles. Compare like-for-like heap samples and active handles. |

Move [synchronous directory reads](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat.tsx#L137-L165) out of the input path. Cache bounded directory listings scoped by workspace and directory, cancel obsolete queries and ignore late responses. Check real paths against the workspace before enumeration and again on access. Build stable command metadata once, memoize the logo, coalesce stream updates, render visible rows only and keep the active cursor responsive. Add [startup instrumentation](https://github.com/mahirmlk/helion/blob/5eb1bb67900bf35fdd00a29ddf3e5c3857f28116/packages/cli/src/commands/chat-runtime.ts#L152-L207) around provider resolution, session store, MCP initialization, permissions, retrieval and first render. Defer optional work with a visible pending state. Never defer enforcement, skip trust checks or enable protected actions before policy is ready.

### Verification commands from repository root

```powershell
bun run typecheck
bun run check:boundaries
bunx vitest run packages/cli/test
bun run test
bun run smoke:cli
bun run build:cli
bun run bench:cold-start
```

Use the checkout's supported OS and build prerequisites. Check the current package scripts before running. Supplement these with the new PTY tests and packaged interactive smoke. A green noninteractive smoke test cannot sign off the TUI.

### Using the reference kit

Open `Helion_TUI.html` locally and use the tabs or arrow keys to compare nine states. Switch the terminal appearance to compare warm background and monochrome. These are sample frames. The menu, model, tool output and results inside the frames are illustrations. To see the actual glyphs in a terminal, run the following from the extracted kit, outside the product source tree.

```powershell
node preview.mjs home
node preview.mjs slash
node preview.mjs allow
node preview.mjs compact
node preview.mjs plain
node preview.mjs --help
```

The preview writes fixed sample rows to stdout. It does not run commands, open a model or access your project. The full view expects at least 112 columns. Use `--mono` with any scene to disable the sample ANSI colors. The fixture renderer uses fixed coordinates for comparison. Never embed it as the production layout.

### Completion report required from the implementing agent

Return the actual commit, branch, relevant diff, before/after screenshots, filled command QA sheet, tests run with totals, OS and host coverage, p50/p95 results, and remaining issues. Mark blocked, skipped and untested rows honestly. For failures include the exact input sequence, screen size, expected result and observed outcome. Redact secrets and private paths. Keep release blocked on any wrong action, unconfirmed mutation, invisible permission, broken input, cross-session write or lost draft. Revert through the scoped change that caused a regression while preserving command safety fixes. Do not merge, publish or claim release readiness based on a design preview.

