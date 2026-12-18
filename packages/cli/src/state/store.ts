import type { AgentEvent, Message, RunMetrics, ToolCall } from '@helion/agent-core';
import { describeVerification } from '@helion/agent-core';

export type { AgentEvent };
import { create } from 'zustand';

export type DisplayMessage =
  | { kind: 'user'; id: string; text: string; at: number }
  | { kind: 'assistant-streaming'; id: string; text: string; at: number }
  | { kind: 'assistant-complete'; id: string; text: string; toolCalls: ToolCall[]; at: number }
  | {
      kind: 'tool-call';
      id: string;
      name: string;
      args: unknown;
      parsedArgs?: unknown;
      at: number;
      status: 'running' | 'done' | 'error';
      output?: string;
      durationMs?: number;
    }
  | { kind: 'error'; id: string; message: string; at: number }
  | {
      kind: 'compaction';
      id: string;
      beforeTokens: number;
      afterTokens: number;
      summary: string;
      at: number;
    }
  | {
      kind: 'plan';
      id: string;
      steps: Array<{
        id: string;
        tool: string;
        args: unknown;
        rationale: string;
        status?: 'pending' | 'running' | 'done' | 'error';
      }>;
      text: string;
      at: number;
    }
  | { kind: 'thinking'; id: string; text: string; at: number }
  | { kind: 'info'; id: string; text: string; at: number };

export type AgentStats = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  steps: number;
  startTime: number;
};

/** Execution intent: `auto` executes tools, `spec` researches and plans only. */
export type InteractionMode = 'auto' | 'spec';

/** How much the agent may do without asking: off → approve everything,
 *  low → file edits + read-only tools, medium → reversible commands,
 *  high → all commands. */
export type AutonomyLevel = 'off' | 'low' | 'medium' | 'high';

export const AUTONOMY_ORDER: readonly AutonomyLevel[] = ['off', 'low', 'medium', 'high'];

export type ModelCycleEntry = {
  model: string;
  providerId: string;
};

export type PermissionDecisionLiteral =
  | 'allow'
  | 'deny'
  | 'allow_session'
  | 'allow_always'
  | 'deny_always';

export type AgentPhase = 'idle' | 'thinking' | 'tool_executing' | 'running';

export type DiffEntry = {
  id: string;
  path: string;
  before: string;
  after: string;
  at: number;
};

export type PendingPermission = {
  id: string;
  tool: string;
  detail: string;
  workspace?: string;
  argsJson?: string;
  cwd?: string;
  resolve: (decision: PermissionDecisionLiteral) => void;
};

export type CliState = {
  sessionId: string;
  model: string;
  providerId: string;
  cwd: string;
  running: boolean;
  input: string;
  messages: DisplayMessage[];
  history: Message[];
  stats: AgentStats;
  /** Last completed run's server-side timing/usage breakdown. */
  lastRunMetrics: RunMetrics | null;
  pendingPermission: PendingPermission | null;
  exitReason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan' | null;
  pendingToolCalls: Map<string, { name: string; args: string; resolvedArgs?: unknown }>;
  permissionQueue: PendingPermission[];
  themeId: string;
  showSessions: boolean;
  showExplorer: boolean;
  showContext: boolean;
  /** Cursor position in the input line, indexed in code points (not UTF-16 units). */
  cursorPos: number;
  /** Highlighted row of the inline autocomplete menu (clamped to item count). */
  autocompleteSelectedIdx: number;
  planMode: boolean;
  /** A proposed plan awaiting the user's approval, or null. */
  pendingPlan: Array<{
    id: string;
    tool: string;
    args: unknown;
    rationale: string;
  }> | null;
  /** Whether an approved plan is currently executing its steps. */
  executingPlan: boolean;
  overlay:
    | 'none'
    | 'command-palette'
    | 'search'
    | 'transcript-search'
    | 'model-picker'
    | 'diff'
    | 'help'
    | 'workspace';
  /** Inline autocomplete mode: null = off, 'slash' = / commands, 'agent' = @ subagents */
  autocompleteMode: null | 'slash' | 'agent';
  phase: AgentPhase;
  sessionsWidth: number;
  contextWidth: number;
  diffEntries: DiffEntry[];
  bgCount: number;
  mode: InteractionMode;
  autonomy: AutonomyLevel;
  /** Wall-clock ms of the last user submit; anchors the elapsed timer. */
  lastUserAt: number;
  /** Models the user can cycle through (from models.yaml router slots). */
  modelCycle: ModelCycleEntry[];
  /** Tool-call message ids the user has expanded (persists across virtualization). */
  expandedToolCalls: Set<string>;
  /** Follow-up prompts queued while a run is active; auto-sent as each run settles. */
  queuedInputs: string[];
  /** One-shot transcript jump target (message id) consumed by MessageStream. */
  jumpToMessageId: string | null;
  /** Verification status of the current/last turn (outcome persistence). */
  lastVerificationStatus: string | null;
  /** Whether thinking blocks render inline; collapsed blocks show one marker row. */
  showThinking: boolean;

  setInput: (s: string, cursor?: number) => void;
  /** Move the input cursor (code point index, clamped to the input length). */
  setCursor: (pos: number) => void;
  setAutocompleteSelectedIdx: (idx: number) => void;
  setModel: (model: string, providerId: string) => void;
  setMode: (mode: InteractionMode) => void;
  cycleMode: () => InteractionMode;
  setAutonomy: (level: AutonomyLevel) => void;
  cycleAutonomy: () => AutonomyLevel;
  touchUserActivity: () => void;
  setModelCycle: (entries: ModelCycleEntry[]) => void;
  /** Advance to the next cyclable model, updating the badge. Returns the new
   *  entry, or null when fewer than two models are configured. */
  cycleModel: () => ModelCycleEntry | null;
  setRunning: (running: boolean) => void;
  setExitReason: (reason: CliState['exitReason']) => void;
  returnHome: () => void;
  setSessionId: (id: string) => void;
  setThemeId: (themeId: string) => void;
  toggleSessions: () => void;
  toggleExplorer: () => void;
  toggleContext: () => void;
  setPlanMode: (v: boolean) => void;
  setPendingPlan: (
    plan: Array<{ id: string; tool: string; args: unknown; rationale: string }> | null,
  ) => void;
  setExecutingPlan: (v: boolean) => void;
  applyPlanStepStatus: (stepId: string, status: 'pending' | 'running' | 'done' | 'error') => void;
  setOverlay: (v: CliState['overlay']) => void;
  setAutocompleteMode: (v: CliState['autocompleteMode']) => void;
  setPhase: (p: AgentPhase) => void;
  setSessionsWidth: (w: number) => void;
  setContextWidth: (w: number) => void;
  resizeSessions: (delta: number) => void;
  resizeContext: (delta: number) => void;
  clearDiffs: () => void;
  setBgCount: (n: number) => void;
  enqueuePermission: (p: PendingPermission) => void;
  resolvePermission: (id: string, decision: PermissionDecisionLiteral) => void;
  /** Resolve every pending/queued permission with 'deny' (abort, reset paths). */
  denyAllPermissions: () => void;
  pushMessage: (m: DisplayMessage) => void;
  /** Appends a message to the model-context history (user turns use this;
   *  assistant and tool messages are appended automatically by applyEvent). */
  appendHistory: (m: Message) => void;
  applyEvent: (e: AgentEvent) => void;
  reset: (opts: { sessionId: string; model: string; providerId: string; cwd: string }) => void;
  newAssistantId: () => string;
  newId: () => string;
  toggleExpandedToolCall: (id: string) => void;
  /** Queue a follow-up prompt while a run is active. */
  enqueueInput: (text: string) => void;
  /** Remove and return the newest queued input (Esc peels it back), or null. */
  popQueuedInput: () => string | null;
  /** Ask MessageStream to anchor on a message (transcript search); null clears. */
  requestJumpToMessage: (id: string | null) => void;
  /** Remove and return the oldest queued input (auto-submit path), or null. */
  shiftQueuedInput: () => string | null;
  /** Drop every queued input; returns how many were dropped. */
  clearQueuedInputs: () => number;
  /** Toggle inline rendering of thinking blocks. */
  toggleThinking: () => void;
};

let counter = 0;
function makeId(prefix: string): string {
  counter = (counter + 1) % 1_000_000;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}

export const useCliStore = create<CliState>((set, get) => ({
  sessionId: 'unset',
  model: 'unknown',
  providerId: 'unknown',
  cwd: process.cwd(),
  running: false,
  input: '',
  cursorPos: 0,
  autocompleteSelectedIdx: 0,
  messages: [],
  history: [],
  stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: 0 },
  lastRunMetrics: null,
  pendingPermission: null,
  exitReason: null,
  pendingToolCalls: new Map(),
  permissionQueue: [],
  themeId: 'helion-dark',
  showSessions: false,
  showExplorer: false,
  showContext: false,
  planMode: false,
  pendingPlan: null,
  executingPlan: false,
  overlay: 'none',
  autocompleteMode: null,
  phase: 'idle',
  sessionsWidth: 22,
  contextWidth: 30,
  diffEntries: [],
  bgCount: 0,
  mode: 'auto',
  autonomy: 'off',
  lastUserAt: 0,
  modelCycle: [],
  expandedToolCalls: new Set<string>(),
  queuedInputs: [],
  jumpToMessageId: null,
  lastVerificationStatus: null,
  showThinking: true,

  setInput: (s, cursor) =>
    set({
      input: s,
      cursorPos: clampCursor(s, cursor ?? codePointLength(s)),
      // Any input change invalidates the highlighted autocomplete row.
      autocompleteSelectedIdx: 0,
    }),
  setCursor: (pos) => set({ cursorPos: clampCursor(get().input, pos) }),
  setAutocompleteSelectedIdx: (autocompleteSelectedIdx) => set({ autocompleteSelectedIdx }),
  setModel: (model, providerId) => set({ model, providerId }),
  setMode: (mode) => set({ mode }),
  cycleMode: () => {
    const next: InteractionMode = get().mode === 'auto' ? 'spec' : 'auto';
    set({ mode: next });
    return next;
  },
  setAutonomy: (autonomy) => set({ autonomy }),
  cycleAutonomy: () => {
    const cur = get().autonomy;
    const idx = AUTONOMY_ORDER.indexOf(cur);
    const next = AUTONOMY_ORDER[(idx + 1) % AUTONOMY_ORDER.length]!;
    set({ autonomy: next });
    return next;
  },
  touchUserActivity: () => set({ lastUserAt: Date.now() }),
  setModelCycle: (entries) => set({ modelCycle: entries }),
  cycleModel: () => {
    const cycle = get().modelCycle;
    if (cycle.length < 2) return null;
    // Identity is (providerId, model): the same model name on two providers
    // must not collapse to the first position match.
    const exactIdx = cycle.findIndex(
      (e) => e.model === get().model && e.providerId === get().providerId,
    );
    const idx = exactIdx === -1 ? cycle.findIndex((e) => e.model === get().model) : exactIdx;
    const next = cycle[(idx + 1 + cycle.length) % cycle.length]!;
    set({ model: next.model, providerId: next.providerId });
    return next;
  },
  setRunning: (running) => set({ running }),
  setExitReason: (reason) => set({ exitReason: reason }),
  returnHome: () => {
    // Never strand the agent on an unsettled permission promise.
    get().denyAllPermissions();
    set({
      running: false,
      input: '',
      cursorPos: 0,
      autocompleteMode: null,
      autocompleteSelectedIdx: 0,
      messages: [],
      pendingPermission: null,
      permissionQueue: [],
      pendingToolCalls: new Map(),
      exitReason: null,
      phase: 'idle',
      diffEntries: [],
      expandedToolCalls: new Set<string>(),
      queuedInputs: [],
    });
  },
  setSessionId: (id) => set({ sessionId: id }),
  setThemeId: (themeId) => set({ themeId }),
  toggleSessions: () => set((s) => ({ showSessions: !s.showSessions })),
  toggleExplorer: () => set((s) => ({ showExplorer: !s.showExplorer })),
  toggleContext: () => set((s) => ({ showContext: !s.showContext })),
  setPlanMode: (v) => set({ planMode: v }),
  setPendingPlan: (pendingPlan) => set({ pendingPlan }),
  setExecutingPlan: (executingPlan) => set({ executingPlan }),
  applyPlanStepStatus: (stepId, status) =>
    set((s) => ({
      messages: s.messages.map((m) =>
        m.kind === 'plan'
          ? {
              ...m,
              steps: m.steps.map((st) => (st.id === stepId ? { ...st, status } : st)),
            }
          : m,
      ),
    })),
  setOverlay: (v) => set({ overlay: v }),
  setAutocompleteMode: (v) => set({ autocompleteMode: v }),
  setPhase: (phase) => set({ phase }),
  setSessionsWidth: (w) => set({ sessionsWidth: clampWidth(w) }),
  setContextWidth: (w) => set({ contextWidth: clampWidth(w) }),
  resizeSessions: (delta) => set((s) => ({ sessionsWidth: clampWidth(s.sessionsWidth + delta) })),
  resizeContext: (delta) => set((s) => ({ contextWidth: clampWidth(s.contextWidth + delta) })),
  clearDiffs: () => set({ diffEntries: [] }),
  setBgCount: (bgCount) => set({ bgCount }),

  enqueuePermission: (p) => {
    const cur = get().pendingPermission;
    if (cur) {
      set({ permissionQueue: [...get().permissionQueue, p] });
    } else {
      set({ pendingPermission: p });
    }
  },

  resolvePermission: (id, decision) => {
    const cur = get().pendingPermission;
    if (cur && cur.id === id) {
      // Advance the queue FIRST, then resolve: the agent continuation runs
      // synchronously inside resolve() and may enqueue the next permission,
      // which must land behind the newly promoted head — not clobbered by a
      // stale queue snapshot.
      set((s) => {
        const q = s.permissionQueue;
        return {
          pendingPermission: q[0] ?? null,
          permissionQueue: q.slice(1),
        };
      });
      cur.resolve(decision);
      return;
    }
    const target = get().permissionQueue.find((p) => p.id === id);
    if (target) {
      set((s) => ({ permissionQueue: s.permissionQueue.filter((p) => p.id !== id) }));
      target.resolve(decision);
    }
  },

  denyAllPermissions: () => {
    const cur = get().pendingPermission;
    const queue = get().permissionQueue;
    if (!cur && queue.length === 0) return;
    set({ pendingPermission: null, permissionQueue: [] });
    cur?.resolve('deny');
    for (const p of queue) p.resolve('deny');
  },

  pushMessage: (m) => set({ messages: [...get().messages, m] }),

  appendHistory: (m) => set({ history: [...get().history, m] }),

  applyEvent: (e) => {
    if (e.type !== 'text_delta') flushTextDeltas();
    if (e.type !== 'thinking_delta') flushThinkingDeltas();
    switch (e.type) {
      case 'session_start':
        set({
          sessionId: e.session_id,
          model: e.model,
          running: true,
          phase: 'thinking',
          stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: Date.now() },
          lastRunMetrics: null,
        });
        break;
      case 'status':
        if (e.status === 'thinking') set({ phase: 'thinking' });
        else set({ phase: 'tool_executing' });
        break;
      case 'message_start':
        if (e.role === 'assistant') {
          const id = makeId('asst');
          set({
            messages: [
              ...get().messages,
              { kind: 'assistant-streaming', id, text: '', at: Date.now() },
            ],
          });
        }
        break;
      case 'text_delta': {
        const msgs = get().messages;
        let targetId: string | null = null;
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i]!;
          if (m.kind === 'assistant-streaming') {
            targetId = m.id;
            break;
          }
        }
        if (!targetId) break;
        if (pendingDelta && pendingDelta.id !== targetId) flushTextDeltas();
        if (pendingDelta && pendingDelta.id === targetId) {
          pendingDelta.text += e.delta;
        } else {
          pendingDelta = { id: targetId, text: e.delta };
        }
        scheduleDeltaFlush();
        break;
      }
      case 'thinking_delta': {
        const msgs = get().messages;
        let targetId: string | null = null;
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i]!;
          if (m.kind === 'thinking') {
            targetId = m.id;
            break;
          }
        }
        if (!targetId) {
          set({
            messages: [
              ...msgs,
              { kind: 'thinking', id: makeId('think'), text: e.delta, at: Date.now() },
            ],
          });
          break;
        }
        if (pendingThinking && pendingThinking.id !== targetId) flushThinkingDeltas();
        if (pendingThinking && pendingThinking.id === targetId) {
          pendingThinking.text += e.delta;
        } else {
          pendingThinking = { id: targetId, text: e.delta };
        }
        scheduleThinkingFlush();
        break;
      }
      case 'tool_call_start': {
        const next = new Map(get().pendingToolCalls);
        next.set(e.id, { name: e.name, args: '' });
        set({ pendingToolCalls: next });
        set({
          messages: [
            ...get().messages,
            {
              kind: 'tool-call',
              id: e.id,
              name: e.name,
              args: '',
              at: Date.now(),
              status: 'running',
            },
          ],
        });
        break;
      }
      case 'tool_call_delta': {
        const next = new Map(get().pendingToolCalls);
        const cur = next.get(e.id);
        let parsed: unknown;
        if (cur) {
          const acc = cur.args + e.arguments_delta;
          parsed = tryParseJson(acc);
          next.set(e.id, {
            ...cur,
            args: acc,
            ...(parsed !== undefined ? { resolvedArgs: parsed } : {}),
          });
          set({ pendingToolCalls: next });
        }
        set({
          messages: get().messages.map((m) =>
            m.kind === 'tool-call' && m.id === e.id
              ? {
                  ...m,
                  args: (typeof m.args === 'string' ? m.args : '') + e.arguments_delta,
                  ...(parsed !== undefined ? { parsedArgs: parsed } : {}),
                }
              : m,
          ),
        });
        break;
      }
      case 'tool_call_end': {
        const next = new Map(get().pendingToolCalls);
        const cur = next.get(e.id);
        if (cur) {
          next.set(e.id, { ...cur, resolvedArgs: e.arguments });
          set({ pendingToolCalls: next });
        }
        set({
          messages: get().messages.map((m) =>
            m.kind === 'tool-call' && m.id === e.id ? { ...m, args: e.arguments } : m,
          ),
        });
        if (e.name === 'edit') {
          const a = e.arguments as
            | { path?: unknown; old?: unknown; new?: unknown }
            | null
            | undefined;
          if (
            a &&
            typeof a.path === 'string' &&
            typeof a.old === 'string' &&
            typeof a.new === 'string'
          ) {
            const entry: DiffEntry = {
              id: makeId('diff'),
              path: a.path,
              before: a.old,
              after: a.new,
              at: Date.now(),
            };
            set({ diffEntries: [...get().diffEntries, entry] });
          }
        }
        break;
      }
      case 'tool_result': {
        set({
          messages: get().messages.map((m) =>
            m.kind === 'tool-call' && m.id === e.id
              ? {
                  ...m,
                  status: e.is_error ? 'error' : 'done',
                  output: e.output,
                  durationMs: e.duration_ms,
                }
              : m,
          ),
        });
        const next = new Map(get().pendingToolCalls);
        next.delete(e.id);
        set({
          pendingToolCalls: next,
          history: [
            ...get().history,
            { role: 'tool', tool_call_id: e.id, name: e.name, content: e.output },
          ],
        });
        break;
      }
      case 'message_end': {
        const msgs = get().messages;
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i]!;
          if (m.kind === 'assistant-streaming') {
            const toolCalls: ToolCall[] = [];
            for (let j = i + 1; j < msgs.length; j++) {
              const t = msgs[j]!;
              if (t.kind === 'tool-call') {
                toolCalls.push({ id: t.id, name: t.name, arguments: t.args });
              }
            }
            const assistantMsg: Message = {
              role: 'assistant',
              content: m.text,
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
              finish_reason: e.finish_reason,
            };
            set({
              messages: msgs.map((mm, idx) =>
                idx === i ? { ...m, kind: 'assistant-complete' as const, toolCalls } : mm,
              ),
              history: [...get().history, assistantMsg],
              stats: { ...get().stats, steps: get().stats.steps + 1 },
            });
            break;
          }
        }
        break;
      }
      case 'usage':
        set({
          stats: {
            ...get().stats,
            inputTokens:
              get().stats.inputTokens +
              e.input_tokens +
              (e.cache_read_input_tokens ?? 0) +
              (e.cache_creation_input_tokens ?? 0),
            outputTokens: get().stats.outputTokens + e.output_tokens,
            costUsd: get().stats.costUsd + e.cost_usd,
          },
        });
        break;
      case 'compaction':
        set({
          messages: [
            ...get().messages,
            {
              kind: 'compaction',
              id: makeId('compact'),
              beforeTokens: e.before_tokens,
              afterTokens: e.after_tokens,
              summary: e.summary,
              at: Date.now(),
            },
          ],
        });
        break;
      case 'plan_proposed':
        set({
          messages: [
            ...get().messages,
            {
              kind: 'plan',
              id: makeId('plan'),
              steps: e.steps,
              text: e.text,
              at: Date.now(),
            },
          ],
        });
        set({ pendingPlan: e.steps });
        break;
      case 'plan_step_status':
        set((s) => ({
          messages: s.messages.map((m) =>
            m.kind === 'plan'
              ? {
                  ...m,
                  steps: m.steps.map((st) =>
                    st.id === e.stepId ? { ...st, status: e.status } : st,
                  ),
                }
              : m,
          ),
        }));
        break;
      case 'error':
        set({
          phase: 'idle',
          messages: [
            ...get().messages,
            { kind: 'error', id: makeId('err'), message: e.error.message, at: Date.now() },
          ],
        });
        break;
      case 'session_end':
        set({ running: false, phase: 'idle', exitReason: e.reason });
        break;
      case 'permission_required':
      case 'permission_resolved':
      case 'permission_decision':
        break;
      case 'run_metrics':
        set({ lastRunMetrics: e.metrics });
        break;
      case 'thinking_end':
        // The CLI accumulates the thinking text as it arrives, so there is
        // nothing to close.
        break;
      case 'edit_ghost': {
        // A speculative edit preview. It is shown once the search/replace
        // pair is known, so the user can see what the edit would do.
        if (!e.ready || !e.preview) break;
        set({
          messages: [
            ...get().messages,
            {
              kind: 'info',
              id: makeId('ghost'),
              text: `➤ ghost: ${e.name} — ${e.preview.slice(0, 120)}…`,
              at: Date.now(),
            },
          ],
        });
        break;
      }
      case 'verification': {
        // The checks that ran and what they showed. The run's outcome is
        // not "the loop ended" — it is this.
        const summary = describeVerification(e.result);
        set({
          lastVerificationStatus: e.result.status,
          messages: [
            ...get().messages,
            {
              kind: 'info',
              id: makeId('verify'),
              text: `◇ ${summary}${e.result.checks.length > 0 ? `\n${e.result.checks.map((c) => `  ${c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : c.status === 'blocked' ? '⊘' : '·'} ${c.name}: ${c.summary}`).join('\n')}` : ''}`,
              at: Date.now(),
            },
          ],
        });
        break;
      }
      default: {
        // Every event variant is handled above. A new one has to be handled
        // deliberately rather than silently ignored, so this line must fail
        // to compile when a variant is added.
        const _exhaustive: never = e;
        void _exhaustive;
      }
    }
  },

  reset: (opts) => {
    // Never strand the agent on an unsettled permission promise.
    get().denyAllPermissions();
    set({
      sessionId: opts.sessionId,
      model: opts.model,
      providerId: opts.providerId,
      cwd: opts.cwd,
      running: false,
      input: '',
      cursorPos: 0,
      autocompleteSelectedIdx: 0,
      messages: [],
      history: [],
      stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: 0 },
      lastRunMetrics: null,
      pendingPermission: null,
      exitReason: null,
      pendingToolCalls: new Map(),
      permissionQueue: [],
      showSessions: false,
      showExplorer: false,
      showContext: false,
      autocompleteMode: null,
      pendingPlan: null,
      executingPlan: false,
      planMode: false,
      expandedToolCalls: new Set(),
      phase: 'idle',
      diffEntries: [],
      bgCount: 0,
      overlay: 'none',
      queuedInputs: [],
      jumpToMessageId: null,
    });
  },

  newAssistantId: () => makeId('asst'),
  newId: () => makeId('msg'),
  toggleExpandedToolCall: (id) =>
    set((s) => {
      const next = new Set(s.expandedToolCalls);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { expandedToolCalls: next };
    }),

  enqueueInput: (text) => set({ queuedInputs: [...get().queuedInputs, text] }),
  requestJumpToMessage: (id) => set({ jumpToMessageId: id }),
  popQueuedInput: () => {
    const q = get().queuedInputs;
    if (q.length === 0) return null;
    set({ queuedInputs: q.slice(0, -1) });
    return q[q.length - 1] ?? null;
  },
  shiftQueuedInput: () => {
    const q = get().queuedInputs;
    if (q.length === 0) return null;
    set({ queuedInputs: q.slice(1) });
    return q[0] ?? null;
  },
  clearQueuedInputs: () => {
    const n = get().queuedInputs.length;
    set({ queuedInputs: [] });
    return n;
  },
  toggleThinking: () => set((s) => ({ showThinking: !s.showThinking })),
}));

// ---------------------------------------------------------------------------
// Input line editing helpers
//
// The TUI edits the input line at a code-point cursor. All helpers are pure
// and surrogate-safe: they operate on the array of code points (`Array.from`),
// so cursor indexes never split emoji or astral-plane characters.
// ---------------------------------------------------------------------------

/** One applied edit: the new line text plus the resulting cursor position. */
export type InputEdit = { text: string; cursor: number };

const isSpace = (ch: string): boolean => /\s/.test(ch);

export function codePointLength(s: string): number {
  return [...s].length;
}

export function clampCursor(s: string, cursor: number): number {
  return Math.max(0, Math.min([...s].length, Math.round(cursor)));
}

export function insertAt(text: string, cursor: number, insert: string): InputEdit {
  const chars = [...text];
  const pos = clampCursor(text, cursor);
  return {
    text: [...chars.slice(0, pos), insert, ...chars.slice(pos)].join(''),
    cursor: pos + codePointLength(insert),
  };
}

export function deleteBackward(text: string, cursor: number, count = 1): InputEdit {
  const chars = [...text];
  const pos = clampCursor(text, cursor);
  const start = Math.max(0, pos - Math.max(1, count));
  return {
    text: [...chars.slice(0, start), ...chars.slice(pos)].join(''),
    cursor: start,
  };
}

export function deleteForward(text: string, cursor: number, count = 1): InputEdit {
  const chars = [...text];
  const pos = clampCursor(text, cursor);
  const end = Math.min(chars.length, pos + Math.max(1, count));
  return {
    text: [...chars.slice(0, pos), ...chars.slice(end)].join(''),
    cursor: pos,
  };
}

/** Index of the start of the word before the cursor (skips trailing spaces). */
export function wordStartBefore(text: string, cursor: number): number {
  const chars = [...text];
  let i = clampCursor(text, cursor);
  while (i > 0 && isSpace(chars[i - 1]!)) i--;
  while (i > 0 && !isSpace(chars[i - 1]!)) i--;
  return i;
}

/** Index just past the end of the word after the cursor (skips leading spaces). */
export function wordEndAfter(text: string, cursor: number): number {
  const chars = [...text];
  let i = clampCursor(text, cursor);
  while (i < chars.length && isSpace(chars[i]!)) i++;
  while (i < chars.length && !isSpace(chars[i]!)) i++;
  return i;
}

export function deleteWordBefore(text: string, cursor: number): InputEdit {
  const chars = [...text];
  const pos = clampCursor(text, cursor);
  const start = wordStartBefore(text, pos);
  return {
    text: [...chars.slice(0, start), ...chars.slice(pos)].join(''),
    cursor: start,
  };
}

export function deleteWordAfter(text: string, cursor: number): InputEdit {
  const chars = [...text];
  const pos = clampCursor(text, cursor);
  const end = wordEndAfter(text, pos);
  return {
    text: [...chars.slice(0, pos), ...chars.slice(end)].join(''),
    cursor: pos,
  };
}

const ESC = String.fromCharCode(27);
const CSI_RE = new RegExp(`${ESC}\\[[\\d;?]*[A-Za-z~]`, 'g');
const OSC_RE = new RegExp(`${ESC}\\][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)`, 'g');
const ESC_RE = new RegExp(`${ESC}[@-Z\\\\-_]`, 'g');

/**
 * Sanitize a pasted chunk for the single-line input box:
 * strip ANSI escape sequences (including bracketed-paste markers), turn
 * newlines into spaces and tabs into two spaces, and drop remaining C0
 * control characters. Surrogate-safe (iterates code points).
 */
export function sanitizePaste(raw: string): string {
  const stripped = raw.replace(CSI_RE, '').replace(OSC_RE, '').replace(ESC_RE, '');
  let out = '';
  for (const ch of stripped) {
    if (ch === '\n' || ch === '\r') {
      out += ' ';
      continue;
    }
    if (ch === '\t') {
      out += '  ';
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 32 || cp === 127) continue;
    out += ch;
  }
  return out;
}

/** Input history navigation state (in-session only, not persisted). */
export type HistoryNav = {
  /** Submitted inputs, newest first. */
  list: readonly string[];
  /** Position in `list` while navigating, or null when at the draft line. */
  idx: number | null;
  /** In-progress input saved when navigation starts. */
  draft: string;
};

/** Step to an older entry, saving the current draft on the first step. */
export function historyUp(nav: HistoryNav, current: string): HistoryNav & { value: string } {
  if (nav.list.length === 0) return { ...nav, value: current };
  const idx = nav.idx === null ? 0 : Math.min(nav.idx + 1, nav.list.length - 1);
  return {
    list: nav.list,
    idx,
    draft: nav.idx === null ? current : nav.draft,
    value: nav.list[idx] ?? '',
  };
}

/** Step to a newer entry; past the newest, restore the saved draft. */
export function historyDown(nav: HistoryNav): HistoryNav & { value: string } {
  if (nav.idx === null) return { ...nav, value: nav.draft };
  if (nav.idx === 0) {
    return { list: nav.list, idx: null, draft: nav.draft, value: nav.draft };
  }
  return { ...nav, idx: nav.idx - 1, value: nav.list[nav.idx - 1] ?? '' };
}

// ---------------------------------------------------------------------------
// text_delta batching
//
// A streaming turn emits one text_delta per token; applying each immediately
// rebuilds the full messages array per token (O(total) per token). Deltas are
// accumulated in `pendingDelta` and flushed once per microtask so React sees
// at most one messages update per tick. Any other event flushes the buffer
// first so message ordering is preserved.
// ---------------------------------------------------------------------------

let pendingDelta: { id: string; text: string } | null = null;
let deltaFlushQueued = false;

function flushTextDeltas(): void {
  const pending = pendingDelta;
  if (!pending) return;
  pendingDelta = null;
  deltaFlushQueued = false;
  useCliStore.setState((s) => ({
    messages: s.messages.map((m) =>
      m.kind === 'assistant-streaming' && m.id === pending.id
        ? { ...m, text: m.text + pending.text }
        : m,
    ),
  }));
}

function scheduleDeltaFlush(): void {
  if (deltaFlushQueued) return;
  deltaFlushQueued = true;
  queueMicrotask(() => {
    flushTextDeltas();
  });
}

// ---------------------------------------------------------------------------
// thinking_delta batching
//
// Same pattern as text_delta: reasoning tokens arrive one per event, and
// applying each immediately rebuilt the messages array per token. Deltas are
// accumulated in `pendingThinking` and flushed once per microtask. A thinking
// block is never created here twice for the same target: the first delta of a
// fresh block is applied synchronously so `flushThinkingDeltas` can always
// find its target by id.
// ---------------------------------------------------------------------------

let pendingThinking: { id: string; text: string } | null = null;
let thinkingFlushQueued = false;

function flushThinkingDeltas(): void {
  const pending = pendingThinking;
  if (!pending) return;
  pendingThinking = null;
  thinkingFlushQueued = false;
  useCliStore.setState((s) => ({
    messages: s.messages.map((m) =>
      m.kind === 'thinking' && m.id === pending.id ? { ...m, text: m.text + pending.text } : m,
    ),
  }));
}

function scheduleThinkingFlush(): void {
  if (thinkingFlushQueued) return;
  thinkingFlushQueued = true;
  queueMicrotask(() => {
    flushThinkingDeltas();
  });
}

function tryParseJson(s: string): unknown | undefined {
  if (s.trim().length === 0) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

function clampWidth(w: number): number {
  return Math.min(60, Math.max(14, Math.round(w)));
}
