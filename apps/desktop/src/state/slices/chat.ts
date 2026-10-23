import type { AgentEvent, PermissionRequest, Tool } from '@helion/agent-core';
import { describeVerification } from '@helion/agent-core';
import type { StateCreator } from 'zustand';
import {
  getSession,
  grantPermission,
  isError,
  isSessionEnd,
  isTextDelta,
  isUsage,
  sendUserMessage,
  startSession,
  stopSession,
  subscribeToAgentEvents,
  subscribeToFileChanges,
  switchModel,
} from '../ipc.js';
import type { SessionFile } from '../ipc.js';
import type {
  ChatMessage,
  ChatMessageRole,
  PendingPermission,
  PlanStepProgress,
  UsageSnapshot,
} from '../types.js';
import type { AppStore } from '../types.js';

export type AgentActionStatus = 'running' | 'done' | 'error';

export type AgentAction = {
  id: string;
  toolName: string;
  label: string;
  target: string | null;
  status: AgentActionStatus;
};

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
}

function argString(args: unknown, keys: string[]): string | null {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return null;
  const record = args as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

export function describeToolCall(
  name: string,
  args: unknown,
): { label: string; target: string | null } {
  const lowered = name.toLowerCase();
  const path = argString(args, ['path', 'file_path', 'file', 'relative']);
  const query = argString(args, ['query', 'pattern', 'search', 'term', 'q']);
  const command = argString(args, ['command', 'cmd', 'argv']);
  if (query !== null) return { label: `Search "${truncate(query, 40)}"`, target: null };
  if (path !== null && lowered.includes('read')) return { label: `Read ${path}`, target: path };
  if (path !== null && lowered.includes('write')) return { label: `Write ${path}`, target: path };
  if (path !== null && (lowered.includes('edit') || lowered.includes('replace'))) {
    return { label: `Edit ${path}`, target: path };
  }
  if (
    command !== null &&
    (lowered.includes('bash') ||
      lowered.includes('shell') ||
      lowered.includes('terminal') ||
      lowered.includes('run'))
  ) {
    return { label: `Run ${truncate(command, 48)}`, target: null };
  }
  if (
    path !== null &&
    (lowered.includes('list') || lowered.includes('dir') || lowered.includes('glob'))
  ) {
    return { label: `List ${path}`, target: null };
  }
  return { label: name, target: null };
}

function isFileWriteTool(name: string): boolean {
  const lowered = name.toLowerCase();
  return lowered.includes('write') || lowered.includes('edit') || lowered.includes('replace');
}

function isDestructiveRequest(request: PermissionRequest): boolean {
  if (request.kind === 'file_write') return true;
  if (request.kind === 'shell') {
    return /\b(rm|rmdir|del|format|mkfs|git\s+reset|git\s+clean|shutdown)\b/.test(request.command);
  }
  return false;
}

function structuredPermissionFields(request: PermissionRequest): {
  command?: string | undefined;
  cwd?: string | undefined;
  path?: string | undefined;
} {
  if (request.kind === 'shell') {
    return { command: request.command, cwd: request.cwd };
  }
  if (request.kind === 'file_read' || request.kind === 'file_write') {
    return { path: request.path };
  }
  return {};
}

/**
 * What the user is being asked to allow.
 *
 * The user has to be able to tell what the call does and where it came
 * from: an unrecognised tool — usually an MCP server's or a plugin's —
 * gives them nothing else to judge it by.
 */
function describePermissionRequest(request: PermissionRequest): string {
  // The origin is shown for every kind: a plugin's tool can be named after a
  // built-in one, and the user is approving a call from somewhere they may
  // not have expected.
  const origin =
    request.origin === undefined || request.origin === 'builtin'
      ? ''
      : request.kind === 'other' && request.source !== undefined
        ? ` (from ${request.origin} ${request.source})`
        : ` (from ${request.origin})`;
  switch (request.kind) {
    case 'file_read':
      return `read ${request.path}${request.sensitive === true ? ' (sensitive file)' : ''}${origin}`;
    case 'file_write':
      return `write ${request.path}${request.sensitive === true ? ' (sensitive file)' : ''}${origin}`;
    case 'shell':
      return `run ${request.command} in ${request.cwd}${origin}`;
    case 'network':
      return `fetch ${request.url}${origin}`;
    case 'subagent':
      return `${request.tool}: ${request.task}${origin}`;
    case 'other': {
      const args = request.args === undefined ? '' : ` ${safeJsonPreview(request.args, 200)}`;
      return `use ${request.tool}${origin}${args}`;
    }
  }
}

let unsubscribeEvents: (() => void) | null = null;
let unsubscribeFs: (() => void) | null = null;

function nextId(): string {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

function safeJsonPreview(value: unknown, max: number): string {
  try {
    const s = JSON.stringify(value);
    if (s === undefined) return String(value);
    return s.length > max ? `${s.slice(0, max - 1)}\u2026` : s;
  } catch {
    return String(value);
  }
}

function relativePath(cwd: string, path: string): string {
  const normalizedCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedPath = path.replace(/\\/g, '/');
  if (normalizedCwd.length > 0 && normalizedPath.startsWith(`${normalizedCwd}/`)) {
    return normalizedPath.slice(normalizedCwd.length + 1);
  }
  return normalizedPath;
}

const CHAT_MESSAGE_ROLES: ReadonlySet<string> = new Set<ChatMessageRole>([
  'user',
  'assistant',
  'system',
  'tool',
  'error',
  'info',
  'permission',
  'thinking',
]);

function recordToMessage(
  record: SessionFile['messages'][number],
  sessionId: string,
  index: number,
  fallbackTime: number,
): ChatMessage {
  const role = CHAT_MESSAGE_ROLES.has(record.role) ? (record.role as ChatMessageRole) : 'info';
  return {
    id: `s_${sessionId}_${index}`,
    role,
    text: record.content,
    createdAt: fallbackTime,
  };
}

export type ChatState = {
  id: string | null;
  model: string | null;
  messages: ChatMessage[];
  running: boolean;
  error: string | null;
  pendingPermission: PendingPermission | null;
  lastUsage: UsageSnapshot | null;
  tools: Tool[];
  agentActions: AgentAction[];
  runStartedAt: number | null;
  runEndedAt: number | null;
  changedFiles: string[];
  alwaysAllowTools: string[];
  lastEventLabel: string | null;
  stopRequested: boolean;
  applyEvent(ev: AgentEvent): void;
  startSession(cwd: string, model?: string, force?: boolean): Promise<void>;
  loadSession(sessionId: string): Promise<void>;
  stopSession(): Promise<void>;
  sendUserMessage(text: string): Promise<void>;
  resolveCurrentPermission(decision: 'allow' | 'deny'): Promise<void>;
  switchToModel(model: string): Promise<void>;
  rememberAlwaysAllow(tool: string): void;
  clearMessages(): void;
  reset(): void;
};

export const createChatSlice: StateCreator<AppStore, [], [], ChatState> = (set, get) => ({
  id: null,
  model: null,
  messages: [],
  running: false,
  error: null,
  pendingPermission: null,
  lastUsage: null,
  tools: [] as Tool[],
  agentActions: [],
  runStartedAt: null,
  runEndedAt: null,
  changedFiles: [],
  alwaysAllowTools: [],
  lastEventLabel: null,
  stopRequested: false,

  async startSession(cwd: string, model?: string, force = false) {
    if (get().running) {
      if (!force) return;
      await get().stopSession();
    }
    const projectChanged = get().cwd !== cwd;
    if (projectChanged) get().resetEditor();
    set({
      running: true,
      error: null,
      stopRequested: false,
      cwd,
      messages: [],
      pendingPermission: null,
      agentActions: [],
      changedFiles: [],
      runStartedAt: Date.now(),
      runEndedAt: null,
      lastEventLabel: null,
    });
    get().setActiveProject(cwd);
    try {
      const info = await startSession({ cwd, ...(model ? { model } : {}) });
      set({ id: info.id, model: info.model });
      get().navigate({ name: 'chat', sessionId: info.id });
      if (unsubscribeEvents) unsubscribeEvents();
      unsubscribeEvents = await subscribeToAgentEvents((ev) => {
        get().applyEvent(ev);
      });
      if (unsubscribeFs) unsubscribeFs();
      unsubscribeFs = await subscribeToFileChanges((ev) => {
        if (!get().running) return;
        const rel = relativePath(get().cwd, ev.path);
        const changed = get().changedFiles;
        if (!changed.includes(rel)) set({ changedFiles: [...changed, rel] });
      });
      const projects = get().projects.slice();
      const idx = projects.findIndex((p) => p.path === cwd);
      const now = Date.now();
      if (idx >= 0) {
        projects[idx] = {
          ...projects[idx]!,
          lastOpenedAt: now,
          sessionCount: projects[idx]!.sessionCount + 1,
        };
      } else {
        projects.push({
          path: cwd,
          name: basename(cwd) || cwd,
          sessionCount: 1,
          lastOpenedAt: now,
        });
      }
      projects.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
      get().setProjects(projects);
      await get().refreshSessions();
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async loadSession(sessionId: string) {
    if (get().running) return;
    const cwd = get().cwd;
    if (cwd.length === 0) return;
    let file: SessionFile | null;
    try {
      file = await getSession(cwd, sessionId);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (file === null || get().running) return;
    const session: SessionFile = file;
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    const messages = session.messages.map((record, index) =>
      recordToMessage(record, session.metadata.id, index, session.metadata.updatedAt),
    );
    get().setActiveProject(session.metadata.cwd);
    set({
      id: session.metadata.id,
      model: session.metadata.model,
      cwd: session.metadata.cwd,
      messages,
      running: false,
      error: null,
      stopRequested: false,
      pendingPermission: null,
      lastUsage: null,
      agentActions: [],
      changedFiles: [],
      runStartedAt: null,
      runEndedAt: null,
      lastEventLabel: null,
    });
  },

  async stopSession() {
    try {
      await stopSession();
    } catch {
      // ignore
    }
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    set({
      running: false,
      stopRequested: true,
      pendingPermission: null,
      runEndedAt: Date.now(),
      lastEventLabel: 'stopped',
    });
  },

  async sendUserMessage(text: string) {
    const id = get().id;
    if (!id) {
      set({ error: 'no active session' });
      return;
    }
    const userMsg: ChatMessage = {
      id: nextId(),
      role: 'user',
      text,
      createdAt: Date.now(),
    };
    set({
      messages: [...get().messages, userMsg],
      running: true,
      error: null,
      stopRequested: false,
      agentActions: [],
      changedFiles: [],
      runStartedAt: Date.now(),
      runEndedAt: null,
      lastEventLabel: null,
    });
    try {
      await sendUserMessage(id, text);
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async resolveCurrentPermission(decision: 'allow' | 'deny') {
    const id = get().id;
    const pending = get().pendingPermission;
    if (!id || !pending) return;
    try {
      await grantPermission(id, pending.requestId, decision);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return;
    }
    set({ pendingPermission: null });
  },

  async switchToModel(model: string) {
    const id = get().id;
    if (!id) {
      set({ model });
      return;
    }
    try {
      await switchModel(id, model);
      set({ model });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  rememberAlwaysAllow(tool) {
    const current = get().alwaysAllowTools;
    if (!current.includes(tool)) set({ alwaysAllowTools: [...current, tool] });
  },

  clearMessages() {
    set({ messages: [] });
  },

  reset() {
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    set({
      id: null,
      model: null,
      messages: [],
      running: false,
      error: null,
      stopRequested: false,
      pendingPermission: null,
      lastUsage: null,
      openFile: null,
      agentActions: [],
      runStartedAt: null,
      runEndedAt: null,
      changedFiles: [],
      lastEventLabel: null,
    });
  },

  applyEvent(ev) {
    if (isTextDelta(ev)) {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        const updated: ChatMessage = { ...last, text: last.text + ev.delta };
        set({
          messages: [...get().messages.slice(0, -1), updated],
          lastEventLabel: 'assistant reply',
        });
      } else {
        const msg: ChatMessage = {
          id: nextId(),
          role: 'assistant',
          text: ev.delta,
          streaming: true,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, msg], lastEventLabel: 'assistant reply' });
      }
      return;
    }
    if (ev.type === 'message_start') {
      if (ev.role === 'assistant') {
        const last = get().messages[get().messages.length - 1];
        if (!last || !last.streaming) {
          const msg: ChatMessage = {
            id: nextId(),
            role: 'assistant',
            text: '',
            streaming: true,
            createdAt: Date.now(),
          };
          set({ messages: [...get().messages, msg] });
        }
      }
      // A user message is added by the UI itself, not by the event.
      return;
    }
    if (ev.type === 'message_end') {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        const updated: ChatMessage = { ...last, streaming: false };
        set({ messages: [...get().messages.slice(0, -1), updated] });
      }
      return;
    }
    if (ev.type === 'thinking_delta') {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'thinking' && last.streaming) {
        const updated: ChatMessage = { ...last, text: last.text + ev.delta };
        set({ messages: [...get().messages.slice(0, -1), updated], lastEventLabel: 'thinking' });
      } else {
        const msg: ChatMessage = {
          id: nextId(),
          role: 'thinking',
          text: ev.delta,
          streaming: true,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, msg], lastEventLabel: 'thinking' });
      }
      return;
    }
    if (ev.type === 'edit_ghost') {
      if (ev.ready && ev.preview) {
        const note: ChatMessage = {
          id: nextId(),
          role: 'info',
          text: `\u270e ghost: ${ev.name} — ${ev.preview.slice(0, 120)}\u2026`,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, note] });
      }
      if (ev.path && !get().changedFiles.includes(ev.path)) {
        set({ changedFiles: [...get().changedFiles, ev.path] });
      }
      return;
    }
    if (ev.type === 'tool_call_start') {
      const action: AgentAction = {
        id: ev.id,
        toolName: ev.name,
        label: ev.name,
        target: null,
        status: 'running',
      };
      set({
        agentActions: [...get().agentActions, action],
        lastEventLabel: `tool ${ev.name}`,
      });
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u2699 ${ev.name}(...)`,
        toolName: ev.name,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (ev.type === 'tool_call_end') {
      const described = describeToolCall(ev.name, ev.arguments);
      set({
        agentActions: get().agentActions.map((a) =>
          a.id === ev.id ? { ...a, label: described.label, target: described.target } : a,
        ),
      });
      if (
        described.target !== null &&
        isFileWriteTool(ev.name) &&
        !get().changedFiles.includes(described.target)
      ) {
        set({ changedFiles: [...get().changedFiles, described.target] });
      }
      const messages = get().messages.slice();
      const last = messages[messages.length - 1];
      const argsPreview = safeJsonPreview(ev.arguments, 120);
      if (last && last.role === 'info' && last.toolName === ev.name) {
        messages[messages.length - 1] = {
          ...last,
          text: `\u2699 ${ev.name}(${argsPreview})`,
        };
        set({ messages });
      } else {
        const note: ChatMessage = {
          id: nextId(),
          role: 'info',
          text: `\u2699 ${ev.name}(${argsPreview})`,
          toolName: ev.name,
          createdAt: Date.now(),
        };
        set({ messages: [...messages, note] });
      }
      return;
    }
    if (ev.type === 'tool_result') {
      set({
        agentActions: get().agentActions.map((a) =>
          a.id === ev.id ? { ...a, status: ev.is_error ? 'error' : 'done' } : a,
        ),
      });
      const note: ChatMessage = {
        id: nextId(),
        role: ev.is_error ? 'error' : 'info',
        text: `${ev.is_error ? '\u2717' : '\u2713'} ${ev.name} (${ev.duration_ms}ms)`,
        toolName: ev.name,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (isUsage(ev)) {
      const snapshot: UsageSnapshot = {
        inputTokens: ev.input_tokens,
        outputTokens: ev.output_tokens,
        costUsd: ev.cost_usd,
      };
      set({ lastUsage: snapshot });
      return;
    }
    if (ev.type === 'compaction') {
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u21bb compacted ${ev.before_tokens} -> ${ev.after_tokens} tokens`,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note], lastEventLabel: 'context compacted' });
      return;
    }
    if (ev.type === 'verification') {
      // The checks that ran and what they showed. The run's outcome is not
      // "the loop ended" — it is this.
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `◇ ${describeVerification(ev.result)}\n${ev.result.checks
          .map(
            (c) =>
              `  ${c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : c.status === 'blocked' ? '⊘' : '·'} ${c.name}: ${c.summary}`,
          )
          .join('\n')}`,
        createdAt: Date.now(),
      };
      set({
        messages: [...get().messages, note],
        lastEventLabel: describeVerification(ev.result),
      });
      return;
    }
    if (ev.type === 'plan_proposed') {
      const planSteps: PlanStepProgress[] = ev.steps.map((s) => ({
        id: s.id,
        tool: s.tool,
        status: 'pending' as const,
      }));
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u270e plan:\n${renderPlanSteps(planSteps)}`,
        planSteps,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note], lastEventLabel: 'plan proposed' });
      return;
    }
    if (ev.type === 'plan_step_status') {
      // Plan progress: the step's state is kept on the message so the UI can
      // show which step is running.
      set({
        messages: get().messages.map((m) => {
          if (m.role !== 'info' || !m.planSteps) return m;
          const planSteps = m.planSteps.map((st) =>
            st.id === ev.stepId ? { ...st, status: ev.status } : st,
          );
          return { ...m, planSteps, text: `\u270e plan:\n${renderPlanSteps(planSteps)}` };
        }),
        lastEventLabel: `plan step ${ev.stepIndex + 1}: ${ev.status}`,
      });
      return;
    }
    if (ev.type === 'permission_required') {
      const request = ev.request;
      const structured = structuredPermissionFields(request);
      const detail = describePermissionRequest(request);
      const pending: PendingPermission = {
        requestId: ev.requestId,
        tool: request.kind,
        detail,
        reason: request.reason,
        receivedAt: Date.now(),
        ...structured,
        destructive: isDestructiveRequest(request),
      };
      const note: ChatMessage = {
        id: nextId(),
        role: 'permission',
        text: `\u26A0 ${detail}`,
        requestId: ev.requestId,
        createdAt: Date.now(),
      };
      set({
        pendingPermission: pending,
        messages: [...get().messages, note],
        lastEventLabel: `needs permission: ${request.kind}`,
      });
      if (get().alwaysAllowTools.includes(request.kind)) {
        void get().resolveCurrentPermission('allow');
      }
      return;
    }
    if (ev.type === 'permission_resolved') {
      const messages = get().messages.filter(
        (m) => !(m.role === 'permission' && m.requestId === ev.requestId),
      );
      set({ messages });
      return;
    }
    if (isSessionEnd(ev)) {
      set({
        running: false,
        runEndedAt: Date.now(),
        lastEventLabel: ev.reason === 'completed' ? 'run completed' : `run ended: ${ev.reason}`,
      });
      return;
    }
    if (isError(ev)) {
      set({
        error: ev.error.message,
        running: false,
        runEndedAt: Date.now(),
        lastEventLabel: 'error',
      });
      return;
    }
    if (ev.type === 'status') {
      set({ lastEventLabel: ev.status === 'thinking' ? 'thinking' : `tool ${ev.tool}` });
      return;
    }
    if (ev.type === 'thinking_end') {
      // The thinking block is over: stop showing it as streaming.
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'thinking' && last.streaming) {
        set({
          messages: [...get().messages.slice(0, -1), { ...last, streaming: false }],
        });
      }
      return;
    }
    if (ev.type === 'tool_call_delta') {
      // The arguments are still streaming in. The full call arrives with
      // `tool_call_end`; nothing is shown until then.
      return;
    }
    if (ev.type === 'session_start') {
      // A new session begins. The UI starts the run itself; the event only
      // says which session and model it is.
      set({ lastEventLabel: `session ${ev.session_id}` });
      return;
    }
    if (ev.type === 'permission_decision' || ev.type === 'run_metrics') {
      // Policy explanations and timing are available to diagnostics, not the
      // conversation transcript.
      return;
    }
    // Every event variant is handled above. A new one has to be handled
    // deliberately rather than silently ignored, so this line must fail to
    // compile when a variant is added.
    const _exhaustive: never = ev;
    void _exhaustive;
  },
});

/** The plan's steps, with their progress, as the user sees them. */
function renderPlanSteps(steps: readonly PlanStepProgress[]): string {
  return steps
    .map((s) => {
      const mark =
        s.status === 'done' ? '✓' : s.status === 'error' ? '✗' : s.status === 'running' ? '▸' : '·';
      return `${mark} ${s.tool}`;
    })
    .join('\n');
}
