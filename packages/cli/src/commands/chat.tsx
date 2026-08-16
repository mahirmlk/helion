import path from 'node:path';
import {
  Agent,
  type Message,
  type ModelProvider,
  type PermissionAction,
  PlanAgent,
  PlanExecutor,
  type PlanStep,
  type Tool,
} from '@helion/agent-core';
import { StaticPermissionEngine } from '@helion/permissions';
import { Box, Text, useApp, useInput } from 'ink';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { type DoctorReport, formatReport, runDoctor } from '../commands/doctor.js';
import { type McpSummary, formatMcpList } from '../commands/mcp.js';
import { COMMANDS, autocomplete, findCommand, helpText, parseCommand } from '../commands/slash.js';
import { AgentBadge, type AgentStatus } from '../components/agent-badge.jsx';
import { CommandPalette, type PaletteItem } from '../components/command-palette.jsx';
import { ContextPanel } from '../components/context-panel.jsx';
import { DiffOverlay } from '../components/diff-view.jsx';
import { ExplorerPanel } from '../components/explorer-panel.jsx';
import { Footer } from '../components/footer.jsx';
import { GlobalSearch } from '../components/global-search.jsx';
import { InputBox } from '../components/input-box.jsx';
import { ThreePanelLayout } from '../components/layout.jsx';
import { MessageStream } from '../components/message-stream.jsx';
import { PermissionPrompt } from '../components/permission-prompt.jsx';
import { PlanPrompt } from '../components/plan-prompt.jsx';
import { SessionsPanel } from '../components/sessions-panel.jsx';
import { WelcomePanel, type WelcomePanelProps } from '../components/welcome-panel.jsx';
import { HelpOverlay } from '../components/help-overlay.jsx';
import { WorkspacePanel } from '../components/workspace-panel.jsx';
import { useAgent } from '../hooks/use-agent.js';
import { initKeyBindings, useKeyBindings } from '../hooks/use-keybindings.js';

import { formatTokens } from '../lib/format.js';
import { getContextWindow } from '../lib/model-context.js';
import { gitCommit, gitDiff, gitLog, gitStatus } from '../lib/git.js';
import { loadLayout, saveLayout } from '../lib/layout.js';
import { createRelatedFilesProvider } from '../lib/related-files.js';
import { animationLoop, renderCore } from '../render/runtime.js';
import { useCliStore } from '../state/store.js';
import { applyTheme, saveTheme, themeRegistry } from '../theme.js';

const SUBAGENTS = [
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

export type ChatAppOptions = {
  initialMessages: Message[];
  provider: ModelProvider | null;
  tools: Tool[];
  systemPrompt: string;
  /** Project rules / episodic memory placed at the top of the system message. */
  rules?: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  branch?: string;
  recentSessions?: WelcomePanelProps['recentSessions'];
  plan?: boolean;
  onExit?: (
    reason: 'completed' | 'aborted' | 'error' | 'max_steps' | 'budget_exceeded' | 'plan',
  ) => void;
  doctorFn?: () => Promise<DoctorReport>;
  mcpSummariesProvider?: () => McpSummary[];
};

export function ChatApp(opts: ChatAppOptions) {
  const { exit } = useApp();
  const input = useCliStore((s) => s.input);
  const setInput = useCliStore((s) => s.setInput);
  const running = useCliStore((s) => s.running);
  const history = useCliStore((s) => s.history);
  const pendingPermission = useCliStore((s) => s.pendingPermission);
  const pendingPlan = useCliStore((s) => s.pendingPlan);
  const executingPlan = useCliStore((s) => s.executingPlan);
  const sessionId = useCliStore((s) => s.sessionId);
  const exitReason = useCliStore((s) => s.exitReason);
  const returnHome = useCliStore((s) => s.returnHome);
  const stats = useCliStore((s) => s.stats);
  const messages = useCliStore((s) => s.messages);
  const showSessions = useCliStore((s) => s.showSessions);
  const showExplorer = useCliStore((s) => s.showExplorer);
  const showContext = useCliStore((s) => s.showContext);
  const overlay = useCliStore((s) => s.overlay);
  const setOverlay = useCliStore((s) => s.setOverlay);
  const applyEvent = useCliStore((s) => s.applyEvent);
  const pushMessage = useCliStore((s) => s.pushMessage);
  const setError = useCliStore((s) => s.setError);
  const setRunning = useCliStore((s) => s.setRunning);
  const toggleSessions = useCliStore((s) => s.toggleSessions);
  const toggleExplorer = useCliStore((s) => s.toggleExplorer);
  const toggleContext = useCliStore((s) => s.toggleContext);
  const resizeSessions = useCliStore((s) => s.resizeSessions);
  const resizeContext = useCliStore((s) => s.resizeContext);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const contextWidth = useCliStore((s) => s.contextWidth);
  const clearDiffs = useCliStore((s) => s.clearDiffs);
  const [historyNav, setHistoryNav] = useState<string[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [doctorOutput, setDoctorOutput] = useState<string | null>(null);
  const autocompleteMode = useCliStore((s) => s.autocompleteMode);
  const autocompleteSelectedIdx = useCliStore((s) => s.searchMode ? 0 : 0);
  const _startTime = useMemo(() => Date.now(), []);

  useEffect(() => {
    if (!process.stdout.isTTY) return;
    process.stdout.write('\u001b]11;#161616\u0007');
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

  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void controller.start(opts.initialMessages);
    void initKeyBindings();
    void loadLayout().then((cfg) => {
      useCliStore.getState().setSessionsWidth(cfg.sessionsWidth);
      useCliStore.getState().setContextWidth(cfg.contextWidth);
    });
  }, [controller, opts.initialMessages]);

  useEffect(() => {
    void saveLayout({ sessionsWidth, contextWidth });
  }, [sessionsWidth, contextWidth]);

  useEffect(() => {
    if (!exitReason) return;
    if (exitReason === 'completed') {
      const t = setTimeout(() => returnHome(), 120);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      if (opts.onExit) opts.onExit(exitReason);
      exit();
    }, 50);
    return () => clearTimeout(t);
  }, [exitReason, opts.onExit, exit, returnHome]);

  const handleKeyBinding = (action: string) => {
    if (pendingPermission) return;
    switch (action) {
      case 'commandPalette':
        if (overlay !== 'none') { setOverlay('none'); break; }
        setOverlay('command-palette');
        break;
      case 'globalSearch':
        if (overlay !== 'none') { setOverlay('none'); break; }
        setOverlay('search');
        break;
      case 'showDiff':
        if (overlay !== 'none') { setOverlay('none'); break; }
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
        const entry = useCliStore.getState().cycleModel();
        if (entry) {
          pushMessage({
            kind: 'info',
            id: useCliStore.getState().newId(),
            text: `model: ${entry.model} (${entry.providerId})`,
            at: Date.now(),
          });
        }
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
      case 'switchWorkspace':
        setOverlay(overlay === 'workspace' ? 'none' : 'workspace');
        break;
      case 'toggleDetailedView':
        useCliStore.getState().toggleDetailedView();
        break;
      case 'clearScreen':
        useCliStore.getState().reset({
          sessionId,
          model: opts.provider?.model ?? 'none',
          providerId: opts.provider?.id ?? 'none',
          cwd: opts.cwd,
        });
        break;
      case 'switchModel':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: 'model switch requested. Use /model <name> to switch.',
          at: Date.now(),
        });
        break;
      case 'newSession':
        exit();
        break;
      case 'undo':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: 'undo requested \u2014 use /undo to undo the last file edit',
          at: Date.now(),
        });
        break;
      case 'interrupt':
        if (running) controller.abort();
        else exit();
        break;
      case 'exit':
        exit();
        break;
    }
  };

  useKeyBindings(handleKeyBinding);

  useInput((inputChar, key) => {
    if (pendingPermission) return;

    const acMode = useCliStore.getState().autocompleteMode;

    if (acMode) {
      if (key.escape) {
        useCliStore.getState().setAutocompleteMode(null);
        return;
      }
      if (key.return) {
        const selIdx = useCliStore.getState().searchMode ? 0 : 0;
        if (acMode === 'slash') {
          const items = COMMANDS.filter((c) =>
            input.startsWith('/') && input.length > 1
              ? c.name.startsWith(input.slice(1))
              : true,
          );
          const cmd = items[selIdx];
          if (cmd) {
            useCliStore.getState().setAutocompleteMode(null);
            setInput('');
            void runSlashCommand(cmd.name, '');
            return;
          }
        }
        if (acMode === 'agent') {
          const query = input.startsWith('@') ? input.slice(1) : '';
          const items = SUBAGENTS.filter((a) =>
            query ? a.name.startsWith(query) : true,
          );
          const agent = items[selIdx];
          if (agent) {
            useCliStore.getState().setAutocompleteMode(null);
            setInput('');
            pushMessage({
              kind: 'info',
              id: useCliStore.getState().newId(),
              text: `@${agent.name} \u2014 ${agent.desc} (${agent.role})`,
              at: Date.now(),
            });
            return;
          }
        }
      }
      if (key.upArrow || key.downArrow) return;
      if (key.tab) return;
    }

    if (key.return) {
      const text = readInput();
      if (text.trim().length === 0) return;
      handleSubmit(text);
      return;
    }
    if (key.tab) {
      const expanded = autocomplete(input);
      if (expanded !== null) {
        setInput(expanded);
      }
      return;
    }
    if (key.backspace || key.delete) {
      setInput(input.slice(0, -1));
      return;
    }
    if (key.upArrow) {
      const next = historyNav[historyNav.length - 1];
      if (next !== undefined) {
        setInput(next);
        setHistoryNav(historyNav.slice(0, -1));
      }
      return;
    }
    if (key.downArrow) {
      return;
    }
    if (key.ctrl && inputChar === 'c') {
      if (running) controller.abort();
      else exit();
      return;
    }
    if (key.ctrl && inputChar === 'd') {
      exit();
      return;
    }
    if (inputChar && !key.ctrl && !key.meta) {
      const newInput = input + inputChar;
      setInput(newInput);
      if (inputChar === '/' && input.length === 0) {
        useCliStore.getState().setAutocompleteMode('slash');
      } else if (inputChar === '@' && input.length === 0) {
        useCliStore.getState().setAutocompleteMode('agent');
      }
    }
  });

  function readInput(): string {
    const v = useCliStore.getState().input;
    useCliStore.getState().setInput('');
    return v;
  }

  async function handleSubmit(text: string): Promise<void> {
    setHistoryNav([text, ...historyNav]);
    const parsed = parseCommand(text);
    if (parsed) {
      await runSlashCommand(parsed.name, parsed.args);
      return;
    }
    if (running) return;
    if (!controller.currentProvider) {
      pushMessage({
        kind: 'error',
        id: useCliStore.getState().newId(),
        message: 'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.',
        at: Date.now(),
      });
      return;
    }
    const userMsg: Message = { role: 'user', content: text };
    pushMessage({ kind: 'user', id: useCliStore.getState().newId(), text, at: Date.now() });
    useCliStore.getState().appendHistory(userMsg);
    setRunning(true);
    const AgentClass = opts.plan ? PlanAgent : Agent;
    const agent = new AgentClass({
      provider: controller.currentProvider,
      tools: opts.tools,
      systemPrompt: opts.systemPrompt,
      cwd: opts.cwd,
      env: opts.env,
      permissions: new StaticPermissionEngine({}),
      relatedFilesProvider: createRelatedFilesProvider(() => ({
        history: [...history],
        cwd: opts.cwd,
      })),
      onPermissionRequest: (request: PermissionAction) =>
        new Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'>(
          (resolve) => {
            const id = useCliStore.getState().newId();
            useCliStore.getState().enqueuePermission({
              id,
              tool: request.kind,
              detail: JSON.stringify(request),
              resolve: (decision) => resolve(decision),
            });
          },
        ),
    });
    try {
      for await (const ev of agent.run([...history, userMsg])) {
        applyEvent(ev);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setRunning(false);
    }
  }

  async function executePlan(steps: PlanStep[]): Promise<void> {
    if (running) return;
    if (!controller.currentProvider) {
      pushMessage({
        kind: 'error',
        id: useCliStore.getState().newId(),
        message: 'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.',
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
    const executor = new PlanExecutor({
      provider: controller.currentProvider,
      tools: opts.tools,
      systemPrompt: opts.systemPrompt,
      cwd: opts.cwd,
      env: opts.env,
      permissions: new StaticPermissionEngine({}),
      onPermissionRequest: (request: PermissionAction) =>
        new Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'>(
          (resolve) => {
            const id = useCliStore.getState().newId();
            useCliStore.getState().enqueuePermission({
              id,
              tool: request.kind,
              detail: JSON.stringify(request),
              resolve: (decision) => resolve(decision),
            });
          },
        ),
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
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setRunning(false);
      useCliStore.getState().setExecutingPlan(false);
    }
  }

  async function runSlashCommand(name: string, args: string): Promise<void> {
    const cmd = findCommand(name);
    if (!cmd) {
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
        setShowHelp(true);
        break;
      case 'model':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `model switch requested: ${args || '(current kept)'}. Configure provider factories to enable live switching.`,
          at: Date.now(),
        });
        break;
      case 'compact':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: 'compaction requested \u2014 the agent loop will compact on the next turn',
          at: Date.now(),
        });
        break;
      case 'clear':
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: 'clear requested \u2014 start a fresh session with `helion chat`',
          at: Date.now(),
        });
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
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text:
            `render backend: ${renderCore.backend}\n` +
            `fps: ${frames.fps} (frame ${frames.renderTimeMs}ms, latency ${frames.frameLatencyMs}ms)\n` +
            `dirty rows: ${frames.dirtyRows}, cache hit: ${Math.round(frames.cacheHitRate * 100)}%\n` +
            `subscribers: ${animationLoop.subscriberCount}, mode: ${animationLoop.scheduler.modeNow()}\n` +
            `clock: ${animationLoop.clock.now().toFixed(0)}ms @ ${animationLoop.clock.frameCount()} ticks`,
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
            message: `/bg failed: ${err instanceof Error ? err.message : String(err)}`,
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
            message: `/bg-list failed: ${err instanceof Error ? err.message : String(err)}`,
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
          const res = await runBgAttach({ sessionId: idArg, cwd: opts.cwd });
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
            message: `/attach failed: ${err instanceof Error ? err.message : String(err)}`,
            at: Date.now(),
          });
        }
        break;
      }
      case 'exit':
      case 'quit':
        exit();
        return;
      default:
        pushMessage({
          kind: 'info',
          id: useCliStore.getState().newId(),
          text: `/${cmd.name} ${args} (no UI handler \u2014 use a subcommand)`,
          at: Date.now(),
        });
    }
  }

  const agentStatus: AgentStatus = running
    ? 'running'
    : pendingPermission
      ? 'waiting'
      : exitReason === 'completed'
        ? 'complete'
        : exitReason === 'error'
          ? 'failed'
          : 'idle';
  const showWelcome = messages.length === 0 && !running && !pendingPermission && overlay === 'none';

  const paletteItems: PaletteItem[] = useMemo(() => {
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
          exit();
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
    // biome-ignore lint/correctness/useExhaustiveDependencies: stable store references
  }, [setOverlay, runSlashCommand, toggleSessions, toggleContext, exit]);

  const chatPane = (
    <Box flexDirection="column" flexGrow={1}>
      {showWelcome && overlay === 'none' ? (
        <WelcomePanel
          cwd={opts.cwd}
          model={opts.provider?.model ?? 'none'}
          sessionId={sessionId}
          {...(opts.branch ? { branch: opts.branch } : {})}
          {...(opts.recentSessions ? { recentSessions: opts.recentSessions } : {})}
          toolsCount={opts.tools.length}
          disabled={running}
          {...(showWelcome ? { placeholder: 'Describe your mission...' } : {})}
        />
      ) : (
        <>
          <AgentBadge status={agentStatus} />
          <Header
            cwd={opts.cwd}
            sessionId={sessionId}
            model={opts.provider?.model ?? 'none'}
            {...(opts.branch ? { branch: opts.branch } : {})}
            contextTokens={stats.inputTokens + stats.outputTokens}
            agentCount={running ? 1 : 0}
            plan={opts.plan ?? false}
          />
          <MessageStream />
        </>
      )}
      {showHelp && (
        <HelpOverlay onDismiss={() => setShowHelp(false)} />
      )}
      {doctorOutput && (
        <Box flexDirection="column" paddingX={1} marginY={1}>
          <Text color="#eeeeee" bold>
            doctor
          </Text>
          <Text color="#999999">{doctorOutput}</Text>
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
          placeholder="Describe the next step\u2026"
        />
      )}
    </Box>
  );

  const layoutProps = {
    sessions: showSessions ? <SessionsPanel /> : <ExplorerPanel cwd={opts.cwd} />,
    chat: chatPane,
    context: <ContextPanel />,
    footer: <Footer />,
    sessionsState: (showSessions || showExplorer ? 'expanded' : 'collapsed') as 'expanded' | 'collapsed',
    contextState: (showContext ? 'expanded' : 'collapsed') as 'expanded' | 'collapsed',
    sessionsWidth,
    contextWidth,
  };

  if (overlay === 'command-palette') {
    return (
      <ThreePanelLayout
        {...layoutProps}
        overlay={
          <CommandPalette
            items={paletteItems}
            onSelect={(item) => item.action()}
            onDismiss={() => setOverlay('none')}
          />
        }
      />
    );
  }

  if (overlay === 'search') {
    return (
      <ThreePanelLayout
        {...layoutProps}
        overlay={
          <GlobalSearch
            sessions={[]}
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
          />
        }
      />
    );
  }

  if (overlay === 'diff') {
    return (
      <ThreePanelLayout
        {...layoutProps}
        overlay={
          <DiffOverlay
            onDismiss={() => {
              setOverlay('none');
              clearDiffs();
            }}
          />
        }
      />
    );
  }

  if (overlay === 'help') {
    return (
      <ThreePanelLayout
        {...layoutProps}
        overlay={<HelpOverlay onDismiss={() => setOverlay('none')} />}
      />
    );
  }

  if (overlay === 'workspace') {
    return (
      <ThreePanelLayout
        {...layoutProps}
        overlay={<WorkspacePanel onDismiss={() => setOverlay('none')} />}
      />
    );
  }

  return (
    <Box flexDirection="column" flexGrow={1}>
      <ThreePanelLayout {...layoutProps} />
      {autocompleteMode && (
        <InlineAutocomplete
          mode={autocompleteMode}
          input={input}
          selectedIdx={autocompleteSelectedIdx}
          onSelect={(value) => {
            setInput(value);
            useCliStore.getState().setAutocompleteMode(null);
          }}
          onDismiss={() => useCliStore.getState().setAutocompleteMode(null)}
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
  const contextWindow = getContextWindow(model);
  return (
    <Text>
      <Text color="#999999">{formatTokens(usedTokens)} / {formatTokens(contextWindow)} tok</Text>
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
  mode,
  input,
  selectedIdx,
  onSelect,
  onDismiss,
}: {
  mode: 'slash' | 'agent';
  input: string;
  selectedIdx: number;
  onSelect: (value: string) => void;
  onDismiss: () => void;
}): React.ReactElement | null {
  const items = useMemo(() => {
    if (mode === 'slash') {
      const query = input.startsWith('/') ? input.slice(1) : '';
      return COMMANDS.filter((c) =>
        query ? c.name.startsWith(query) : true,
      ).slice(0, 12);
    }
    const query = input.startsWith('@') ? input.slice(1) : '';
    return SUBAGENTS.filter((a) =>
      query ? a.name.startsWith(query) : true,
    ).slice(0, 12);
  }, [mode, input]);

  if (items.length === 0) return null;

  const categories = new Map<string, typeof items>();
  for (const item of items) {
    const cat = mode === 'slash' ? 'Commands' : item.role;
    const list = categories.get(cat) ?? [];
    list.push(item);
    categories.set(cat, list);
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {[...categories.entries()].map(([cat, catItems]) => (
        <Box key={cat} flexDirection="column">
          <Text color="#555555" dimColor> [{cat}]</Text>
          {catItems.map((item, i) => {
            const globalIdx = items.indexOf(item);
            const selected = globalIdx === selectedIdx;
            const name = 'name' in item ? item.name : item;
            const desc = 'desc' in item ? item.desc : ('description' in item ? item.description : '');
            return (
              <Box key={name} paddingLeft={1}>
                <Text color={selected ? '#ef6f2e' : '#999999'}>
                  {selected ? '\u25B8 ' : '  '}
                </Text>
                <Text color={selected ? '#eeeeee' : '#999999'}>
                  {mode === 'slash' ? '/' : '@'}{name}
                </Text>
                <Text color="#555555"> {desc}</Text>
              </Box>
            );
          })}
        </Box>
      ))}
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
  return (
    <Box paddingX={1} flexDirection="row" justifyContent="space-between">
      <Text>
        <Text color="#eeeeee" bold>
          {project}
        </Text>
        <Text color="#555555"> · {model}</Text>
        {plan && (
          <Text color="#ef6f2e" bold>
            {' '}\u00B7 plan
          </Text>
        )}
      </Text>
      <Text color="#555555">
        {branch ?? '\u2014'} \u00B7 {sessionId.slice(0, 10)} \u00B7{' '}
        <ContextMeter usedTokens={contextTokens} model={model} /> \u00B7 {agentCount} agent{agentCount === 1 ? '' : 's'}
      </Text>
    </Box>
  );
}
