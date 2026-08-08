import {
  type Compactor,
  type ContextManager,
  type ContextWindow,
  type RelatedFile,
  mergeSummary,
} from '@helion/context';
import type { SessionStore } from '@helion/sessions';
import type { CacheStrategy } from './cache.js';
import type { AgentEvent } from './events.js';
import { AutoApprovePermissionEngine } from './permissions.js';
import type { CompletionRequest, ModelProvider } from './provider.js';
import { type SchedulerOptions, executionBatches } from './scheduler.js';
import { SpeculativeExecutor, isSpeculatable } from './speculative.js';
import type {
  Message,
  PermissionEngine,
  PermissionRequestHandler,
  Tool,
  ToolCall,
  ToolContext,
  ToolResult,
} from './types.js';
import { type UsageTracker, costFor } from './usage.js';

export type AgentOptions = {
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  maxSteps?: number;
  maxTokens?: number;
  temperature?: number;
  permissions?: PermissionEngine;
  cwd?: string;
  env?: Readonly<Record<string, string>>;
  abortSignal?: AbortSignal;
  sessionId?: string;
  onPermissionRequest?: PermissionRequestHandler;

  repoMap?: string;
  contextManager?: ContextManager;
  summarizer?: Compactor;
  sessionStore?: SessionStore;
  usage?: UsageTracker;
  budgetExceededHalt?: boolean;
  cacheStrategy?: CacheStrategy;
  scheduler?: SchedulerOptions;
  /** Enables speculative execution of predicted read-only tools. */
  speculative?: boolean;
  /**
   * Per-tool-call timeout in milliseconds. When set, a tool call that exceeds
   * the timeout is aborted and reported as an error, so an unresponsive tool
   * (a parked permission prompt, a hung shell) cannot block the run forever.
   * Default: no timeout.
   */
  toolTimeoutMs?: number;
  /** Invoked as tool-call arguments stream, before the call completes. */
  onToolCallDelta?: (info: { id: string; name: string; argumentsBuffer: string }) => void;
  /**
   * Provides auto-included related files (Phase 9-E). Invoked per context-window
   * build; the resolved files are embedded in the system message.
   */
  relatedFilesProvider?: () => Promise<RelatedFile[]> | RelatedFile[];
};

const DEFAULT_MAX_STEPS = 25;
const DEFAULT_MAX_TOKENS = 8192;

const READ_ONLY_TOOLS = new Set(['read', 'glob', 'grep']);
const WRITE_TOOLS = new Set(['write', 'edit']);
const SHELL_TOOLS = new Set(['bash']);
const NETWORK_TOOLS = new Set(['network']);
const SUBAGENT_TOOLS = new Set(['subagent', 'review']);

type ToolExecutor = (
  call: ToolCall,
) => AsyncIterable<{ event: AgentEvent; message: Message | null }>;

export class Agent {
  protected readonly provider: ModelProvider;
  protected readonly tools: Tool[];
  protected readonly systemPrompt: string;
  protected readonly maxSteps: number;
  protected readonly maxTokens: number;
  protected readonly temperature: number | undefined;
  protected readonly permissions: PermissionEngine;
  protected readonly cwd: string;
  protected readonly env: Readonly<Record<string, string>>;
  protected readonly abortSignal: AbortSignal;
  protected readonly sessionId: string;
  protected readonly onPermissionRequest: PermissionRequestHandler | undefined;
  protected readonly repoMap: string | undefined;
  protected readonly contextManager: ContextManager | undefined;
  protected readonly summarizer: Compactor | undefined;
  protected readonly sessionStore: SessionStore | undefined;
  protected readonly usage: UsageTracker | undefined;
  protected readonly budgetExceededHalt: boolean;
  protected readonly cacheStrategy: CacheStrategy | undefined;
  protected readonly scheduler: SchedulerOptions | undefined;
  protected readonly speculative: SpeculativeExecutor | undefined;
  protected readonly toolTimeoutMs: number | undefined;
  protected readonly onToolCallDelta:
    | ((info: { id: string; name: string; argumentsBuffer: string }) => void)
    | undefined;
  protected readonly relatedFilesProvider:
    | (() => Promise<RelatedFile[]> | RelatedFile[])
    | undefined;

  constructor(options: AgentOptions) {
    this.provider = options.provider;
    this.tools = options.tools;
    this.systemPrompt = options.systemPrompt;
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.temperature = options.temperature;
    this.permissions = options.permissions ?? new AutoApprovePermissionEngine();
    this.cwd = options.cwd ?? process.cwd();
    this.env = options.env ?? (process.env as Record<string, string>);
    this.abortSignal = options.abortSignal ?? new AbortController().signal;
    this.sessionId = options.sessionId ?? randomId('sess');
    this.onPermissionRequest = options.onPermissionRequest;
    this.repoMap = options.repoMap;
    this.contextManager = options.contextManager;
    this.summarizer = options.summarizer;
    this.sessionStore = options.sessionStore;
    this.usage = options.usage;
    this.budgetExceededHalt = options.budgetExceededHalt ?? true;
    this.cacheStrategy = options.cacheStrategy;
    this.scheduler = options.scheduler;
    this.speculative = options.speculative
      ? new SpeculativeExecutor({ enabled: true, speculate: (call) => this.speculateRead(call) })
      : undefined;
    this.toolTimeoutMs = options.toolTimeoutMs;
    this.onToolCallDelta = options.onToolCallDelta;
    this.relatedFilesProvider = options.relatedFilesProvider;
  }

  async *run(messages: Message[]): AsyncIterable<AgentEvent> {
    yield* runLoop({
      provider: this.provider,
      tools: this.tools,
      systemPrompt: this.systemPrompt,
      maxSteps: this.maxSteps,
      cwd: this.cwd,
      env: this.env,
      abortSignal: this.abortSignal,
      sessionId: this.sessionId,
      sessionStore: this.sessionStore,
      contextManager: this.contextManager,
      summarizer: this.summarizer,
      repoMap: this.repoMap,
      maxTokens: this.maxTokens,
      ...(this.temperature !== undefined ? { temperature: this.temperature } : {}),
      executeToolCall: (call) => this.executeToolCall(call),
      initialMessages: messages,
      ...(this.usage ? { usage: this.usage, budgetExceededHalt: this.budgetExceededHalt } : {}),
      ...(this.cacheStrategy ? { cacheStrategy: this.cacheStrategy } : {}),
      ...(this.scheduler ? { scheduler: this.scheduler } : {}),
      ...(this.speculative ? { speculative: this.speculative } : {}),
      ...(this.onToolCallDelta ? { onToolCallDelta: this.onToolCallDelta } : {}),
      ...(this.relatedFilesProvider ? { relatedFilesProvider: this.relatedFilesProvider } : {}),
    });
  }

  protected async *executeToolCall(
    call: ToolCall,
  ): AsyncIterable<{ event: AgentEvent; message: Message | null }> {
    const tool = this.tools.find((t) => t.name === call.name);
    const start = Date.now();

    if (!tool) {
      const output = `Tool not found: ${call.name}`;
      yield this.toolResult(call, output, true, Date.now() - start);
      return;
    }

    const action = toolCallToAction(call, this.cwd);
    const baseDecision = await this.permissions.check(action);
    if (baseDecision === 'deny') {
      yield this.toolResult(call, `Denied by policy: ${call.name}`, true, Date.now() - start);
      return;
    }
    if (baseDecision === 'ask') {
      if (!this.onPermissionRequest) {
        yield this.toolResult(
          call,
          `No permission handler configured for ask decision on ${call.name}`,
          true,
          Date.now() - start,
        );
        return;
      }
      const request = { ...action, reason: `tool call: ${call.name}` };
      const requestId = randomId('perm');
      yield { event: { type: 'permission_required', request, requestId }, message: null };
      const answer = await this.resolvePermissionRequest(
        this.onPermissionRequest(request, requestId),
      );
      const granted = answer !== 'deny' && answer !== 'deny_always';
      const scope =
        answer === 'allow_session'
          ? 'session'
          : answer === 'allow_always' || answer === 'deny_always'
            ? 'always'
            : undefined;
      yield {
        event: {
          type: 'permission_resolved',
          request,
          requestId,
          decision: granted ? 'allow' : 'deny',
        },
        message: null,
      };
      if (scope !== undefined) {
        this.permissions.remember?.(action, granted ? 'allow' : 'deny', scope);
      }
      if (!granted) {
        yield this.toolResult(call, `Denied by user: ${call.name}`, true, Date.now() - start);
        return;
      }
    }

    // Serve a pre-computed speculative result only after the call is allowed,
    // so a permission decision (e.g. a mid-run `deny_always`) always wins over
    // a cache produced under an earlier policy.
    if (this.speculative && isSpeculatable(call.name)) {
      const hit = await this.speculative.peek(call);
      if (hit?.ok) {
        yield this.toolResult(call, hit.output, false, 0);
        return;
      }
    }

    const toolAbort = new AbortController();
    const onRunAbort = (): void => toolAbort.abort();
    if (this.abortSignal.aborted) toolAbort.abort();
    else this.abortSignal.addEventListener('abort', onRunAbort, { once: true });
    const timeoutId =
      this.toolTimeoutMs !== undefined
        ? setTimeout(() => toolAbort.abort(), this.toolTimeoutMs)
        : undefined;

    const ctx: ToolContext = {
      cwd: this.cwd,
      env: this.env,
      abortSignal: toolAbort.signal,
      permissions: this.permissions,
      provider: this.provider,
      ...(this.onPermissionRequest !== undefined
        ? { onPermissionRequest: this.onPermissionRequest }
        : {}),
    };

    let output: ToolResult;
    let isError = false;
    try {
      yield {
        event: { type: 'status', status: 'tool_executing', tool: call.name },
        message: null,
      };
      output = await this.runToolWithTimeout(tool.execute(call.arguments, ctx), toolAbort.signal);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      output = `Error executing ${call.name}: ${message}`;
      isError = true;
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (!this.abortSignal.aborted) this.abortSignal.removeEventListener('abort', onRunAbort);
    }

    if (!isError && WRITE_TOOLS.has(call.name)) {
      this.speculative?.clear();
    }

    yield this.toolResult(call, output, isError, Date.now() - start);
  }

  /**
   * Races a permission-request handler against the run's abort signal so an
   * aborted run (e.g. a daemon `stop()` with no client to answer the prompt)
   * resolves pending prompts to `deny` instead of blocking forever.
   */
  private async resolvePermissionRequest(
    request: ReturnType<NonNullable<AgentOptions['onPermissionRequest']>>,
  ): Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'> {
    if (this.abortSignal.aborted) return 'deny';
    return new Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'>(
      (resolve, reject) => {
        const onAbort = (): void => resolve('deny');
        this.abortSignal.addEventListener('abort', onAbort, { once: true });
        request.then(
          (answer) => {
            this.abortSignal.removeEventListener('abort', onAbort);
            resolve(answer);
          },
          (err) => {
            this.abortSignal.removeEventListener('abort', onAbort);
            reject(err);
          },
        );
      },
    );
  }

  /**
   * Runs a tool call, forcing rejection once the given signal fires so an
   * abort or per-tool timeout surfaces as a tool error instead of a hang.
   */
  private async runToolWithTimeout<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
      throw new Error('tool call aborted');
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => reject(new Error('tool call aborted or timed out'));
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }

  /**
   * Executes a predicted read-only call in the background for speculative
   * caching. Never throws; returns `{ ok: false }` on any failure so the real
   * execution path reports the error instead.
   */
  protected async speculateRead(
    call: ToolCall,
  ): Promise<{ ok: true; output: string } | { ok: false }> {
    try {
      const tool = this.tools.find((t) => t.name === call.name);
      if (!tool || !isSpeculatable(call.name)) return { ok: false };
      const action = toolCallToAction(call, this.cwd);
      const decision = await this.permissions.check(action);
      if (decision !== 'allow') return { ok: false };
      const ctx: ToolContext = {
        cwd: this.cwd,
        env: this.env,
        abortSignal: this.abortSignal,
        permissions: this.permissions,
        provider: this.provider,
        ...(this.onPermissionRequest !== undefined
          ? { onPermissionRequest: this.onPermissionRequest }
          : {}),
      };
      const output = await tool.execute(call.arguments, ctx);
      return { ok: true, output };
    } catch {
      return { ok: false };
    }
  }

  protected toolResult(
    call: ToolCall,
    output: string,
    isError: boolean,
    durationMs: number,
  ): { event: AgentEvent; message: Message } {
    return {
      event: {
        type: 'tool_result',
        id: call.id,
        name: call.name,
        output,
        is_error: isError,
        duration_ms: durationMs,
      },
      message: {
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: output,
      },
    };
  }
}

export type RunLoopOptions = {
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  maxSteps: number;
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal: AbortSignal;
  sessionId: string;
  sessionStore: SessionStore | undefined;
  contextManager: ContextManager | undefined;
  summarizer: Compactor | undefined;
  repoMap: string | undefined;
  maxTokens: number;
  temperature?: number;
  executeToolCall: ToolExecutor;
  initialMessages: Message[];
  usage?: UsageTracker;
  budgetExceededHalt?: boolean;
  cacheStrategy?: CacheStrategy;
  scheduler?: SchedulerOptions;
  speculative?: SpeculativeExecutor;
  onToolCallDelta?: (info: { id: string; name: string; argumentsBuffer: string }) => void;
  relatedFilesProvider?: () => Promise<RelatedFile[]> | RelatedFile[];
};

type CallModelResult = {
  assistantMessage: Message;
  pendingCalls: ToolCall[];
  events: AgentEvent[];
  finishReason: string | undefined;
  error: { message: string; code?: string } | undefined;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
};

type PendingCompaction = {
  beforeTokens: number;
  promise: Promise<string | null>;
  result: string | null | undefined;
};

const isEarlierSummary = (m: Message): boolean =>
  m.role === 'system' && typeof m.content === 'string' && m.content.startsWith('<earlier_summary>');

export async function* runLoop(opts: RunLoopOptions): AsyncIterable<AgentEvent> {
  let summary: string | null = null;
  let history: Message[] = [
    { role: 'system', content: opts.systemPrompt },
    ...opts.initialMessages,
  ];

  if (opts.sessionStore) {
    const rec = await opts.sessionStore.load(opts.sessionId);
    if (rec) {
      summary = rec.metadata.summary ?? null;
      history = [
        { role: 'system', content: opts.systemPrompt },
        ...rec.messages,
        ...opts.initialMessages,
      ];
      if (summary) {
        const summaryBlock: Message = {
          role: 'system',
          content: `<earlier_summary>\n${summary}\n</earlier_summary>`,
        };
        history = [
          history[0]!,
          summaryBlock,
          ...history.slice(1).filter((m) => !isEarlierSummary(m)),
        ];
      }
    }
    for (const m of opts.initialMessages) {
      await opts.sessionStore.appendMessage(opts.sessionId, m).catch(() => {});
    }
  }

  yield {
    type: 'session_start',
    session_id: opts.sessionId,
    model: opts.provider.model,
  };

  let pending: PendingCompaction | undefined;

  const buildWindow = async (): Promise<ContextWindow | null> => {
    if (!opts.contextManager) return null;
    const related = opts.relatedFilesProvider ? await opts.relatedFilesProvider() : [];
    return opts.contextManager.build({
      system: opts.systemPrompt,
      ...(opts.repoMap ? { repoMap: opts.repoMap } : {}),
      tools: opts.tools,
      history,
      related,
    });
  };

  /**
   * When the provider has an exact counting API (e.g. Anthropic `countTokens`),
   * confirm a local-estimate compaction trigger before actually summarizing.
   * The local BPE estimate may over-count; the exact check avoids paying for an
   * unnecessary summarization pass. Providers without exact counting always
   * defer to the local estimate (returns `true`).
   */
  const shouldCompact = async (win: ContextWindow): Promise<boolean> => {
    const provider = opts.provider;
    if (
      !provider.capabilities.supportsExactCount ||
      typeof provider.countRequestTokens !== 'function'
    ) {
      return true;
    }
    try {
      const request: CompletionRequest = {
        model: provider.model,
        messages: opts.contextManager!.toMessages(win),
        tools: win.tools,
        ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      };
      const exact = await provider.countRequestTokens(request);
      if (exact === null) return true;
      return exact > opts.contextManager!.budget.total * 0.9;
    } catch {
      return true;
    }
  };

  const applyCompaction = async (newSummary: string, beforeTokens: number): Promise<AgentEvent> => {
    summary = mergeSummary(summary, newSummary);
    history = [
      history[0]!,
      { role: 'system', content: `<earlier_summary>\n${summary}\n</earlier_summary>` },
      ...history.slice(1).filter((m) => !isEarlierSummary(m)),
    ];
    const win = await buildWindow();
    const afterTokens = win ? opts.contextManager!.estimate(win) : 0;
    if (opts.sessionStore) {
      void opts.sessionStore
        .appendCompaction(opts.sessionId, { beforeTokens, afterTokens, summary })
        .catch(() => {});
    }
    return {
      type: 'compaction',
      before_tokens: beforeTokens,
      after_tokens: afterTokens,
      summary,
    };
  };

  const consumePendingCompaction = async (): Promise<AgentEvent[]> => {
    if (!pending || pending.result === undefined) return [];
    const done = pending;
    pending = undefined;
    return done.result ? [await applyCompaction(done.result, done.beforeTokens)] : [];
  };

  const flushPendingCompaction = async (): Promise<AgentEvent[]> => {
    if (!pending) return [];
    const done = pending;
    pending = undefined;
    const result = await done.promise;
    return result ? [await applyCompaction(result, done.beforeTokens)] : [];
  };

  for (let step = 0; step < opts.maxSteps; step++) {
    if (opts.abortSignal.aborted) {
      yield { type: 'session_end', reason: 'aborted' };
      return;
    }

    if (opts.contextManager && opts.summarizer) {
      for (const ev of await consumePendingCompaction()) yield ev;

      if (!pending) {
        const win = await buildWindow();
        if (win && opts.contextManager.needsCompaction(win)) {
          if (await shouldCompact(win)) {
            const plan = opts.contextManager.planCompaction(win);
            history = plan.keep;
            const promise = opts.contextManager
              .summarizeHierarchy(plan.toSummarize, opts.summarizer, {
                systemHint: opts.systemPrompt,
                maxSummaryTokens: plan.maxSummaryTokens,
              })
              .then(
                (s): string | null => (s.length > 0 ? s : null),
                (): null => null,
              );
            const next: PendingCompaction = {
              beforeTokens: win.totalTokens,
              promise,
              result: undefined,
            };
            pending = next;
            void promise.then((s) => {
              if (pending === next) pending.result = s;
            });
          }
        }
      }
    }

    yield { type: 'status', status: 'thinking' };

    const result = await callModel({
      provider: opts.provider,
      tools: opts.tools,
      history,
      maxTokens: opts.maxTokens,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      abortSignal: opts.abortSignal,
      ...(opts.cacheStrategy ? { cacheStrategy: opts.cacheStrategy } : {}),
      ...(opts.onToolCallDelta ? { onToolCallDelta: opts.onToolCallDelta } : {}),
    });
    for (const ev of result.events) yield ev;

    if (result.error) {
      for (const ev of await flushPendingCompaction()) yield ev;
      yield { type: 'session_end', reason: 'error' };
      return;
    }

    if (opts.usage) {
      const inTok = result.usage?.input_tokens ?? 0;
      const outTok = result.usage?.output_tokens ?? 0;
      const cacheRead = result.usage?.cache_read_input_tokens ?? 0;
      const cacheCreation = result.usage?.cache_creation_input_tokens ?? 0;
      if (inTok > 0 || outTok > 0) {
        const { costUsd, total } = opts.usage.record(inTok, outTok, {
          readInputTokens: cacheRead,
          creationInputTokens: cacheCreation,
        });
        yield {
          type: 'usage',
          input_tokens: inTok,
          output_tokens: outTok,
          ...(cacheRead > 0 ? { cache_read_input_tokens: cacheRead } : {}),
          ...(cacheCreation > 0 ? { cache_creation_input_tokens: cacheCreation } : {}),
          cost_usd: costUsd,
        };
        void total;
      }
      if (opts.budgetExceededHalt !== false && opts.usage.snapshot().costUsd > 0) {
        const nextCost = costFor(opts.provider.model, inTok, outTok, {
          readInputTokens: cacheRead,
          creationInputTokens: cacheCreation,
        });
        if (opts.usage.wouldExceedBudget(0, 0) && nextCost > 0) {
          for (const ev of await flushPendingCompaction()) yield ev;
          yield { type: 'session_end', reason: 'budget_exceeded' };
          return;
        }
      }
    }

    history.push(result.assistantMessage);
    if (opts.sessionStore) {
      await opts.sessionStore
        .appendMessage(opts.sessionId, result.assistantMessage)
        .catch(() => {});
    }

    if (result.pendingCalls.length === 0) {
      yield {
        type: 'message_end',
        finish_reason: normalizeFinishReason(result.finishReason),
      };
      for (const ev of await flushPendingCompaction()) yield ev;
      yield { type: 'session_end', reason: 'completed' };
      return;
    }

    yield {
      type: 'message_end',
      finish_reason: 'tool_use',
    };

    const batches = executionBatches(result.pendingCalls, opts.scheduler ?? {});
    for (const batch of batches) {
      if (opts.abortSignal.aborted) {
        yield { type: 'session_end', reason: 'aborted' };
        return;
      }

      // Execute independent calls concurrently, merging their event streams.
      // Events are yielded as they arrive (so permission prompts surface
      // immediately); tool messages are appended in original call order to
      // keep history deterministic for the next model turn.
      const entries = batch.map((call) => ({
        call,
        iter: opts.executeToolCall(call)[Symbol.asyncIterator](),
      }));

      for await (const { event, message, callId } of mergeToolExecutions(entries)) {
        yield event;
        if (message !== null) {
          history.push(message);
          if (opts.sessionStore) {
            await opts.sessionStore.appendMessage(opts.sessionId, message).catch(() => {});
          }
        }
        void callId;
      }

      // After each batch, learn the executed calls into the speculative index
      // and pre-fire predicted read-only follow-ups for the next model turn.
      opts.speculative?.afterTurn(batch);
    }
  }

  for (const ev of await flushPendingCompaction()) yield ev;
  yield { type: 'session_end', reason: 'max_steps' };
}

async function callModel(opts: {
  provider: ModelProvider;
  tools: Tool[];
  history: Message[];
  maxTokens: number;
  temperature?: number;
  abortSignal: AbortSignal;
  cacheStrategy?: CacheStrategy;
  onToolCallDelta?: (info: { id: string; name: string; argumentsBuffer: string }) => void;
}): Promise<CallModelResult> {
  const req: CompletionRequest = {
    model: opts.provider.model,
    messages: opts.history,
    tools: opts.tools,
    max_tokens: opts.maxTokens,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    signal: opts.abortSignal,
  };

  if (opts.cacheStrategy && opts.provider.capabilities.supportsPromptCache) {
    const cache = await opts.cacheStrategy.annotate(req, (text) => opts.provider.countTokens(text));
    if (cache.breakpoints.length > 0) req.cache = cache;
  }

  const events: AgentEvent[] = [];
  const pendingCalls = new Map<
    string,
    { name: string; argsBuffer: string; resolvedArgs?: unknown }
  >();

  let assistantContent = '';
  let finishReason: string | undefined;
  let usage:
    | {
        input_tokens: number;
        output_tokens: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      }
    | undefined;
  let error: { message: string; code?: string } | undefined;

  events.push({ type: 'message_start', role: 'assistant' });

  try {
    for await (const chunk of opts.provider.complete(req)) {
      switch (chunk.type) {
        case 'message_start':
          break;
        case 'text_delta':
          assistantContent += chunk.text;
          events.push({ type: 'text_delta', delta: chunk.text });
          break;
        case 'tool_call_start':
          pendingCalls.set(chunk.id, { name: chunk.name, argsBuffer: '' });
          events.push({
            type: 'tool_call_start',
            id: chunk.id,
            name: chunk.name,
          });
          break;
        case 'tool_call_delta': {
          const pending = pendingCalls.get(chunk.id);
          if (pending) pending.argsBuffer += chunk.arguments_delta;
          events.push({
            type: 'tool_call_delta',
            id: chunk.id,
            arguments_delta: chunk.arguments_delta,
          });
          opts.onToolCallDelta?.({
            id: chunk.id,
            name: pending?.name ?? '',
            argumentsBuffer: pending?.argsBuffer ?? '',
          });
          break;
        }
        case 'tool_call_end': {
          const pending = pendingCalls.get(chunk.id);
          if (pending) {
            pending.resolvedArgs = chunk.arguments;
            pending.argsBuffer = '';
          }
          events.push({
            type: 'tool_call_end',
            id: chunk.id,
            name: chunk.name,
            arguments: chunk.arguments,
          });
          break;
        }
        case 'message_end':
          finishReason = chunk.finish_reason;
          if (chunk.usage) usage = chunk.usage;
          break;
        case 'error':
          error = chunk.error;
          events.push({ type: 'error', error: chunk.error });
          break;
      }
    }
  } catch (err) {
    error = {
      message: err instanceof Error ? err.message : String(err),
      code: 'provider_threw',
    };
    events.push({ type: 'error', error });
  }

  const calls: ToolCall[] = [];
  for (const ev of events) {
    if (ev.type === 'tool_call_end') {
      calls.push({ id: ev.id, name: ev.name, arguments: ev.arguments });
    }
  }

  const assistantMessage: Message = {
    role: 'assistant',
    content: assistantContent,
    ...(calls.length > 0 ? { tool_calls: calls } : {}),
    ...(finishReason ? { finish_reason: finishReason } : {}),
  };

  if (usage) {
    events.push({
      type: 'usage',
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      ...(usage.cache_read_input_tokens !== undefined && usage.cache_read_input_tokens > 0
        ? { cache_read_input_tokens: usage.cache_read_input_tokens }
        : {}),
      ...(usage.cache_creation_input_tokens !== undefined && usage.cache_creation_input_tokens > 0
        ? { cache_creation_input_tokens: usage.cache_creation_input_tokens }
        : {}),
      cost_usd: 0,
    });
  }

  return {
    assistantMessage,
    pendingCalls: calls,
    events,
    finishReason,
    error,
    ...(usage ? { usage } : {}),
  };
}

function normalizeFinishReason(
  reason: string | undefined,
): 'stop' | 'tool_use' | 'max_tokens' | 'error' {
  if (reason === 'tool_use' || reason === 'max_tokens' || reason === 'error') return reason;
  return 'stop';
}

function randomId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

type ToolExecutionEntry = {
  call: ToolCall;
  iter: AsyncIterator<{ event: AgentEvent; message: Message | null }>;
};

type MergedToolEvent = {
  event: AgentEvent;
  message: Message | null;
  callId: string;
};

/**
 * Runs several tool-execution iterators concurrently and yields their events
 * as they arrive. Back-pressure is avoided by eagerly pulling from every
 * iterator and feeding a shared queue, so permission prompts (which block on
 * user input) surface immediately instead of waiting for sibling calls.
 */
async function* mergeToolExecutions(entries: ToolExecutionEntry[]): AsyncIterable<MergedToolEvent> {
  if (entries.length === 0) return;

  const queue: Array<MergedToolEvent> = [];
  let closed = 0;
  let wake: (() => void) | null = null;

  const push = (item: MergedToolEvent): void => {
    queue.push(item);
    if (wake) {
      wake();
      wake = null;
    }
  };

  const notifyClosed = (): void => {
    closed += 1;
    if (wake && closed === entries.length) {
      wake();
      wake = null;
    }
  };

  for (const entry of entries) {
    const drain = async (): Promise<void> => {
      try {
        // No abort break here: every tool generator now terminates promptly on
        // abort (permission prompts race the signal; tool calls reject through
        // runToolWithTimeout), so draining to completion lets the final denied
        // tool_result surface before the run-loop observes the abort.
        while (true) {
          const next = await entry.iter.next();
          if (next.done) break;
          push({ event: next.value.event, message: next.value.message, callId: entry.call.id });
        }
      } catch {
        // A failing iterator is reported via its own events; never crash the merge.
      } finally {
        notifyClosed();
      }
    };
    void drain();
  }

  while (closed < entries.length || queue.length > 0) {
    if (queue.length === 0) {
      if (closed === entries.length) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      continue;
    }
    yield queue.shift()!;
  }
}

function toolCallToAction(call: ToolCall, cwd: string): import('./types.js').PermissionAction {
  const name = call.name.toLowerCase();
  if (READ_ONLY_TOOLS.has(name)) {
    const path = stringArg(call.arguments, 'path');
    return { kind: 'file_read', path: path ?? call.name };
  }
  if (WRITE_TOOLS.has(name)) {
    const path = stringArg(call.arguments, 'path');
    return { kind: 'file_write', path: path ?? call.name };
  }
  if (SHELL_TOOLS.has(name)) {
    const command = stringArg(call.arguments, 'command');
    return { kind: 'shell', command: command ?? call.name, cwd };
  }
  if (NETWORK_TOOLS.has(name)) {
    const url = stringArg(call.arguments, 'url');
    return { kind: 'network', url: url ?? call.name };
  }
  if (SUBAGENT_TOOLS.has(name)) {
    const task = stringArg(call.arguments, 'task') ?? stringArg(call.arguments, 'target');
    return { kind: 'subagent', tool: call.name, task: task ?? '' };
  }
  return { kind: 'shell', command: call.name, cwd };
}

function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}
