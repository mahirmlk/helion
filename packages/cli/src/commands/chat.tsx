import { readdirSync } from 'node:fs';
import path from 'node:path';
import {
  type AgentRules,
  type ContentBlock,
  type Message,
  type ModelProvider,
  type PermissionAction,
  type PermissionAnswer,
  type PermissionDecision,
  type PermissionEngine,
  PlanExecutor,
  type PlanStep,
  type Tool,
  messageOf,
} from '@helion/agent-core';
import { buildAgent } from '@helion/context';
import type { PermissionLocalStore, StaticRuleConfig } from '@helion/permissions';
import type { SessionStore } from '@helion/sessions';
import { loadSubagents } from '@helion/subagents';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import { memo, useEffect, useRef, useState } from 'react';
import { type DoctorReport, formatReport, runDoctor } from '../commands/doctor.js';
import { type McpSummary, formatMcpList } from '../commands/mcp.js';
import { COMMANDS, autocomplete, findCommand, parseCommand } from '../commands/slash.js';
import { AgentBadge, type AgentStatus } from '../components/agent-badge.jsx';
import { CommandPalette, type PaletteItem } from '../components/command-palette.jsx';
import { ContextPanel } from '../components/context-panel.jsx';
import { DiffOverlay } from '../components/diff-view.jsx';
import { ErrorBoundary } from '../components/error-boundary.jsx';
import { ExplorerPanel } from '../components/explorer-panel.jsx';
import { Footer } from '../components/footer.jsx';
import { GlobalSearch } from '../components/global-search.jsx';
import { HelpOverlay } from '../components/help-overlay.jsx';
import { InputBox } from '../components/input-box.jsx';
import { ThreePanelLayout } from '../components/layout.jsx';
import { MessageStream } from '../components/message-stream.jsx';
import {
  describePermission,
  describePermissionArguments,
} from '../components/permission-bridge.js';
import { PermissionPrompt } from '../components/permission-prompt.jsx';
import { PlanPrompt } from '../components/plan-prompt.jsx';
import { SessionsPanel } from '../components/sessions-panel.jsx';
import { WelcomePanel, type WelcomePanelProps } from '../components/welcome-panel.jsx';
import { WorkspacePanel } from '../components/workspace-panel.jsx';
import { useAgent } from '../hooks/use-agent.js';
import { initKeyBindings, useKeyBindings } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import type { InkKeyLike } from '../lib/keybindings.js';

import { copyToClipboard } from '../lib/clipboard.js';
import { formatTokens } from '../lib/format.js';
import { gitCommit, gitDiff, gitLog, gitStatus } from '../lib/git.js';
import { clampPanelWidths, loadLayout, saveLayout } from '../lib/layout.js';
import { mentionSummary, resolveMentions } from '../lib/mentions.js';
import { getContextWindow } from '../lib/model-context.js';
import { SessionPermissionEngineCache, engineForAutonomy } from '../lib/permissions.js';
import { createRelatedFilesProvider } from '../lib/related-files.js';
import { extractCopyText, parseCopyTarget, renderTranscript } from '../lib/transcript.js';
import type { UndoRedoState } from '../lib/undo-redo.js';
import {
  escapeContextFileAttribute,
  readWorkspaceContextFile,
} from '../lib/workspace-context-file.js';
import { animationLoop, renderCore } from '../render/runtime.js';
import {
  type DisplayMessage,
  type HistoryNav,
  clampCursor,
  deleteBackward,
  deleteForward,
  deleteWordAfter,
  deleteWordBefore,
  historyDown,
  historyUp,
  insertAt,
  sanitizePaste,
  useCliStore,
  wordEndAfter,
  wordStartBefore,
} from '../state/store.js';
import { applyTheme, saveTheme, themeRegistry } from '../theme.js';

const BUILT_IN_SUBAGENTS = [
  { name: 'augur', role: 'Read-only', desc: 'Debug investigator' },
  { name: 'critic', role: 'Read-only', desc: 'PR reviewer' },
  { name: 'aegis', role: 'Read-only', desc: 'Security auditor' },
  { name: 'scout', role: 'Read-only', desc: 'Researcher' },
  { name: 'artisan', role: 'Full', desc: 'Builder' },
  { name: 'adversary', role: 'Full', desc: 'Test writer' },
  { name: 'scribe', role: 'Full', desc: 'Documentation' },
  { name: 'cartographer', role: 'Full', desc: 'Architect' },
  { name: 'herald', role: 'Full', desc: 'DevOps' },
] as const;

type SubagentEntry = { name: string; role: string; desc: string };
const SUBAGENTS: SubagentEntry[] = [...BUILT_IN_SUBAGENTS];

/** Undo/redo stacks live at module level: one interactive session per process. */
let undoState: UndoRedoState | null = null;
let undoSessionId = '';

const TERMINAL_BG = '#161616';

/** Ring the terminal bell — attention without stealing focus. */
function ringBell(): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write('\u0007');
}

/** Update the terminal window title so the run state is visible in the tab. */
function setTerminalTitle(title: string): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`\u001b]0;${title}\u0007`);
}

/** A run longer than this rings the bell when it settles, so switching away
 *  from the terminal never means babysitting. */
const BELL_AFTER_MS = 8000;

// ---------------------------------------------------------------------------
// Inline autocomplete candidates
//
// Slash mode filters built-in commands by the text after '/'. Agent mode
// prefers subagent names, then offers file-path completions from the working
// directory (top-level directory walk per path segment, hidden files skipped,
// results capped) so `@src/` or `@README` complete real paths.
// ---------------------------------------------------------------------------

type AcItem = { name: string; desc: string; cat: string; kind: 'slash' | 'agent' | 'file' };

const MAX_AC_ITEMS = 14;
const MAX_AGENT_ITEMS = 10;
const MAX_FILE_ITEMS = 10;

function fileCandidates(query: string, cwd: string): string[] {
  if (query.length === 0 || query.includes('..') || path.isAbsolute(query)) return [];
  // Normalize Windows separators so `@src\util` completes like `@src/util`.
  const normalized = query.replaceAll('\\', '/');
  const sep = normalized.lastIndexOf('/');
  const dirPart = sep === -1 ? '' : normalized.slice(0, sep + 1);
  const prefix = sep === -1 ? normalized : normalized.slice(sep + 1);
  if (prefix.includes('/')) return [];
  const rootAbs = path.resolve(cwd);
  const dirAbs = path.resolve(rootAbs, dirPart);
  const relBase = path.relative(rootAbs, dirAbs);
  if (relBase.startsWith('..') || path.isAbsolute(relBase)) return [];
  let entries: Array<{ name: string; dir: boolean }>;
  try {
    entries = readdirSync(dirAbs, { withFileTypes: true })
      .map((e) => ({ name: e.name, dir: e.isDirectory() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.') && !prefix.startsWith('.')) continue;
    const rel = `${dirPart}${e.name}${e.dir ? '/' : ''}`;
    if (!rel.startsWith(`${dirPart}${prefix}`)) continue;
    out.push(rel);
    if (out.length >= MAX_FILE_ITEMS) break;
  }
  return out;
}

let acCacheKey = '\u0000';
let acCacheItems: AcItem[] = [];

/** Candidates for the current autocomplete query; cached per query keystroke. */
function acCandidates(
  mode: 'slash' | 'agent',
  input: string,
  agents: readonly SubagentEntry[],
  cwd: string,
): AcItem[] {
  const query = mode === 'slash' ? input.slice(1) : (/^@(\S*)/.exec(input)?.[1] ?? '');
  const cacheKey = `${mode}\u0000${query}\u0000${agents.length}\u0000${cwd}`;
  if (cacheKey === acCacheKey) return acCacheItems;
  let items: AcItem[];
  if (mode === 'slash') {
    const prefix = query.toLowerCase();
    items = COMMANDS.filter((c) => c.name.startsWith(prefix))
      .slice(0, MAX_AC_ITEMS)
      .map((c) => ({ name: c.name, desc: c.description, cat: 'Commands', kind: 'slash' as const }));
  } else {
    items = [];
    for (const a of agents) {
      if (items.length >= MAX_AGENT_ITEMS) break;
      if (a.name.startsWith(query)) {
        items.push({ name: a.name, desc: a.desc, cat: a.role, kind: 'agent' });
      }
    }
    for (const f of fileCandidates(query, cwd)) {
      if (items.length >= MAX_AC_ITEMS) break;
      items.push({ name: f, desc: 'file path', cat: 'Files', kind: 'file' });
    }
  }
  acCacheKey = cacheKey;
  acCacheItems = items;
  return items;
}

function textContent(content: string | ContentBlock[]): string {
  if (typeof content === 'string') return content;
  let out = '';
  for (const b of content) {
    if (b.type === 'text') out += b.text;
  }
  return out;
}

/** Render a persisted message as a display message (resume/mount hydration). */
export function displayFromHistory(m: Message, newId: () => string): DisplayMessage | null {
  if (m.role === 'system') return null;
  if (m.role === 'user') {
    return { kind: 'user', id: newId(), text: textContent(m.content), at: Date.now() };
  }
  if (m.role === 'assistant') {
    // Tool-only turns carry no text; their tool messages render separately.
    if (m.content.length === 0 && (m.tool_calls ?? []).length > 0) return null;
    return {
      kind: 'assistant-complete',
      id: newId(),
      text: m.content,
      toolCalls: m.tool_calls ?? [],
      at: Date.now(),
    };
  }
  return {
    kind: 'tool-call',
    id: newId(),
    name: m.name,
    args: {},
    status: 'done',
    output: m.content,
    at: Date.now(),
  };
}

export type ChatAppOptions = {
  initialMessages: Message[];
  provider: ModelProvider | null;
  tools: Tool[];
  systemPrompt: string;
  /**
   * Project rules / episodic memory, with their origin and trust level.
   * They are placed *after* the operator's instructions, never before them.
   */
  rules?: AgentRules;
  cwd: string;
  env: Readonly<Record<string, string>>;
  branch?: string;
  recentSessions?: WelcomePanelProps['recentSessions'];
  plan?: boolean;
  /** When true, permission prompts are auto-approved (matches --yolo). */
  yolo?: boolean;
  /**
   * The permission rules loaded from `permissions.json` and the other
   * config sources. Combined with the autonomy level for each turn.
   */
  permissionRules?: StaticRuleConfig;
  permissionDefaultDecision?: PermissionDecision;
  /** Project-local exact-action approvals, trust-recorded outside the project. */
  permissionLocalStore?: PermissionLocalStore;
  /** Builds a live provider for /model switching and model cycling. */
  providerFactory?: (modelHint?: string) => Promise<ModelProvider | null>;
  onExit?: (
    reason: 'completed' | 'aborted' | 'error' | 'max_steps' | 'budget_exceeded' | 'plan',
  ) => void;
  doctorFn?: () => Promise<DoctorReport>;
  mcpSummariesProvider?: () => McpSummary[];
  /** When set, turns are persisted and `resume` restores transcripts. */
  sessionStore?: SessionStore;
  /** Pre-built repo map injected into the agent context. */
  repoMap?: string;
  /** Local retrieval hook: returns rendered snippets for a query, or null. */
  retrieveSnippets?: (query: string) => Promise<string | null>;
};

export function ChatApp(opts: ChatAppOptions) {
  const { exit } = useApp();
  const theme = useTheme();
  const input = useCliStore((s) => s.input);
  const running = useCliStore((s) => s.running);
  const history = useCliStore((s) => s.history);
  const pendingPermission = useCliStore((s) => s.pendingPermission);
  const pendingPlan = useCliStore((s) => s.pendingPlan);
  const executingPlan = useCliStore((s) => s.executingPlan);
  const sessionId = useCliStore((s) => s.sessionId);
  const liveModel = useCliStore((s) => s.model);
  const exitReason = useCliStore((s) => s.exitReason);
  const stats = useCliStore((s) => s.stats);
  const messages = useCliStore((s) => s.messages);
  const showSessions = useCliStore((s) => s.showSessions);
  const showExplorer = useCliStore((s) => s.showExplorer);
  const showContext = useCliStore((s) => s.showContext);
  const overlay = useCliStore((s) => s.overlay);
  const setOverlay = useCliStore((s) => s.setOverlay);
  const applyEvent = useCliStore((s) => s.applyEvent);
  const pushMessage = useCliStore((s) => s.pushMessage);
  const setRunning = useCliStore((s) => s.setRunning);
  const toggleSessions = useCliStore((s) => s.toggleSessions);
  const toggleExplorer = useCliStore((s) => s.toggleExplorer);
  const toggleContext = useCliStore((s) => s.toggleContext);
  const resizeSessions = useCliStore((s) => s.resizeSessions);
  const resizeContext = useCliStore((s) => s.resizeContext);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const contextWidth = useCliStore((s) => s.contextWidth);
  const clearDiffs = useCliStore((s) => s.clearDiffs);
  const [historyNav, setHistoryNav] = useState<HistoryNav>({ list: [], idx: null, draft: '' });
  const [doctorOutput, setDoctorOutput] = useState<string | null>(null);
  const [contextFiles, setContextFiles] = useState<string[]>([]);
  const [subagents, setSubagents] = useState<SubagentEntry[]>([...SUBAGENTS]);
  const autocompleteMode = useCliStore((s) => s.autocompleteMode);
  const autocompleteSelectedIdx = useCliStore((s) => s.autocompleteSelectedIdx);

  useEffect(() => {
    if (!process.stdout.isTTY) return;
    process.stdout.write(`\u001b]11;${TERMINAL_BG}\u0007`);
    return () => {
      process.stdout.write('\u001b]111\u0007');
    };
  }, []);

  const controller = useAgent({
    provider: opts.provider,
    tools: opts.tools,
    systemPrompt: opts.systemPrompt,
    ...(opts.rules ? { rules: opts.rules } : {}),
    cwd: opts.cwd,
    env: opts.env,
  });

  /** AbortController of the CURRENT run (submit or plan execution). */
  const abortRef = useRef<AbortController | null>(null);
  /** Synchronous double-submit guard (see handleSubmit). */
  const submitRef = useRef(false);
  /** Set once exitApp runs: queued prompts must not start new provider calls. */
  const exitingRef = useRef(false);

  /** Permission engine for this turn: the autonomy level combined with the
   *  rules loaded from `permissions.json`. High autonomy and --yolo
   *  auto-approve, but an explicit deny rule still wins — `--yolo` means
   *  "do not ask me", not "ignore the policy". */
  const permissionEnginesRef = useRef(new SessionPermissionEngineCache());
  const engineForTurn = (): PermissionEngine => {
    const level = useCliStore.getState().autonomy;
    return permissionEnginesRef.current.get(sessionId, level, () =>
      engineForAutonomy(
        level,
        opts.permissionRules ?? {},
        opts.yolo === true,
        opts.permissionDefaultDecision,
        opts.permissionLocalStore,
      ),
    );
  };

  const hydratedRef = useRef(false);
  /** Skip the first saveLayout run (mount defaults would race loadLayout). */
  const layoutSavedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    // Hydrate display + history from resumed/loaded messages WITHOUT running
    // the model. The old controller.start() fired a provider call on every
    // fresh mount and duplicated persisted messages on resume.
    const st = useCliStore.getState();
    for (const m of opts.initialMessages) {
      if (m.role === 'system') continue;
      st.appendHistory(m);
      const display = displayFromHistory(m, () => st.newId());
      if (display) st.pushMessage(display);
    }
    void initKeyBindings();
    void loadLayout().then((cfg) => {
      useCliStore.getState().setSessionsWidth(cfg.sessionsWidth);
      useCliStore.getState().setContextWidth(cfg.contextWidth);
    });
    // Merge project-defined subagents (.helion/agents/*.json) into @-completion.
    void (async () => {
      const { loadExtensionContext } = await import('../lib/extensions.js');
      const ext = await loadExtensionContext({ cwd: opts.cwd });
      return loadSubagents(opts.cwd, ext.pluginSubagentDirs);
    })()
      .then((reg) => {
        const known = new Set(SUBAGENTS.map((a) => a.name));
        const extra: SubagentEntry[] = [];
        for (const name of reg.names()) {
          if (!known.has(name)) {
            extra.push({ name, role: 'Project', desc: reg.get(name)?.description ?? '' });
          }
        }
        if (extra.length > 0) {
          for (const e of extra) {
            if (!SUBAGENTS.some((a) => a.name === e.name)) SUBAGENTS.push(e);
          }
          setSubagents([...SUBAGENTS]);
        }
      })
      .catch(() => {});
  }, [opts.initialMessages, opts.cwd]);

  useEffect(() => {
    // Skip the first run: the mount effect hasn't restored saved widths yet,
    // and persisting defaults first could win the write race against it.
    if (!layoutSavedRef.current) {
      layoutSavedRef.current = true;
      return;
    }
    void saveLayout({ sessionsWidth, contextWidth });
  }, [sessionsWidth, contextWidth]);

  // Never auto-exit Ink: 'completed' keeps the transcript open and
  // 'plan'/'aborted'/'error'/budget outcomes stay interactive so the user can
  // approve plans, retry, or keep chatting. Non-completed outcomes are still
  // reported via onExit for exit-code bookkeeping; the real process exit
  // happens on Ctrl+D / /exit, which reports the last reason.
  useEffect(() => {
    if (!exitReason || exitReason === 'completed') return;
    if (opts.onExit) opts.onExit(exitReason);
  }, [exitReason, opts.onExit]);

  /** Report the last outcome for exit-code bookkeeping, then quit Ink. */
  const exitApp = (): void => {
    // Abort first so a running turn can settle; denyAll settles any open
    // permission prompt so the agent never hangs on an unsettled promise.
    exitingRef.current = true;
    abortRef.current?.abort();
    useCliStore.getState().denyAllPermissions();
    if (opts.onExit) opts.onExit(exitReason ?? 'completed');
    exit();
  };

  /** Switch the live provider via the factory; false when unavailable. */
  const applyModel = async (modelHint: string): Promise<boolean> => {
    if (!opts.providerFactory) {
      pushInfo('/model needs a provider factory — not available in this context');
      return false;
    }
    const next = await opts.providerFactory(modelHint);
    if (!next) {
      pushInfo(`unknown model/provider: ${modelHint} (try /models)`);
      return false;
    }
    controller.switchProvider(next);
    useCliStore.getState().setModel(next.model, next.id);
    pushInfo(`model switched to ${next.model} (${next.id})`);
    return true;
  };

  /** Advance the configured model cycle and rebuild the live provider. */
  const applyModelCycle = async (): Promise<void> => {
    const st = useCliStore.getState();
    const prevModel = st.model;
    const prevProviderId = st.providerId;
    const entry = st.cycleModel();
    if (!entry) {
      pushInfo('only one model configured — add slots to models.yaml to enable cycling');
      return;
    }
    pushInfo(`model: ${entry.model} (${entry.providerId})`);
    if (!opts.providerFactory) return;
    const next = await opts.providerFactory(entry.model);
    if (next) {
      controller.switchProvider(next);
      useCliStore.getState().setModel(next.model, next.id);
    } else {
      useCliStore.getState().setModel(prevModel, prevProviderId);
      pushInfo(`model ${entry.model} unavailable — kept ${prevModel}`);
    }
  };

  const handleKeyBinding = async (action: string) => {
    if (pendingPermission) return;
    // While an overlay is open, only overlay-opening/switching actions pass
    // through; everything else (undo, clear, resize, exit, ...) waits until
    // the overlay is dismissed so keys can't fire behind the modal.
    const overlayPassthrough = new Set([
      'commandPalette',
      'globalSearch',
      'searchConversation',
      'showDiff',
      'switchWorkspace',
      'interrupt',
      'exit',
    ]);
    if (overlay !== 'none' && !overlayPassthrough.has(action)) return;
    switch (action) {
      case 'commandPalette':
        if (overlay !== 'none') {
          setOverlay('none');
          break;
        }
        setOverlay('command-palette');
        break;
      case 'globalSearch':
      case 'searchConversation':
        if (overlay !== 'none') {
          setOverlay('none');
          break;
        }
        setOverlay('search');
        break;
      case 'showDiff':
        if (overlay !== 'none') {
          setOverlay('none');
          break;
        }
        setOverlay('diff');
        break;
      case 'resizeSessionsSmaller':
        resizeSessions(-2);
        break;
      case 'resizeSessionsLarger':
        resizeSessions(2);
        break;
      case 'resizeContextSmaller':
        resizeContext(-2);
        break;
      case 'resizeContextLarger':
        resizeContext(2);
        break;
      case 'toggleSessions':
        toggleSessions();
        break;
      case 'toggleExplorer':
        toggleExplorer();
        break;
      case 'toggleContext':
        toggleContext();
        break;
      case 'cycleAutonomy': {
        const next = useCliStore.getState().cycleAutonomy();
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `autonomy: ${next} \u2014 ${autonomyDescription(next)}`,
          at: Date.now(),
        });
        break;
      }
      case 'cycleModel': {
        await applyModelCycle();
        break;
      }
      case 'cycleMode': {
        const next = useCliStore.getState().cycleMode();
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `mode: ${next}`,
          at: Date.now(),
        });
        break;
      }
      case 'toggleThinking': {
        useCliStore.getState().toggleThinking();
        break;
      }
      case 'switchWorkspace':
        setOverlay(overlay === 'workspace' ? 'none' : 'workspace');
        break;
      case 'previousSession':
      case 'nextSession': {
        if (useCliStore.getState().running) {
          pushInfo('cannot switch sessions while a run is in progress');
          break;
        }
        const list = opts.recentSessions ?? [];
        if (list.length === 0) {
          pushInfo('no recent sessions to switch to');
          break;
        }
        const delta = action === 'nextSession' ? 1 : -1;
        const curIdx = list.findIndex((s) => s.id === sessionId);
        const target = list[(curIdx === -1 ? 0 : curIdx + delta + list.length) % list.length];
        if (!target || target.id === sessionId) {
          pushInfo('no other session to switch to');
          break;
        }
        // Note: resume resets panel visibility, so no toggle here.
        await runSlashCommand('resume', target.id);
        break;
      }
      case 'clearScreen':
        if (useCliStore.getState().running) {
          pushInfo('cannot clear the screen while a run is in progress');
          break;
        }
        // Clear the transcript view; session history and context are kept.
        useCliStore.getState().returnHome();
        break;
      case 'switchModel': {
        const st = useCliStore.getState();
        pushInfo(`model: ${st.model} (${st.providerId}) — use /model <name> or /models to switch`);
        break;
      }
      case 'newSession':
        void runSlashCommand('new', '');
        break;
      case 'undo':
        void runSlashCommand('undo', '');
        break;
      case 'interrupt':
        if (running) abortRef.current?.abort();
        else exitApp();
        break;
      case 'exit':
        exitApp();
        break;
    }
  };

  useKeyBindings(handleKeyBinding);

  /** Arrow keys drive the explorer (not input history) when it is visible
   *  and the input line is empty. */
  const explorerNavActive = (): boolean => {
    const s = useCliStore.getState();
    return s.showExplorer && !s.showSessions && s.overlay === 'none' && s.input.length === 0;
  };
  /** Keep the autocomplete menu consistent with the current line: open for
   *  a leading `/` or `@` token (position 0 only, mid-text is out of scope),
   *  close when the trigger is deleted or the token ends with whitespace. */
  const syncAutocomplete = (text: string): void => {
    const st = useCliStore.getState();
    const want: 'slash' | 'agent' | null =
      text.startsWith('/') && !/\s/.test(text)
        ? 'slash'
        : text.startsWith('@') && !/\s/.test(text.slice(1))
          ? 'agent'
          : null;
    if (st.autocompleteMode !== want) {
      st.setAutocompleteMode(want);
      if (want === null) st.setAutocompleteSelectedIdx(0);
    }
  };

  /** Complete the highlighted menu item in place, preserving the rest of the
   *  line (e.g. `/git` → `/git-diff ` keeps already-typed arguments). */
  const acceptAutocomplete = (item: AcItem): void => {
    const st = useCliStore.getState();
    const text = st.input;
    if (item.kind === 'slash') {
      const body = text.slice(1);
      const space = body.search(/\s/);
      const rest = space === -1 ? '' : body.slice(space + 1);
      st.setInput(rest.length > 0 ? `/${item.name} ${rest}` : `/${item.name} `);
    } else {
      const token =
        item.kind === 'file' && item.name.includes(' ')
          ? `"${item.name}"`
          : item.kind === 'file'
            ? item.name
            : `${item.name} `;
      st.setInput(text.replace(/^@\S*/, `@${token}`));
    }
    syncAutocomplete(useCliStore.getState().input);
  };

  useInput(
    (chunk, key) => {
      if (pendingPermission) return;
      const st = useCliStore.getState();
      const text = st.input;
      const cursor = st.cursorPos;
      const acMode = st.autocompleteMode;
      // Ink's exported Key type omits home/end; the keybinding layer's
      // InkKeyLike covers them.
      const k: InkKeyLike = key;
      const special =
        key.return ||
        key.escape ||
        key.tab ||
        key.backspace ||
        key.delete ||
        key.upArrow ||
        key.downArrow ||
        key.leftArrow ||
        key.rightArrow ||
        key.pageUp ||
        key.pageDown ||
        k.home === true ||
        k.end === true;

      // Paste arrives as one multi-char chunk: sanitize (strip ANSI/bracketed
      // paste markers, newlines → space, tabs → two spaces) and insert at the
      // cursor in a single store update.
      if (chunk.length > 1 && !special && !key.ctrl && !key.meta) {
        const clean = sanitizePaste(chunk);
        if (clean.length > 0) {
          const edit = insertAt(text, cursor, clean);
          syncAutocomplete(edit.text);
          if (historyNav.idx !== null) setHistoryNav({ ...historyNav, idx: null });
          st.setInput(edit.text, edit.cursor);
        }
        return;
      }

      const items = acMode ? acCandidates(acMode, text, subagents, opts.cwd) : [];

      if (acMode && items.length > 0 && (key.upArrow || key.downArrow)) {
        const delta = key.upArrow ? -1 : 1;
        st.setAutocompleteSelectedIdx(
          (st.autocompleteSelectedIdx + delta + items.length) % items.length,
        );
        return;
      }
      if (acMode && key.escape) {
        st.setAutocompleteMode(null);
        st.setAutocompleteSelectedIdx(0);
        return;
      }
      if (key.escape && doctorOutput) {
        setDoctorOutput(null);
        return;
      }
      if (key.escape) {
        // Esc peels the newest queued prompt back into the input line for
        // editing; with an empty queue it interrupts the running turn.
        const popped = st.popQueuedInput();
        if (popped !== null) {
          st.setInput(popped);
          return;
        }
        if (st.running) {
          abortRef.current?.abort();
          return;
        }
      }
      if (acMode && items.length > 0 && key.tab) {
        acceptAutocomplete(items[Math.min(st.autocompleteSelectedIdx, items.length - 1)]!);
        return;
      }
      if (acMode && items.length > 0 && key.return) {
        // Enter submits when the typed token already matches the highlighted
        // item exactly; otherwise it accepts the completion in place.
        const item = items[Math.min(st.autocompleteSelectedIdx, items.length - 1)]!;
        const token = acMode === 'slash' ? text.slice(1) : (/^@(\S*)/.exec(text)?.[1] ?? '');
        if (item.name !== token) {
          acceptAutocomplete(item);
          return;
        }
      }
      if (acMode && key.tab) return;

      if (key.return) {
        const value = readInput();
        if (value.trim().length === 0) return;
        handleSubmit(value);
        return;
      }
      if (key.tab) {
        const expanded = autocomplete(text);
        if (expanded !== null) st.setInput(expanded);
        return;
      }
      if (key.meta && key.backspace) {
        const edit = deleteWordBefore(text, cursor);
        syncAutocomplete(edit.text);
        st.setInput(edit.text, edit.cursor);
        return;
      }
      if (key.backspace) {
        const edit = deleteBackward(text, cursor, 1);
        syncAutocomplete(edit.text);
        if (historyNav.idx !== null) setHistoryNav({ ...historyNav, idx: null });
        st.setInput(edit.text, edit.cursor);
        return;
      }
      if (key.delete) {
        const edit = deleteForward(text, cursor, 1);
        if (historyNav.idx !== null) setHistoryNav({ ...historyNav, idx: null });
        st.setInput(edit.text, edit.cursor);
        syncAutocomplete(edit.text);
        return;
      }
      if (key.leftArrow || key.rightArrow) {
        // Ctrl/Alt/Shift+arrow chords belong to the keybinding registry
        // (panel resize, session switch); bare arrows move the cursor.
        if (key.ctrl || key.meta || key.shift) return;
        st.setCursor(clampCursor(text, key.leftArrow ? cursor - 1 : cursor + 1));
        return;
      }
      if (key.upArrow && !key.meta && !key.ctrl) {
        // Alt+Up scrolls the message stream; bare Up walks input history —
        // unless the explorer owns the arrows (visible + input empty).
        if (explorerNavActive()) return;
        const next = historyUp(historyNav, text);
        setHistoryNav({ list: next.list, idx: next.idx, draft: next.draft });
        st.setInput(next.value);
        return;
      }
      if (key.downArrow && !key.meta && !key.ctrl) {
        if (explorerNavActive()) return;
        const next = historyDown(historyNav);
        setHistoryNav({ list: next.list, idx: next.idx, draft: next.draft });
        st.setInput(next.value);
        return;
      }
      // Text-editing chords. Ctrl+E/B/F/K/U/W are bound to panel actions in
      // the keybinding registry, so only unbound chords are used here.
      if (key.ctrl && chunk === 'a') {
        st.setCursor(0);
        return;
      }
      if (key.meta && chunk === 'b') {
        st.setCursor(wordStartBefore(text, cursor));
        return;
      }
      if (key.meta && chunk === 'f') {
        st.setCursor(wordEndAfter(text, cursor));
        return;
      }
      if (key.meta && chunk === 'd') {
        const edit = deleteWordAfter(text, cursor);
        st.setInput(edit.text, edit.cursor);
        return;
      }
      if (chunk === '?' && text.length === 0 && !key.ctrl && !key.meta) {
        setOverlay('help');
        return;
      }
      if (chunk && !special && !key.ctrl && !key.meta) {
        const edit = insertAt(text, cursor, chunk);
        syncAutocomplete(edit.text);
        if (historyNav.idx !== null) setHistoryNav({ ...historyNav, idx: null });
        st.setInput(edit.text, edit.cursor);
      }
    },
    { isActive: overlay === 'none' && !pendingPermission && !pendingPlan },
  );

  useInput(
    (_inputChar, key) => {
      if (key.escape) setOverlay('none');
    },
    { isActive: overlay !== 'none' },
  );

  function readInput(): string {
    const v = useCliStore.getState().input;
    useCliStore.getState().setInput('');
    return v;
  }

  const pushInfo = (text: string): void => {
    pushMessage({ kind: 'info', id: useCliStore.getState().newId(), text, at: Date.now() });
  };
  const pushError = (message: string): void => {
    pushMessage({ kind: 'error', id: useCliStore.getState().newId(), message, at: Date.now() });
  };

  /** Inline `contextFiles` contents into the outgoing user message (best-effort),
   *  plus the content of any `@path` mention typed into the prompt. */
  const withContextFiles = async (text: string): Promise<string> => {
    const blocks: string[] = [];
    if (contextFiles.length > 0) {
      for (const rel of contextFiles) {
        const safePath = escapeContextFileAttribute(rel);
        const result = await readWorkspaceContextFile(rel, opts.cwd);
        if (result.kind === 'file') {
          blocks.push(`<context_file path="${safePath}">\n${result.content}\n</context_file>`);
        } else {
          blocks.push(`<context_file path="${safePath}" error="${result.reason}"/>`);
        }
      }
    }
    const agents = subagents.map((a) => a.name);
    const mentions = await resolveMentions(text, opts.cwd, agents);
    const summary = mentionSummary(mentions);
    if (summary.length > 0) pushInfo(summary);
    for (const m of mentions) {
      if (m.block) blocks.push(m.block);
    }
    if (opts.retrieveSnippets) {
      try {
        const snippets = await opts.retrieveSnippets(text);
        if (snippets) blocks.push(`<retrieved_snippets>\n${snippets}\n</retrieved_snippets>`);
      } catch {
        // retrieval never breaks a turn
      }
    }
    return blocks.length > 0 ? `${text}\n\n${blocks.join('\n')}` : text;
  };

  /** Open the project session store, run `fn`, and close it. */
  const withStore = async <T,>(fn: (store: SessionStore) => Promise<T>): Promise<T> => {
    if (opts.sessionStore) return fn(opts.sessionStore);
    const sessions = await import('@helion/sessions');
    const { ensureProjectSessionsDir } = await import('../lib/paths.js');
    const store = new sessions.SessionStore(ensureProjectSessionsDir(opts.cwd));
    try {
      await store.init();
      return await fn(store);
    } finally {
      await store.close();
    }
  };

  async function handleSubmit(text: string): Promise<void> {
    if (exitingRef.current) return;
    setHistoryNav({ list: [text, ...historyNav.list], idx: null, draft: '' });
    const parsed = parseCommand(text);
    if (parsed) {
      // Commands run immediately, even mid-run: /stop, /model, panel toggles
      // and the rest check the running state themselves.
      await runSlashCommand(parsed.name, parsed.args);
      return;
    }
    // A prompt typed while the agent works is queued, not dropped; it is sent
    // automatically when the current turn settles (see the finally below).
    // The check and the lock are synchronous, so no keypress can interleave.
    if (submitRef.current || useCliStore.getState().running) {
      useCliStore.getState().enqueueInput(text);
      const n = useCliStore.getState().queuedInputs.length;
      pushInfo(`queued (${n} in line) — sent when the current turn finishes; Esc to peel back`);
      return;
    }
    if (!controller.currentProvider) {
      pushMessage({
        kind: 'error',
        id: useCliStore.getState().newId(),
        message:
          'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.',
        at: Date.now(),
      });
      return;
    }
    submitRef.current = true;
    const userMsg: Message = { role: 'user', content: await withContextFiles(text) };
    pushMessage({ kind: 'user', id: useCliStore.getState().newId(), text, at: Date.now() });
    useCliStore.getState().appendHistory(userMsg);
    setRunning(true);
    setTerminalTitle('Helion — working…');
    const startedAt = Date.now();
    const ac = new AbortController();
    abortRef.current = ac;
    const agent = buildAgent({
      provider: controller.currentProvider,
      tools: opts.tools,
      systemPrompt: opts.systemPrompt,
      ...(opts.rules ? { rules: opts.rules } : {}),
      cwd: opts.cwd,
      env: opts.env,
      abortSignal: ac.signal,
      sessionId,
      ...(opts.sessionStore ? { sessionStore: opts.sessionStore } : {}),
      ...(opts.repoMap ? { repoMap: opts.repoMap } : {}),
      ...(opts.plan !== undefined ? { plan: opts.plan } : {}),
      permissions: engineForTurn(),
      relatedFilesProvider: createRelatedFilesProvider(() => ({
        history: [...history],
        cwd: opts.cwd,
      })),
      onPermissionRequest: (request: PermissionAction) =>
        new Promise<PermissionAnswer>((resolve) => {
          ringBell();
          const id = useCliStore.getState().newId();
          const argsJson = describePermissionArguments(request);
          useCliStore.getState().enqueuePermission({
            id,
            tool: request.kind,
            detail: describePermission(request),
            workspace: opts.cwd,
            ...(argsJson !== undefined ? { argsJson } : {}),
            resolve: (decision) => resolve(decision),
          });
        }),
    });
    // With a session store the run loop rebuilds history from persisted
    // messages AND appends initialMessages to the store — so pass only the
    // new turn. Without a store, pass the full in-memory history.
    const initial = opts.sessionStore ? [userMsg] : [...history, userMsg];
    let errored = false;
    try {
      for await (const ev of agent.run(initial)) {
        applyEvent(ev);
      }
    } catch (err) {
      errored = true;
      pushError(messageOf(err));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      submitRef.current = false;
      setRunning(false);
      setTerminalTitle('Helion');
      if (errored || Date.now() - startedAt >= BELL_AFTER_MS) ringBell();
      // Send the oldest queued follow-up once the turn has settled. An
      // interrupt keeps the queue (Esc peels entries back) — auto-sending
      // right after the user stopped the agent would take them by surprise.
      if (!exitingRef.current && !ac.signal.aborted) {
        const queued = useCliStore.getState().shiftQueuedInput();
        if (queued !== null) void handleSubmit(queued);
      }
    }
  }

  async function executePlan(steps: PlanStep[]): Promise<void> {
    if (useCliStore.getState().running) return;
    if (!controller.currentProvider) {
      pushMessage({
        kind: 'error',
        id: useCliStore.getState().newId(),
        message:
          'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.',
        at: Date.now(),
      });
      return;
    }
    pushMessage({
      kind: 'info',
      id: useCliStore.getState().newId(),
      text: 'plan approved — executing',
      at: Date.now(),
    });
    setRunning(true);
    setTerminalTitle('Helion — executing plan…');
    const startedAt = Date.now();
    const ac = new AbortController();
    abortRef.current = ac;
    const executor = new PlanExecutor({
      provider: controller.currentProvider,
      tools: opts.tools,
      systemPrompt: opts.systemPrompt,
      ...(opts.rules ? { rules: opts.rules } : {}),
      cwd: opts.cwd,
      env: opts.env,
      abortSignal: ac.signal,
      sessionId,
      ...(opts.sessionStore ? { sessionStore: opts.sessionStore } : {}),
      permissions: engineForTurn(),
      onPermissionRequest: (request: PermissionAction) =>
        new Promise<PermissionAnswer>((resolve) => {
          ringBell();
          const id = useCliStore.getState().newId();
          useCliStore.getState().enqueuePermission({
            id,
            tool: request.kind,
            detail: describePermission(request),
            resolve: (decision) => resolve(decision),
          });
        }),
    });
    try {
      for await (const ev of executor.runSteps('pending', steps)) {
        applyEvent(ev);
      }
      pushMessage({
        kind: 'info',
        id: useCliStore.getState().newId(),
        text: 'plan complete',
        at: Date.now(),
      });
    } catch (err) {
      pushError(messageOf(err));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setRunning(false);
      setTerminalTitle('Helion');
      if (Date.now() - startedAt >= BELL_AFTER_MS) ringBell();
      useCliStore.getState().setExecutingPlan(false);
      if (!exitingRef.current && !ac.signal.aborted) {
        const queued = useCliStore.getState().shiftQueuedInput();
        if (queued !== null) void handleSubmit(queued);
      }
    }
  }

  async function runSlashCommand(name: string, args: string): Promise<void> {
    // A new command replaces the previous doctor/mcp output.
    setDoctorOutput(null);
    const cmd = findCommand(name);
    if (!cmd) {
      // Not a built-in: try custom commands (.helion/commands/*.md and user
      // config). Lookup is case-insensitive so /Deploy matches deploy.md;
      // commands-loader keys keep the filename case, hence the scan.
      const { loadCustomCommands, renderCommand } = await import('../lib/commands-loader.js');
      const loaded = await loadCustomCommands({ cwd: opts.cwd });
      const lower = name.toLowerCase();
      let custom = loaded.commands.get(lower);
      if (!custom) {
        for (const [key, value] of loaded.commands.entries()) {
          if (key.toLowerCase() === lower) {
            custom = value;
            break;
          }
        }
      }
      if (custom) {
        const rendered = await renderCommand(custom, args, opts.cwd);
        await handleSubmit(rendered.text);
        return;
      }
      pushMessage({
        kind: 'error',
        id: useCliStore.getState().newId(),
        message: `unknown command: /${name} (try /help)`,
        at: Date.now(),
      });
      return;
    }
    switch (cmd.name) {
      case 'help':
        setOverlay('help');
        break;
      case 'model': {
        const target = args.trim();
        if (!target) {
          const st = useCliStore.getState();
          pushInfo(
            `model: ${st.model} (${st.providerId}) — use /model <name> or /models to switch`,
          );
          break;
        }
        await applyModel(target);
        break;
      }
      case 'compact': {
        const model = useCliStore.getState().model;
        const window = getContextWindow(model);
        const used = stats.inputTokens + stats.outputTokens;
        pushInfo(
          `context: ${formatTokens(used)} of ${formatTokens(window)} used over ${history.length} turns — compaction is automatic when the window fills (no manual trigger needed)`,
        );
        break;
      }
      case 'clear':
        await runExtendedCommand('new', '');
        break;
      case 'usage':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `usage: in=${stats.inputTokens} out=${stats.outputTokens} cost=$${stats.costUsd.toFixed(4)} steps=${stats.steps}`,
          at: Date.now(),
        });
        break;
      case 'cost':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `cost: $${stats.costUsd.toFixed(4)} this session`,
          at: Date.now(),
        });
        break;
      case 'copy': {
        const cst = useCliStore.getState();
        const target = parseCopyTarget(args);
        const text = extractCopyText(cst.messages, target, {
          sessionId: cst.sessionId,
          model: cst.model,
        });
        if (text === null || text.length === 0) {
          pushInfo(
            target === 'last'
              ? 'nothing to copy yet — no assistant response in this session'
              : target === 'tool'
                ? 'no tool output to copy yet'
                : target === 'user'
                  ? 'no prompt to copy yet'
                  : 'transcript is empty — nothing to copy',
          );
          break;
        }
        const copied = await copyToClipboard(text);
        const label =
          target === 'last'
            ? 'the last response'
            : target === 'all'
              ? `the transcript (${text.length} chars)`
              : `the last ${target} message`;
        pushInfo(
          copied === 'copied'
            ? `copied ${label} to the clipboard`
            : 'could not copy — no clipboard helper or OSC 52 support',
        );
        break;
      }
      case 'export': {
        const est = useCliStore.getState();
        const md = renderTranscript(est.messages, { sessionId: est.sessionId, model: est.model });
        const { promises: fsp } = await import('node:fs');
        const { default: path } = await import('node:path');
        const raw = args.trim() || `helion-${est.sessionId}.md`;
        const joined = path.isAbsolute(raw) ? raw : path.join(opts.cwd, raw);
        const outPath = joined.endsWith('.md') ? joined : `${joined}.md`;
        await fsp.writeFile(outPath, md, 'utf8');
        pushInfo(`transcript exported to ${outPath}`);
        break;
      }
      case 'doctor': {
        const fn = opts.doctorFn ?? (() => runDoctor({ cwd: opts.cwd }));
        const r = await fn();
        setDoctorOutput(formatReport(r));
        break;
      }
      case 'mcp': {
        const summaries = opts.mcpSummariesProvider ? opts.mcpSummariesProvider() : [];
        setDoctorOutput(formatMcpList(summaries));
        break;
      }
      case 'perf': {
        const frames = animationLoop.perfMetrics();
        const m = useCliStore.getState().lastRunMetrics;
        const agent = m
          ? `\nlast agent run: ${m.duration_ms}ms over ${m.steps} step(s)\n` +
            `  model: ${m.model.calls} call(s), ${m.model.duration_ms}ms ` +
            `(p50 ${m.model.p50_ms}ms, p95 ${m.model.p95_ms}ms)\n` +
            `  tools: ${m.tools.calls} call(s), ${m.tools.duration_ms}ms ` +
            `(p50 ${m.tools.p50_ms}ms, p95 ${m.tools.p95_ms}ms), ` +
            `approval wait ${m.tools.approval_wait_ms}ms\n` +
            `  permissions: ${m.permissions.checks} check(s), ` +
            `${m.permissions.prompts} prompt(s), ${m.permissions.denials} denied ` +
            `(p95 wait ${m.permissions.p95_wait_ms}ms)\n` +
            `  context: ${m.context.duration_ms}ms, compaction ${m.context.compaction_ms}ms`
          : '\nlast agent run: no metrics yet';
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `render backend: ${renderCore.backend}
fps: ${frames.fps} (frame ${frames.renderTimeMs}ms, p95 ${frames.p95RenderTimeMs}ms, latency ${frames.frameLatencyMs}ms)
dirty rows: ${frames.dirtyRows}, cache hit: ${Math.round(frames.cacheHitRate * 100)}%
subscribers: ${animationLoop.subscriberCount}, mode: ${animationLoop.scheduler.modeNow()}
clock: ${animationLoop.clock.now().toFixed(0)}ms @ ${animationLoop.clock.frameCount()} ticks${agent}`,
          at: Date.now(),
        });
        break;
      }
      case 'theme': {
        const arg = args.trim();
        if (!arg) {
          const current = themeRegistry.currentId();
          const list = themeRegistry
            .list()
            .map((t) => (t.id === current ? `* ${t.name}` : `  ${t.name}`))
            .join('\n');
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: `themes:\n${list}`,
            at: Date.now(),
          });
          break;
        }
        const target = themeRegistry.get(arg);
        if (!target) {
          const ids = themeRegistry
            .list()
            .map((t) => t.id)
            .join(', ');
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `unknown theme: ${arg}. Available: ${ids}`,
            at: Date.now(),
          });
          break;
        }
        applyTheme(target.id);
        useCliStore.getState().setThemeId(target.id);
        await saveTheme();
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `theme switched to ${target.name}`,
          at: Date.now(),
        });
        break;
      }
      case 'git-status': {
        const res = await gitStatus(opts.cwd);
        if (!res.ok) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `git-status failed: ${res.stderr.trim() || 'not a git repo'}`,
            at: Date.now(),
          });
        } else {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: res.stdout.trim() || '(working tree clean)',
            at: Date.now(),
          });
        }
        break;
      }
      case 'git-diff': {
        const pathArg = args.trim();
        const res = pathArg ? await gitDiff(opts.cwd, pathArg) : await gitDiff(opts.cwd);
        if (!res.ok) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `git-diff failed: ${res.stderr.trim() || 'not a git repo'}`,
            at: Date.now(),
          });
        } else {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: res.stdout.trim() || '(no changes)',
            at: Date.now(),
          });
        }
        break;
      }
      case 'git-log': {
        const res = await gitLog(opts.cwd, 20);
        if (!res.ok) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `git-log failed: ${res.stderr.trim() || 'not a git repo'}`,
            at: Date.now(),
          });
        } else {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: res.stdout.trim() || '(no commits)',
            at: Date.now(),
          });
        }
        break;
      }
      case 'git-commit': {
        const message = args.trim() || 'helion checkpoint';
        const res = await gitCommit(opts.cwd, message);
        if (!res.ok) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `git-commit failed: ${res.stderr.trim() || 'not a git repo'}`,
            at: Date.now(),
          });
        } else {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: res.stdout.trim() || `committed: ${message}`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'bg': {
        const taskArg = args.trim();
        if (!taskArg) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: '/bg requires a task, e.g. /bg "refactor auth"',
            at: Date.now(),
          });
          break;
        }
        const { runBgStart } = await import('./bg-runtime.js');
        try {
          const sessionId = await runBgStart({ task: taskArg, cwd: opts.cwd });
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: `Background task started: helion/${sessionId}. Use /attach ${sessionId} to monitor.`,
            at: Date.now(),
          });
          useCliStore.getState().setBgCount(useCliStore.getState().bgCount + 1);
        } catch (err) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `/bg failed: ${messageOf(err)}`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'bg-list': {
        const { runBgList } = await import('./bg-runtime.js');
        try {
          const sessions = await runBgList({ cwd: opts.cwd });
          const running = sessions.filter((s) => s.running).length;
          const text =
            sessions.length === 0
              ? 'no background sessions'
              : sessions
                  .map((s) => `${s.running ? '●' : '○'} ${s.session_id}  ${s.cwd}`)
                  .join('\n');
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text,
            at: Date.now(),
          });
          useCliStore.getState().setBgCount(running);
        } catch (err) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `/bg-list failed: ${messageOf(err)}`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'attach': {
        const idArg = args.trim();
        if (!idArg) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: '/attach requires a session id, e.g. /attach bg_xxxx',
            at: Date.now(),
          });
          break;
        }
        const { runBgAttach } = await import('./bg-runtime.js');
        try {
          const res = await runBgAttach(
            { sessionId: idArg, cwd: opts.cwd },
            {
              // Live progress while the background run works; the final
              // transcript lands in the info message below.
              onEvent: (ev) => {
                if (ev.type === 'tool_call_start') {
                  pushInfo(`bg ${idArg}: ${ev.name}…`);
                } else if (ev.type === 'error') {
                  pushError(`bg ${idArg}: ${ev.error.message}`);
                }
              },
            },
          );
          const transcript = res.messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) =>
              m.role === 'user'
                ? `> ${String(m.content)}`
                : typeof m.content === 'string'
                  ? m.content
                  : '(assistant message)',
            )
            .join('\n');
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: `attached: ${idArg}\n${transcript || '(no transcript)'}`,
            at: Date.now(),
          });
        } catch (err) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `/attach failed: ${messageOf(err)}`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'send': {
        const space = args.search(/\s/);
        const sendId = space === -1 ? '' : args.slice(0, space);
        const sendMsg = space === -1 ? '' : args.slice(space + 1).trim();
        if (!sendId || !sendMsg) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: '/send requires a session id and a message, e.g. /send bg_xxxx also add tests',
            at: Date.now(),
          });
          break;
        }
        const { runBgSend } = await import('./bg-runtime.js');
        try {
          await runBgSend({ sessionId: sendId, message: sendMsg, cwd: opts.cwd });
          pushInfo(`sent to ${sendId}: ${sendMsg} — /attach ${sendId} to watch it work`);
        } catch (err) {
          pushMessage({
            kind: 'error',
            id: useCliStore.getState().newId(),
            message: `/send failed: ${messageOf(err)} — the session may have ended (try /bg-list)`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'exit':
      case 'quit':
        exitApp();
        return;
      case 'resume':
      case 'sessions':
      case 'new':
      case 'rename':
      case 'pin':
      case 'unpin':
      case 'init':
      case 'share':
      case 'models':
      case 'stop':
      case 'status':
      case 'context-add':
      case 'context-remove':
      case 'context-clear':
      case 'context-inspect':
      case 'undo':
      case 'redo':
      case 'diff':
      case 'workspace-save':
      case 'workspace-list':
      case 'workspace-load':
      case 'workflow':
      case 'plan':
      case 'review':
      case 'refactor':
      case 'test':
      case 'fix':
      case 'explain':
        await runExtendedCommand(cmd.name, args);
        break;
      default:
        pushError(`unknown command: /${cmd.name} (try /help)`);
    }
  }

  const workflowDepth = useRef(0);

  /** Handlers for the session/context/edit/workflow command surface. */
  async function runExtendedCommand(cmdName: string, cmdArgs: string): Promise<void> {
    const st = useCliStore.getState();
    try {
      switch (cmdName) {
        case 'sessions': {
          const list = await withStore((s) => s.list());
          if (list.length === 0) {
            pushInfo('no past sessions');
            break;
          }
          const lines = list.slice(0, 20).map((m) => {
            const pin = m.pinned ? '[pinned] ' : '  ';
            const when = new Date(m.updatedAt).toLocaleString();
            const cur = m.id === sessionId ? ' (current)' : '';
            return `${pin}${m.id}  ${m.title}  [${m.model}]  ${when}${cur}`;
          });
          pushInfo(`sessions:\n${lines.join('\n')}`);
          break;
        }
        case 'resume': {
          const id = cmdArgs.trim();
          if (!id) {
            pushError('/resume requires a session id, e.g. /resume sess_xxxx');
            break;
          }
          if (useCliStore.getState().running) {
            pushError('cannot resume while a run is in progress — stop it first with /stop');
            break;
          }
          const rec = await withStore((s) => s.load(id));
          if (!rec) {
            pushError(`no session found: ${id}`);
            break;
          }
          st.reset({
            sessionId: rec.metadata.id,
            model: st.model,
            providerId: st.providerId,
            cwd: opts.cwd,
          });
          for (const m of rec.messages) {
            if (m.role === 'system') continue;
            st.appendHistory(m);
            const display = displayFromHistory(m, () => st.newId());
            if (display) st.pushMessage(display);
          }
          pushInfo(`resumed ${rec.metadata.id} (${rec.messages.length} messages)`);
          break;
        }
        case 'new': {
          if (useCliStore.getState().running) {
            pushError(
              'cannot start a new session while a run is in progress — stop it first with /stop',
            );
            break;
          }
          const fresh = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
          undoState = null;
          undoSessionId = '';
          st.reset({ sessionId: fresh, model: st.model, providerId: st.providerId, cwd: opts.cwd });
          pushInfo(`started new session ${fresh}`);
          break;
        }
        case 'rename': {
          const title = cmdArgs.trim();
          if (!title) {
            pushError('/rename requires a title, e.g. /rename "auth refactor"');
            break;
          }
          await withStore(async (s) => {
            const rec = await s.load(sessionId);
            if (rec) {
              rec.metadata.title = title;
              await s.save(rec);
            } else {
              await s.create({ id: sessionId, cwd: opts.cwd, model: st.model, title });
            }
          });
          pushInfo(`renamed session to "${title}"`);
          break;
        }
        case 'pin':
        case 'unpin': {
          const pinned = cmdName === 'pin';
          await withStore((s) => s.setPinned(sessionId, pinned));
          pushInfo(pinned ? 'session pinned' : 'session unpinned');
          break;
        }
        case 'init': {
          const { promises: fsp } = await import('node:fs');
          const { default: path } = await import('node:path');
          const dir = path.join(opts.cwd, '.helion');
          await fsp.mkdir(path.join(dir, 'commands'), { recursive: true });
          const agentsFile = path.join(dir, 'AGENTS.md');
          let created = false;
          try {
            await fsp.access(agentsFile);
          } catch {
            await fsp.writeFile(
              agentsFile,
              '# Project conventions\n\n<!-- Add persistent conventions for Helion here. -->\n',
              'utf8',
            );
            created = true;
          }
          pushInfo(
            created
              ? `initialized ${agentsFile} (+ .helion/commands/ for custom slash commands)`
              : `${agentsFile} already exists — nothing changed`,
          );
          break;
        }
        case 'share': {
          const rec = await withStore((s) => s.load(sessionId));
          if (!rec) {
            pushError('nothing to share yet — no persisted session');
            break;
          }
          const { buildShareFile, packShareTarGz } = await import('../lib/session-share.js');
          const { default: path } = await import('node:path');
          const { version } = await import('../version.js');
          const share = buildShareFile(rec, version);
          const outPath = path.join(opts.cwd, `${sessionId}.tar.gz`);
          await packShareTarGz(share, outPath);
          pushInfo(`exported session to ${outPath}`);
          break;
        }
        case 'models': {
          const { loadModelsConfig, buildModelCycle } = await import('../lib/models-config.js');
          const loaded = await loadModelsConfig();
          const cycle = buildModelCycle(loaded.config);
          if (cycle.length === 0) {
            pushInfo(`no models configured (${loaded.source})`);
            break;
          }
          const lines = cycle.map((e, i) => `  ${i === 0 ? '*' : ' '} ${e.model}`);
          pushInfo(
            `models (${loaded.source}${loaded.path ? `: ${loaded.path}` : ''}):\n${lines.join('\n')}`,
          );
          break;
        }
        case 'stop': {
          if (!abortRef.current && !useCliStore.getState().running) {
            pushInfo('nothing to stop — no run in progress');
            break;
          }
          abortRef.current?.abort();
          pushInfo('stop requested — current run aborted');
          break;
        }
        case 'status': {
          pushInfo(
            `session: ${sessionId}\nmodel: ${st.model} (${st.providerId})\n` +
              `state: ${useCliStore.getState().running ? 'running' : 'idle'}  turns: ${history.length}  ` +
              `context files: ${contextFiles.length}  bg tasks: ${st.bgCount}`,
          );
          break;
        }
        case 'context-add': {
          const rel = cmdArgs.trim();
          if (!rel) {
            pushError('/context-add requires a path, e.g. /context-add src/index.ts');
            break;
          }
          const { promises: fsp } = await import('node:fs');
          const { default: path } = await import('node:path');
          const abs = path.resolve(opts.cwd, rel);
          const within = path.relative(opts.cwd, abs);
          if (within.startsWith('..') || path.isAbsolute(within)) {
            pushError('path is outside the workspace');
            break;
          }
          try {
            await fsp.access(abs);
          } catch {
            pushError(`file not found: ${rel}`);
            break;
          }
          if (contextFiles.includes(rel)) {
            pushInfo(`already in context: ${rel}`);
            break;
          }
          setContextFiles([...contextFiles, rel]);
          pushInfo(`added to context: ${rel}`);
          break;
        }
        case 'context-remove': {
          const rel = cmdArgs.trim();
          if (!contextFiles.includes(rel)) {
            pushInfo(`not in context: ${rel}`);
            break;
          }
          setContextFiles(contextFiles.filter((f) => f !== rel));
          pushInfo(`removed from context: ${rel}`);
          break;
        }
        case 'context-clear': {
          setContextFiles([]);
          pushInfo('context files cleared');
          break;
        }
        case 'context-inspect': {
          if (contextFiles.length === 0) {
            pushInfo('no context files (use /context-add <path>)');
            break;
          }
          const { promises: fsp } = await import('node:fs');
          const { default: path } = await import('node:path');
          const rows: string[] = [];
          let totalChars = 0;
          for (const rel of contextFiles) {
            try {
              const content = await fsp.readFile(path.resolve(opts.cwd, rel), 'utf8');
              totalChars += content.length;
              rows.push(`  ${rel}  (~${Math.ceil(content.length / 4)} tokens)`);
            } catch {
              rows.push(`  ${rel}  (unreadable)`);
            }
          }
          const window = getContextWindow(st.model);
          rows.push(`total ~${Math.ceil(totalChars / 4)} tokens of ${window} window`);
          pushInfo(`context files:\n${rows.join('\n')}`);
          break;
        }
        case 'undo':
        case 'redo': {
          const { undo, redo, buildUndoStackFromSession, newUndoRedoState } = await import(
            '../lib/undo-redo.js'
          );
          if (!undoState || undoSessionId !== sessionId) {
            undoState = newUndoRedoState();
            undoSessionId = sessionId;
            const entries = await withStore((s) => buildUndoStackFromSession(s, sessionId)).catch(
              (): Array<{ seq: number; path: string; content: string; recordedAt: number }> => [],
            );
            for (const e of entries) undoState.undoStack.push(e);
          }
          // Restores go through the jailed atomic FileStore path, with the
          // conflict gate: a file that changed after the snapshot is reported,
          // never clobbered.
          const { FileStore } = await import('@helion/fs');
          const { builtInFileStore } = await import('../lib/built-in-tools.js');
          const restoreStore = builtInFileStore() ?? (await FileStore.create(opts.cwd));
          const res =
            cmdName === 'undo'
              ? await undo(undoState, restoreStore)
              : await redo(undoState, restoreStore);
          if (res.restored) pushInfo(`${cmdName}: restored ${res.restored.path}`);
          else pushError(`${cmdName} failed: ${res.reason ?? 'nothing to apply'}`);
          break;
        }
        case 'diff': {
          const target = cmdArgs.trim();
          if (!target) {
            const entries = await withStore((s) => s.load(sessionId))
              .then((rec) => rec?.fileJournal ?? [])
              .catch(() => []);
            const last = entries[entries.length - 1];
            const res = last ? await gitDiff(opts.cwd, last.path) : await gitDiff(opts.cwd);
            if (!res.ok) pushError(`git-diff failed: ${res.stderr.trim() || 'not a git repo'}`);
            else pushInfo(res.stdout.trim() || '(no changes)');
          } else {
            const res = await gitDiff(opts.cwd, target);
            if (!res.ok) pushError(`git-diff failed: ${res.stderr.trim() || 'not a git repo'}`);
            else pushInfo(res.stdout.trim() || '(no changes)');
          }
          break;
        }
        case 'workspace-save':
        case 'workspace-list':
        case 'workspace-load': {
          const { loadWorkspaces, saveWorkspace, loadWorkspace } = await import('../lib/layout.js');
          if (cmdName === 'workspace-list') {
            const all = await loadWorkspaces();
            pushInfo(
              all.length === 0
                ? 'no saved workspaces (use /workspace-save <name>)'
                : `workspaces:\n${all.map((w) => `  ${w.name}  ${w.sessionsWidth}x${w.contextWidth}`).join('\n')}`,
            );
            break;
          }
          if (cmdName === 'workspace-save') {
            const wsName = cmdArgs.trim() || 'default';
            const entry = await saveWorkspace(wsName, {
              sessionsWidth: st.sessionsWidth,
              contextWidth: st.contextWidth,
            });
            pushInfo(
              `saved workspace "${entry.name}" (${entry.sessionsWidth}x${entry.contextWidth})`,
            );
            break;
          }
          const key = cmdArgs.trim();
          if (!key) {
            pushError('/workspace-load requires a name, e.g. /workspace-load default');
            break;
          }
          const ws = await loadWorkspace(key);
          if (!ws) {
            pushError(`unknown workspace: ${key} (try /workspace-list)`);
            break;
          }
          st.setSessionsWidth(ws.sessionsWidth);
          st.setContextWidth(ws.contextWidth);
          pushInfo(`loaded workspace "${ws.name}" (${ws.sessionsWidth}x${ws.contextWidth})`);
          break;
        }
        case 'workflow': {
          const [sub, wfName, ...rest] = cmdArgs.split(/\s+/).filter(Boolean);
          const { BUILT_IN_WORKFLOWS, resolveWorkflowTemplate } = await import('./workflow.js');
          const userWorkflows = await loadUserWorkflows();
          const all = [...BUILT_IN_WORKFLOWS, ...userWorkflows];
          if (!sub || sub === 'list') {
            const lines = all.map((w) => `  ${w.name} — ${w.description}`);
            pushInfo(`workflows:\n${lines.join('\n') || '(none)'}`);
            break;
          }
          if (sub === 'create') {
            const fp = await scaffoldUserWorkflow((wfName ?? '').trim() || 'my-workflow');
            pushInfo(`created workflow template: ${fp}`);
            break;
          }
          if (sub === 'run') {
            if (!wfName) {
              pushError('/workflow run requires a name, e.g. /workflow run review-pr');
              break;
            }
            const wf = all.find((w) => w.name === wfName);
            if (!wf) {
              pushError(`unknown workflow: ${wfName} (try /workflow list)`);
              break;
            }
            await runWorkflowSteps(wf, rest.join(' '), resolveWorkflowTemplate);
            break;
          }
          pushError('/workflow usage: /workflow <run|list|create> [name]');
          break;
        }
        case 'plan':
        case 'review':
        case 'refactor':
        case 'test':
        case 'fix':
        case 'explain': {
          const target = cmdArgs.trim() || 'the current changes';
          if (cmdName === 'review') {
            const res = await gitDiff(opts.cwd);
            const snippet = res.stdout.trim().slice(0, 4000);
            pushInfo(snippet ? `diff under review:\n${snippet}` : '(no changes to review)');
            await handleSubmit(
              'Review the diff above for bugs, style issues, and security concerns. Be specific with file:line references.',
            );
            break;
          }
          const prompts: Record<string, string> = {
            plan: `Create a step-by-step implementation plan for: ${target}. Present the plan and wait for approval before making any changes.`,
            refactor: `Analyze ${target} and suggest refactoring opportunities (readability, performance, maintainability), then implement them one at a time and run the relevant tests.`,
            test: `Write comprehensive tests for ${target}, matching the repo's existing test conventions. Cover happy paths and edge cases.`,
            fix: `Diagnose and fix the following bug: ${target}. First reproduce or locate it, explain the root cause, then implement the minimal fix with a regression test.`,
            explain: `Explain ${target} in detail: purpose, architecture, key functions, edge cases, and how it fits into the larger codebase.`,
          };
          await handleSubmit(prompts[cmdName] ?? target);
          break;
        }
        default:
          pushError(`unknown command: /${cmdName} (try /help)`);
      }
    } catch (err) {
      pushError(`/${cmdName} failed: ${messageOf(err)}`);
    }
  }

  /** Load user workflows from ~/.config/helion/workflows/*.json (best-effort). */
  async function loadUserWorkflows(): Promise<
    Array<{
      name: string;
      description: string;
      steps: Array<{ action: 'command' | 'prompt'; value: string }>;
    }>
  > {
    try {
      const { promises: fsp } = await import('node:fs');
      const { default: path } = await import('node:path');
      const { defaultConfigDir } = await import('../lib/paths.js');
      const dir = path.join(defaultConfigDir(), 'workflows');
      const files = await fsp.readdir(dir).catch(() => []);
      const out: Array<{
        name: string;
        description: string;
        steps: Array<{ action: 'command' | 'prompt'; value: string }>;
      }> = [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const raw = await fsp.readFile(path.join(dir, f), 'utf8');
          const parsed = JSON.parse(raw) as {
            name?: string;
            description?: string;
            steps?: Array<{ action?: string; value?: string }>;
          };
          if (typeof parsed.name !== 'string' || !Array.isArray(parsed.steps)) continue;
          out.push({
            name: parsed.name,
            description: typeof parsed.description === 'string' ? parsed.description : '',
            steps: parsed.steps
              .filter(
                (s) =>
                  (s.action === 'command' || s.action === 'prompt') && typeof s.value === 'string',
              )
              .map((s) => ({ action: s.action as 'command' | 'prompt', value: s.value as string })),
          });
        } catch {
          // skip malformed workflow files
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  async function scaffoldUserWorkflow(newName: string): Promise<string> {
    const { promises: fsp } = await import('node:fs');
    const { default: path } = await import('node:path');
    const { defaultConfigDir } = await import('../lib/paths.js');
    const dir = path.join(defaultConfigDir(), 'workflows');
    await fsp.mkdir(dir, { recursive: true });
    const safe = newName.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'my-workflow';
    const fp = path.join(dir, `${safe}.json`);
    const template = {
      name: safe,
      description: 'Describe what this workflow does',
      steps: [
        { action: 'prompt', value: 'Do the first thing for {{target}}' },
        { action: 'command', value: '/git-diff' },
      ],
    };
    await fsp.writeFile(fp, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
    return fp;
  }

  async function runWorkflowSteps(
    wf: { name: string; steps: Array<{ action: string; value: string }> },
    target: string,
    resolve: (value: string, target?: string) => string,
  ): Promise<void> {
    if (workflowDepth.current >= 3) {
      pushError('workflow nesting too deep — refusing to recurse');
      return;
    }
    workflowDepth.current += 1;
    try {
      pushInfo(`running workflow: ${wf.name} (${wf.steps.length} steps)`);
      for (const step of wf.steps) {
        const value = resolve(step.value, target || undefined);
        if (step.action === 'command') {
          const body = value.trim().replace(/^\//, '');
          const space = body.search(/\s/);
          const stepName = space === -1 ? body : body.slice(0, space);
          const stepArgs = space === -1 ? '' : body.slice(space + 1).trim();
          if (stepName === 'workflow') {
            pushError('workflows cannot nest /workflow — skipping step');
            continue;
          }
          const found = findCommand(stepName);
          if (!found) {
            pushError(`workflow step references unknown command: /${stepName} — skipping`);
            continue;
          }
          await runSlashCommand(found.name, stepArgs);
        } else {
          await handleSubmit(value);
        }
        if (useCliStore.getState().running) break;
      }
    } finally {
      workflowDepth.current -= 1;
    }
  }

  const agentStatus: AgentStatus = running
    ? 'running'
    : pendingPermission || pendingPlan
      ? 'waiting'
      : exitReason === 'completed'
        ? 'complete'
        : exitReason === 'error'
          ? 'failed'
          : 'idle';
  const showWelcome = messages.length === 0 && !running && !pendingPermission && overlay === 'none';

  // Built fresh each render: the closures capture render-local state, so a
  // memo here would either lie about its deps or never hit. ~40 entries, cheap.
  const paletteItems: PaletteItem[] = (() => {
    const items: PaletteItem[] = [];
    for (const cmd of COMMANDS) {
      items.push({
        id: `cmd:${cmd.name}`,
        label: `/${cmd.name}`,
        description: cmd.description,
        category: cmd.category.charAt(0).toUpperCase() + cmd.category.slice(1),
        action: () => {
          setOverlay('none');
          void runSlashCommand(cmd.name, '');
        },
      });
    }
    items.push(
      {
        id: 'new-session',
        label: 'New Session',
        description: 'Start a new session',
        category: 'Sessions',
        action: () => {
          setOverlay('none');
          exitApp();
        },
      },
      {
        id: 'toggle-sessions',
        label: 'Toggle Sessions Panel',
        description: 'Show/hide the sessions sidebar',
        category: 'Sessions',
        action: () => {
          setOverlay('none');
          toggleSessions();
        },
      },
      {
        id: 'toggle-context',
        label: 'Toggle Context Panel',
        description: 'Show/hide context details',
        category: 'System',
        action: () => {
          setOverlay('none');
          toggleContext();
        },
      },
    );
    return items;
  })();

  const chatPane = (
    <Box flexDirection="column" flexGrow={1}>
      {showWelcome && overlay === 'none' ? (
        <WelcomePanel
          cwd={opts.cwd}
          sessionId={sessionId}
          {...(opts.branch ? { branch: opts.branch } : {})}
          {...(opts.recentSessions ? { recentSessions: opts.recentSessions } : {})}
          toolsCount={opts.tools.length}
          agentsCount={subagents.length}
          disabled={running}
        />
      ) : (
        <>
          <AgentBadge status={agentStatus} />
          <Header
            cwd={opts.cwd}
            sessionId={sessionId}
            model={liveModel}
            {...(opts.branch ? { branch: opts.branch } : {})}
            contextTokens={stats.inputTokens + stats.outputTokens}
            agentCount={running ? 1 : 0}
            plan={opts.plan ?? false}
          />
          <MessageStream />
        </>
      )}
      {doctorOutput && (
        <Box flexDirection="column" paddingX={1} marginY={1}>
          <Text color={theme.textPrimary('')} bold>
            doctor
          </Text>
          <Text color={theme.textSecondary('')}>{doctorOutput}</Text>
        </Box>
      )}
      <PermissionPrompt onResolved={() => undefined} />
      <PlanPrompt
        onApprove={(steps) => {
          void executePlan(steps);
        }}
        onReject={() => {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: 'plan rejected',
            at: Date.now(),
          });
        }}
      />
      {!showWelcome && (
        <InputBox
          disabled={running || pendingPermission !== null || pendingPlan !== null || executingPlan}
          placeholder="Describe the next step…"
        />
      )}
    </Box>
  );

  const { stdout } = useStdout();
  // Clamp side panels to the live terminal width so narrow terminals keep a
  // usable chat column (same helper as MessageStream's height estimates).
  const panels = clampPanelWidths({
    columns: stdout.columns ?? 80,
    sessionsWidth,
    contextWidth,
    showSessions: showSessions || showExplorer,
    showContext,
  });

  const layoutProps = {
    sessions: showSessions ? (
      <SessionsPanel
        width={panels.sessions}
        {...(opts.recentSessions ? { sessions: opts.recentSessions } : {})}
      />
    ) : (
      <ExplorerPanel cwd={opts.cwd} width={panels.sessions} interactive={explorerNavActive()} />
    ),
    chat: chatPane,
    context: <ContextPanel width={panels.context} />,
    footer: <Footer />,
    sessionsState: (showSessions || showExplorer ? 'expanded' : 'collapsed') as
      | 'expanded'
      | 'collapsed',
    contextState: (showContext ? 'expanded' : 'collapsed') as 'expanded' | 'collapsed',
    sessionsWidth: panels.sessions,
    contextWidth: panels.context,
  };

  const renderLayout = (overlayNode?: React.ReactNode): React.ReactElement => (
    <ErrorBoundary>
      <ThreePanelLayout {...layoutProps} {...(overlayNode ? { overlay: overlayNode } : {})} />
    </ErrorBoundary>
  );

  if (overlay === 'command-palette') {
    return renderLayout(
      <CommandPalette
        items={paletteItems}
        onSelect={(item) => item.action()}
        onDismiss={() => setOverlay('none')}
      />,
    );
  }

  if (overlay === 'search') {
    return renderLayout(
      <GlobalSearch
        sessions={opts.recentSessions ?? []}
        commands={COMMANDS.map((c) => ({ name: c.name, description: c.description }))}
        onSelectSession={(id) => {
          setOverlay('none');
          void runSlashCommand('resume', id);
        }}
        onSelectCommand={(name) => {
          setOverlay('none');
          void runSlashCommand(name, '');
        }}
        onDismiss={() => setOverlay('none')}
      />,
    );
  }

  if (overlay === 'diff') {
    return renderLayout(
      <DiffOverlay
        onDismiss={() => {
          setOverlay('none');
          clearDiffs();
        }}
      />,
    );
  }

  if (overlay === 'help') {
    return renderLayout(<HelpOverlay onDismiss={() => setOverlay('none')} />);
  }

  if (overlay === 'workspace') {
    return renderLayout(<WorkspacePanel onDismiss={() => setOverlay('none')} />);
  }

  return (
    <Box flexDirection="column" flexGrow={1}>
      {renderLayout()}
      {autocompleteMode && (
        <InlineAutocomplete
          items={acCandidates(autocompleteMode, input, subagents, opts.cwd)}
          selectedIdx={autocompleteSelectedIdx}
        />
      )}
    </Box>
  );
}

function ContextMeter({
  usedTokens,
  model,
}: {
  usedTokens: number;
  model: string;
}): React.ReactElement {
  const theme = useTheme();
  const contextWindow = getContextWindow(model);
  return (
    <Text>
      <Text color={theme.textSecondary('')}>
        {formatTokens(usedTokens)} / {formatTokens(contextWindow)} tok
      </Text>
    </Text>
  );
}

function autonomyDescription(level: 'off' | 'low' | 'medium' | 'high'): string {
  switch (level) {
    case 'off':
      return 'you control all actions';
    case 'low':
      return 'allow file edits and read-only tools';
    case 'medium':
      return 'allow reversible commands';
    case 'high':
      return 'allow all actions';
  }
}

const InlineAutocomplete = memo(function InlineAutocomplete({
  items,
  selectedIdx,
}: {
  items: AcItem[];
  selectedIdx: number;
}): React.ReactElement | null {
  const theme = useTheme();
  const { stdout } = useStdout();
  if (items.length === 0) return null;
  const idx = Math.min(Math.max(selectedIdx, 0), items.length - 1);

  // Cap rows to the terminal height; the window follows the selection.
  const maxVisible = Math.max(4, (stdout.rows ?? 40) - 10);
  const winStart = Math.max(0, Math.min(idx - 2, Math.max(0, items.length - maxVisible)));
  const visible = items.slice(winStart, winStart + maxVisible);
  const hiddenAbove = winStart;
  const hiddenBelow = items.length - winStart - visible.length;

  const categories = new Map<string, AcItem[]>();
  for (const item of visible) {
    const list = categories.get(item.cat) ?? [];
    list.push(item);
    categories.set(item.cat, list);
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {hiddenAbove > 0 && (
        <Text color={theme.textMuted('')} dimColor>
          {' '}
          {'\u22EE'} {hiddenAbove} more above
        </Text>
      )}
      {[...categories.entries()].map(([cat, catItems]) => (
        <Box key={cat} flexDirection="column">
          <Text color={theme.textMuted('')} dimColor>
            {' '}
            [{cat}]
          </Text>
          {catItems.map((item) => {
            const globalIdx = items.indexOf(item);
            const selected = globalIdx === idx;
            return (
              <Box key={item.name} paddingLeft={1}>
                <Text color={selected ? theme.accent('') : theme.textSecondary('')}>
                  {selected ? '\u25B8 ' : '  '}
                </Text>
                <Text color={selected ? theme.textPrimary('') : theme.textSecondary('')}>
                  {item.kind === 'slash' ? '/' : '@'}
                  {item.name}
                </Text>
                <Text color={theme.textMuted('')}> {item.desc}</Text>
              </Box>
            );
          })}
        </Box>
      ))}
      {hiddenBelow > 0 && (
        <Text color={theme.textMuted('')} dimColor>
          {' '}
          {'\u22EE'} {hiddenBelow} more below
        </Text>
      )}
    </Box>
  );
});

function Header({
  cwd,
  sessionId,
  model,
  branch,
  contextTokens,
  agentCount,
  plan,
}: {
  cwd: string;
  sessionId: string;
  model: string;
  branch?: string;
  contextTokens: number;
  agentCount: number;
  plan: boolean;
}) {
  const project = path.basename(cwd) || cwd;
  const theme = useTheme();
  // Collapse the right side progressively so narrow terminals don't wrap.
  const { stdout } = useStdout();
  const columns = stdout.columns ?? 80;
  return (
    <Box paddingX={1} flexDirection="row" justifyContent="space-between">
      <Text>
        <Text color={theme.textPrimary('')} bold>
          {project}
        </Text>
        <Text color={theme.textMuted('')}> · {model}</Text>
        {plan && (
          <Text color={theme.accent('')} bold>
            {' · plan'}
          </Text>
        )}
      </Text>
      <Text color={theme.textMuted('')}>
        {columns < 60 ? (
          sessionId.slice(0, 10)
        ) : (
          <>
            {branch ?? '—'} · {sessionId.slice(0, 10)} ·{' '}
            <ContextMeter usedTokens={contextTokens} model={model} />
            {columns >= 80 && (
              <>
                {' '}
                · {agentCount} agent{agentCount === 1 ? '' : 's'}
              </>
            )}
          </>
        )}
      </Text>
    </Box>
  );
}
