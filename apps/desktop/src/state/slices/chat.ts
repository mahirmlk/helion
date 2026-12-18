import type { AgentEvent, PermissionRequest, Tool } from '@helion/agent-core';
import { type VerificationResult, describeVerification } from '@helion/agent-core/verification';
import { computeUnifiedDiff } from '@helion/ui';
import type { StateCreator } from 'zustand';
import { perfMark, perfSpan } from '../../lib/perf.js';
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
import type { DesktopAgentEvent, SessionFile } from '../ipc.js';
import type {
  ChatMessage,
  ChatMessageRole,
  PendingPermission,
  PlanStepProgress,
  UsageSnapshot,
} from '../types.js';
import type { AppStore } from '../types.js';
import type { TurnOutcome } from './queue-policy.js';

export type AgentActionStatus = 'running' | 'done' | 'error';

/** Added/removed line counts for one edit, from its recorded old/new text. */
export type LineStats = { additions: number; deletions: number };

export type AgentAction = {
  id: string;
  toolName: string;
  label: string;
  target: string | null;
  status: AgentActionStatus;
  /** Bounded, ANSI-stripped output excerpt from the tool_result event. */
  output?: string | undefined;
  /** Actual tool execution time (ms), excluding permission wait. */
  durationMs?: number | undefined;
  /** ± line counts when the edit's old/new text is recorded (edit tools). */
  lineStats?: LineStats | undefined;
};

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const OUTPUT_EXCERPT_MAX = 600;

/** Bounded excerpt for expandable command blocks; never throws. */
export function excerptToolOutput(output: string): string {
  const clean = output.replace(ANSI_ESCAPE, '').trim();
  if (clean.length <= OUTPUT_EXCERPT_MAX) return clean;
  return `${clean.slice(0, OUTPUT_EXCERPT_MAX)}\n… (${clean.length} chars total)`;
}

function removePermissionFromQueue(
  pending: PendingPermission | null,
  queue: PendingPermission[],
  requestId: string,
): { pendingPermission: PendingPermission | null; permissionQueue: PendingPermission[] } {
  const remaining = [...(pending ? [pending] : []), ...queue].filter(
    (item) => item.requestId !== requestId,
  );
  return {
    pendingPermission: remaining[0] ?? null,
    permissionQueue: remaining.slice(1),
  };
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .sort((a, b) => a.localeCompare(b))
      .map((key) => [key, canonicalize(record[key])]),
  );
}

function permissionActionKey(request: PermissionRequest): string {
  const { reason: _reason, ...action } = request;
  return JSON.stringify(canonicalize(action)) ?? '';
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

/**
 * ± line counts for an edit call, derived from the recorded old/new text
 * with the shared unified diff. Returns undefined when the call does not
 * carry both strings (e.g. whole-file writes, whose prior content — and
 * therefore deletions — this layer never sees).
 */
export function editLineStats(args: unknown): LineStats | undefined {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return undefined;
  const record = args as Record<string, unknown>;
  const oldText = record.old;
  const newText = record.new;
  if (typeof oldText !== 'string' || typeof newText !== 'string') return undefined;
  let additions = 0;
  let deletions = 0;
  for (const line of computeUnifiedDiff(oldText, newText)) {
    if (line.kind === 'add') additions += 1;
    else if (line.kind === 'del') deletions += 1;
  }
  return { additions, deletions };
}

export function describeToolCall(
  name: string,
  args: unknown,
): { label: string; target: string | null; lineStats: LineStats | undefined } {
  const lowered = name.toLowerCase();
  const path = argString(args, ['path', 'file_path', 'file', 'relative']);
  const query = argString(args, ['query', 'pattern', 'search', 'term', 'q']);
  const command = argString(args, ['command', 'cmd', 'argv']);
  if (query !== null)
    return { label: `Search "${truncate(query, 40)}"`, target: null, lineStats: undefined };
  if (path !== null && lowered.includes('read'))
    return { label: `Read ${path}`, target: path, lineStats: undefined };
  if (path !== null && lowered.includes('write'))
    return { label: `Write ${path}`, target: path, lineStats: undefined };
  if (path !== null && (lowered.includes('edit') || lowered.includes('replace'))) {
    return { label: `Edit ${path}`, target: path, lineStats: editLineStats(args) };
  }
  if (
    command !== null &&
    (lowered.includes('bash') ||
      lowered.includes('shell') ||
      lowered.includes('terminal') ||
      lowered.includes('run'))
  ) {
    return { label: `Run ${truncate(command, 48)}`, target: null, lineStats: undefined };
  }
  if (
    path !== null &&
    (lowered.includes('list') || lowered.includes('dir') || lowered.includes('glob'))
  ) {
    return { label: `List ${path}`, target: null, lineStats: undefined };
  }
  return { label: name, target: null, lineStats: undefined };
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
/**
 * Events observed between subscribing and the start call resolving.
 * The sidecar acknowledges `session_start` before `start_session`
 * returns, so subscribing first (the only ordering that cannot lose
 * the first turn) means early events arrive before the session id is
 * known locally; they are buffered and flushed in order once it is.
 */
let pendingStartupEvents: DesktopAgentEvent[] = [];

/**
 * Streaming-delta batching (HELION_SHIP §5): consecutive text/thinking
 * deltas accumulate and flush at most once per animation frame, and
 * always before any structured event is applied (permission, journal,
 * verification, terminal events are never coalesced). Buffered deltas
 * are bound to the session/generation that produced them; a flush for
 * a stale session is dropped, never appended to the new transcript.
 */
let pendingTextDelta = '';
let pendingThinkingDelta = '';
let pendingDeltaGeneration: number | null = null;
let pendingDeltaSessionId: string | null = null;
let deltaFlushScheduled = false;
let firstDeltaRecorded = false;
/** Highest watcher generation accepted; older batches are stale. */
let fsChangeGenerationSeen = 0;

type DeltaGet = () => ChatState;
type DeltaSet = (partial: Partial<ChatState>) => void;

export function discardPendingDeltas(): void {
  pendingTextDelta = '';
  pendingThinkingDelta = '';
  pendingDeltaGeneration = null;
  pendingDeltaSessionId = null;
  deltaFlushScheduled = false;
}

function flushPendingDeltas(get: DeltaGet, set: DeltaSet): void {
  const text = pendingTextDelta;
  const thinking = pendingThinkingDelta;
  pendingTextDelta = '';
  pendingThinkingDelta = '';
  deltaFlushScheduled = false;
  if (text.length === 0 && thinking.length === 0) return;
  const state = get();
  if (state.sessionGeneration !== pendingDeltaGeneration || state.id !== pendingDeltaSessionId) {
    return;
  }
  let messages = state.messages;
  if (thinking.length > 0) {
    const last = messages[messages.length - 1];
    if (last && last.role === 'thinking' && last.streaming) {
      messages = [...messages.slice(0, -1), { ...last, text: last.text + thinking }];
    } else {
      messages = [
        ...messages,
        { id: nextId(), role: 'thinking', text: thinking, streaming: true, createdAt: Date.now() },
      ];
    }
  }
  if (text.length > 0) {
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && last.streaming) {
      messages = [...messages.slice(0, -1), { ...last, text: last.text + text }];
    } else {
      messages = [
        ...messages,
        { id: nextId(), role: 'assistant', text, streaming: true, createdAt: Date.now() },
      ];
    }
    if (!firstDeltaRecorded) {
      firstDeltaRecorded = true;
      perfSpan('send_to_first_delta', 'send_ack');
    }
  }
  set({ messages, lastEventLabel: text.length > 0 ? 'assistant reply' : 'thinking' });
}

function scheduleDeltaFlush(get: DeltaGet, set: DeltaSet): void {
  if (deltaFlushScheduled) return;
  deltaFlushScheduled = true;
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => number | undefined })
    .requestAnimationFrame;
  if (typeof raf === 'function') {
    raf.call(globalThis, () => flushPendingDeltas(get, set));
  } else {
    queueMicrotask(() => flushPendingDeltas(get, set));
  }
}

/**
 * The typed outcome of a finished turn, derived from the terminal reason
 * plus the verification record produced during it. Queue advancement and
 * run summaries consume this — never an inference from error/stop flags.
 */
export function outcomeFromTerminal(
  reason: string,
  errorMessage: string | undefined,
  verification: VerificationResult | null,
): TurnOutcome {
  switch (reason) {
    case 'completed': {
      const status = verification?.status;
      const checks =
        status === 'verified_success'
          ? 'passed'
          : status === 'tests_failed' || status === 'partial'
            ? 'failed'
            : status === 'environment_blocked'
              ? 'blocked'
              : 'none';
      return { kind: 'completed', reason, checks };
    }
    case 'plan':
      return { kind: 'plan', reason };
    case 'aborted':
      return { kind: 'aborted', reason };
    case 'budget_exceeded':
    case 'max_steps':
      return { kind: 'limit', reason };
    default:
      return { kind: 'error', reason, message: errorMessage ?? reason };
  }
}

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

function serializePermissionArguments(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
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
  startingSession: boolean;
  messages: ChatMessage[];
  running: boolean;
  error: string | null;
  pendingPermission: PendingPermission | null;
  permissionQueue: PendingPermission[];
  lastUsage: UsageSnapshot | null;
  tools: Tool[];
  agentActions: AgentAction[];
  runStartedAt: number | null;
  runEndedAt: number | null;
  /** Committed session generation; stale-generation events are dropped. */
  sessionGeneration: number | null;
  /** Typed outcome of the last finished turn; drives queue + summary UI. */
  turnOutcome: TurnOutcome | null;
  lastVerification: VerificationResult | null;
  lastTerminalEventId: string | null;
  /** Mutations the tools actually confirmed, with their tool-call identity. */
  changeRecords: Array<{
    path: string;
    toolCallId: string;
    toolName: string;
    additions?: number | undefined;
    deletions?: number | undefined;
  }>;
  /** Watcher-observed filesystem changes (not agent-confirmed edits). */
  externalChanges: string[];
  /** True while viewing a stored transcript without a live session. */
  viewingHistory: boolean;
  /** Mode the committed session was started in, echoed by the bridge. */
  sessionMode: 'build' | 'plan' | null;
  changedFiles: string[];
  sessionAllowedActions: Array<{ key: string; tool: string; detail: string }>;
  lastEventLabel: string | null;
  stopRequested: boolean;
  applyEvent(ev: AgentEvent): void;
  startSession(
    cwd: string,
    model?: string,
    force?: boolean,
    options?: { plan?: boolean; sessionId?: string },
  ): Promise<void>;
  loadSession(sessionId: string): Promise<void>;
  resumeSession(sessionId: string): Promise<void>;
  stopSession(sessionId: string): Promise<void>;
  /** Resolves true only when the sidecar accepted the message frame. */
  sendUserMessage(text: string): Promise<boolean>;
  resolveCurrentPermission(decision: 'allow' | 'deny' | 'allow_always'): Promise<boolean>;
  resolvePermissionRequest(
    requestId: string,
    decision: 'allow' | 'deny' | 'allow_always',
  ): Promise<boolean>;
  switchToModel(model: string): Promise<void>;
  rememberSessionAction(action: PendingPermission): void;
  clearMessages(): void;
  reset(): void;
};

export const createChatSlice: StateCreator<AppStore, [], [], ChatState> = (set, get) => ({
  id: null,
  model: null,
  startingSession: false,
  messages: [],
  running: false,
  error: null,
  pendingPermission: null,
  permissionQueue: [],
  lastUsage: null,
  tools: [] as Tool[],
  agentActions: [],
  runStartedAt: null,
  runEndedAt: null,
  sessionGeneration: null,
  turnOutcome: null,
  lastVerification: null,
  lastTerminalEventId: null,
  changeRecords: [],
  externalChanges: [],
  viewingHistory: false,
  sessionMode: null,
  changedFiles: [],
  sessionAllowedActions: [],
  lastEventLabel: null,
  stopRequested: false,

  async startSession(
    cwd: string,
    model?: string,
    force = false,
    options?: { plan?: boolean; sessionId?: string },
  ) {
    if (get().running) {
      if (!force) return;
      const currentSessionId = get().id;
      if (!currentSessionId) return;
      await get().stopSession(currentSessionId);
    }
    const projectChanged = get().cwd !== cwd;
    if (projectChanged) get().resetEditor();
    discardPendingDeltas();
    perfMark('session_start');
    set({
      startingSession: true,
      // A session that has not started is not a running turn: `running`
      // is set by the first accepted send, never by startup. The composer
      // stays idle (but editable) until the sidecar acknowledges.
      running: false,
      error: null,
      stopRequested: false,
      cwd,
      messages: [],
      pendingPermission: null,
      permissionQueue: [],
      sessionAllowedActions: [],
      agentActions: [],
      changedFiles: [],
      runStartedAt: null,
      runEndedAt: null,
      turnOutcome: null,
      lastVerification: null,
      lastTerminalEventId: null,
      changeRecords: [],
      externalChanges: [],
      viewingHistory: false,
      lastEventLabel: null,
    });
    get().setActiveProject(cwd);
    try {
      // Subscribe BEFORE starting: the sidecar acknowledges with
      // `session_start` before the start call resolves, so subscribing
      // afterwards loses the first events (the original lost-first-turn
      // race). Events arriving while starting are buffered and flushed
      // in order once the session id is known.
      if (unsubscribeEvents) unsubscribeEvents();
      if (unsubscribeFs) unsubscribeFs();
      pendingStartupEvents = [];
      unsubscribeEvents = await subscribeToAgentEvents((ev) => {
        if (get().startingSession) {
          pendingStartupEvents.push(ev);
          return;
        }
        if (ev.session_id !== get().id) return;
        const generation = get().sessionGeneration;
        if (
          typeof ev.generation === 'number' &&
          generation !== null &&
          ev.generation !== generation
        ) {
          return;
        }
        get().applyEvent(ev);
      });
      unsubscribeFs = await subscribeToFileChanges((ev) => {
        if (typeof ev.generation === 'number') {
          if (ev.generation < fsChangeGenerationSeen) return;
          fsChangeGenerationSeen = ev.generation;
        }
        if (ev.path.length === 0) {
          // Watcher overflow sentinel: the tree rescans from disk.
          get().requestTreeRefresh();
          return;
        }
        if (!get().running) return;
        // Watcher observations are NOT agent-confirmed changes: they live
        // in externalChanges so counts/diffs/artifacts only ever count
        // journaled tool-confirmed mutations.
        const rel = relativePath(get().cwd, ev.path);
        const external = get().externalChanges;
        if (!external.includes(rel)) {
          set({ externalChanges: [...external.slice(-99), rel] });
        }
      });
      const info = await startSession({
        cwd,
        ...(model ? { model } : {}),
        ...(options?.plan ? { plan: true } : {}),
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      });
      set({
        id: info.id,
        model: info.model,
        sessionGeneration: info.generation,
        sessionMode: info.plan ? 'plan' : 'build',
        startingSession: false,
      });
      perfSpan('session_start_ack', 'session_start');
      get().navigate({ name: 'chat', sessionId: info.id });
      const buffered = pendingStartupEvents;
      pendingStartupEvents = [];
      for (const ev of buffered) {
        if (ev.session_id === info.id) get().applyEvent(ev);
      }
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
      // Startup failed: tear down the subscriptions opened for this
      // attempt so no listener (or buffered event) leaks into the next.
      if (unsubscribeEvents) {
        unsubscribeEvents();
        unsubscribeEvents = null;
      }
      if (unsubscribeFs) {
        unsubscribeFs();
        unsubscribeFs = null;
      }
      pendingStartupEvents = [];
      set({
        startingSession: false,
        running: false,
        sessionGeneration: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async loadSession(sessionId: string) {
    if (get().running) return;
    discardPendingDeltas();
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
    // History is a read-only view over the stored transcript. The live
    // subscriptions stay in place (events for other sessions are dropped
    // by id/generation guards); sending is blocked while viewingHistory
    // so a historical id can never be mistaken for the live session the
    // bridge requires. Resume reattaches explicitly (resumeSession).
    const messages = session.messages.map((record, index) =>
      recordToMessage(record, session.metadata.id, index, session.metadata.updatedAt),
    );
    get().setActiveProject(session.metadata.cwd);
    set({
      startingSession: false,
      id: session.metadata.id,
      sessionGeneration: null,
      model: session.metadata.model,
      cwd: session.metadata.cwd,
      messages,
      running: false,
      error: null,
      stopRequested: false,
      pendingPermission: null,
      permissionQueue: [],
      lastUsage: null,
      agentActions: [],
      changedFiles: [],
      changeRecords: [],
      externalChanges: [],
      turnOutcome: null,
      lastVerification: null,
      lastTerminalEventId: null,
      viewingHistory: true,
      sessionMode: null,
      runStartedAt: null,
      runEndedAt: null,
      lastEventLabel: null,
      sessionAllowedActions: [],
    });
  },

  async resumeSession(sessionId: string) {
    const cwd = get().cwd;
    if (cwd.length === 0 || get().running || get().startingSession) return;
    const model = get().model ?? undefined;
    await get().startSession(cwd, model, true, { sessionId });
    if (get().id !== sessionId || get().error !== null) return;
    // Reattach succeeded against the same stored session: hydrate the
    // transcript (prior turns included) and leave the read-only view.
    await get().loadSession(sessionId);
    if (get().id === sessionId) set({ viewingHistory: false });
  },

  async stopSession(sessionId: string) {
    if (get().id !== sessionId) return;
    if (get().stopRequested) return;
    set({ stopRequested: true, lastEventLabel: 'stopping' });
    try {
      await stopSession(sessionId);
    } catch (err) {
      if (get().id === sessionId) {
        set({
          stopRequested: false,
          error: err instanceof Error ? err.message : String(err),
          lastEventLabel: 'stop failed',
        });
      }
    }
  },

  async sendUserMessage(text: string) {
    if (get().viewingHistory) {
      set({
        error: 'Viewing history is read-only. Start a new session or resume this one to continue.',
      });
      return false;
    }
    const id = get().id;
    if (!id) {
      set({ error: 'no active session' });
      return false;
    }
    firstDeltaRecorded = false;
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
      changeRecords: [],
      turnOutcome: null,
      lastVerification: null,
      lastTerminalEventId: null,
      runStartedAt: Date.now(),
      runEndedAt: null,
      lastEventLabel: null,
    });
    try {
      await sendUserMessage(id, text);
      perfMark('send_ack');
      return true;
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  async resolveCurrentPermission(decision: 'allow' | 'deny' | 'allow_always') {
    const pending = get().pendingPermission;
    if (!pending) return false;
    return get().resolvePermissionRequest(pending.requestId, decision);
  },

  async resolvePermissionRequest(requestId: string, decision: 'allow' | 'deny' | 'allow_always') {
    const id = get().id;
    if (!id) return false;
    const current = get();
    if (
      current.pendingPermission?.requestId !== requestId &&
      !current.permissionQueue.some((item) => item.requestId === requestId)
    ) {
      return false;
    }
    try {
      await grantPermission(id, requestId, decision);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
    set(removePermissionFromQueue(get().pendingPermission, get().permissionQueue, requestId));
    return true;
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

  rememberSessionAction(action) {
    const current = get().sessionAllowedActions;
    if (!current.some((item) => item.key === action.actionKey)) {
      set({
        sessionAllowedActions: [
          ...current,
          { key: action.actionKey, tool: action.tool, detail: action.detail },
        ],
      });
    }
  },

  clearMessages() {
    discardPendingDeltas();
    set({ messages: [] });
  },

  reset() {
    discardPendingDeltas();
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    pendingStartupEvents = [];
    set({
      startingSession: false,
      id: null,
      sessionGeneration: null,
      turnOutcome: null,
      lastVerification: null,
      lastTerminalEventId: null,
      changeRecords: [],
      externalChanges: [],
      viewingHistory: false,
      sessionMode: null,
      model: null,
      messages: [],
      running: false,
      error: null,
      stopRequested: false,
      pendingPermission: null,
      permissionQueue: [],
      lastUsage: null,
      openFile: null,
      agentActions: [],
      runStartedAt: null,
      runEndedAt: null,
      changedFiles: [],
      lastEventLabel: null,
      sessionAllowedActions: [],
    });
  },

  applyEvent(ev) {
    if (isTextDelta(ev) || ev.type === 'thinking_delta') {
      if (pendingTextDelta.length === 0 && pendingThinkingDelta.length === 0) {
        pendingDeltaGeneration = get().sessionGeneration;
        pendingDeltaSessionId = get().id;
      }
      if (isTextDelta(ev)) pendingTextDelta += ev.delta;
      else pendingThinkingDelta += ev.delta;
      scheduleDeltaFlush(get, set);
      return;
    }
    // Structured events (permission, journal, verification, terminal)
    // are never coalesced: buffered deltas land first, in order.
    flushPendingDeltas(get, set);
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
          a.id === ev.id
            ? {
                ...a,
                label: described.label,
                target: described.target,
                lineStats: described.lineStats,
              }
            : a,
        ),
      });
      // Proposed targets are NOT changes: only a successful tool_result
      // records a confirmed change (see tool_result handling below).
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
          a.id === ev.id
            ? {
                ...a,
                status: ev.is_error ? 'error' : 'done',
                output: excerptToolOutput(ev.output),
                durationMs: ev.duration_ms,
              }
            : a,
        ),
      });
      if (!ev.is_error && isFileWriteTool(ev.name)) {
        const action = get().agentActions.find((a) => a.id === ev.id);
        const rawTarget = action?.target ?? null;
        if (rawTarget !== null) {
          const pathKey = relativePath(get().cwd, rawTarget);
          const records = get().changeRecords;
          if (!records.some((r) => r.toolCallId === ev.id)) {
            set({
              changeRecords: [
                ...records,
                {
                  path: pathKey,
                  toolCallId: ev.id,
                  toolName: ev.name,
                  ...(action?.lineStats !== undefined
                    ? {
                        additions: action.lineStats.additions,
                        deletions: action.lineStats.deletions,
                      }
                    : {}),
                },
              ],
              changedFiles: get().changedFiles.includes(pathKey)
                ? get().changedFiles
                : [...get().changedFiles, pathKey],
            });
          }
        }
      }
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
        cacheReadTokens: ev.cache_read_input_tokens ?? 0,
        cacheCreationTokens: ev.cache_creation_input_tokens ?? 0,
        costUsd: ev.cost_usd,
        tokenSource: ev.token_source,
        costSource: ev.cost_source,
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
        lastVerification: ev.result,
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
        actionKey: permissionActionKey(request),
        tool: request.kind,
        detail,
        reason: request.reason,
        receivedAt: Date.now(),
        workspace: get().cwd,
        ...(request.origin !== undefined ? { origin: request.origin } : {}),
        ...(request.kind === 'other' && request.source !== undefined
          ? { source: request.source }
          : {}),
        ...(request.kind === 'other' && request.args !== undefined
          ? { argsJson: serializePermissionArguments(request.args) }
          : {}),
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
      const currentPermission = get().pendingPermission;
      const permissionItems = [
        ...(currentPermission === null ? [] : [currentPermission]),
        ...get().permissionQueue,
      ];
      if (permissionItems.some((item) => item.requestId === pending.requestId)) return;
      permissionItems.push(pending);
      set({
        pendingPermission: permissionItems[0] ?? null,
        permissionQueue: permissionItems.slice(1),
        messages: [...get().messages, note],
        lastEventLabel: `needs permission: ${request.kind}`,
      });
      perfSpan('send_to_permission', 'send_ack');
      if (get().sessionAllowedActions.some((action) => action.key === pending.actionKey)) {
        void get().resolvePermissionRequest(pending.requestId, 'allow');
      }
      return;
    }
    if (ev.type === 'permission_resolved') {
      const messages = get().messages.filter(
        (m) => !(m.role === 'permission' && m.requestId === ev.requestId),
      );
      set({
        messages,
        ...removePermissionFromQueue(get().pendingPermission, get().permissionQueue, ev.requestId),
      });
      return;
    }
    if (isSessionEnd(ev)) {
      // One terminal outcome per turn: a duplicate delivery (same
      // correlation event id) must not re-decide the turn or re-drive
      // the queue.
      const eventId = (ev as { event_id?: string }).event_id;
      if (eventId !== undefined && eventId === get().lastTerminalEventId) return;
      set({
        running: false,
        stopRequested: false,
        pendingPermission: null,
        permissionQueue: [],
        turnOutcome: outcomeFromTerminal(ev.reason, ev.error?.message, get().lastVerification),
        ...(eventId !== undefined ? { lastTerminalEventId: eventId } : {}),
        runEndedAt: Date.now(),
        lastEventLabel: ev.reason === 'completed' ? 'run completed' : `run ended: ${ev.reason}`,
      });
      perfSpan('send_to_terminal', 'send_ack');
      return;
    }
    if (isError(ev)) {
      const wasRunning = get().running;
      set({
        error: ev.error.message,
        running: false,
        stopRequested: false,
        pendingPermission: null,
        permissionQueue: [],
        ...(wasRunning
          ? {
              turnOutcome: {
                kind: 'error',
                reason: 'error',
                message: ev.error.message,
              } as TurnOutcome,
            }
          : {}),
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
