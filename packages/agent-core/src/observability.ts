// Run-level observability: correlation, durable trace persistence, security
// audit records, and the metrics event.
//
// This wraps the event stream rather than living inside the loop branches, so
// every path that emits an event gets the same treatment: normal turns, aborts,
// context overflows, budget stops, provider errors, and plan execution.

import nodePath from 'node:path';
import { redactSecrets } from '@helion/security';
import type { AgentEvent, RunMetrics } from './events.js';
import type { AgentSessionStore, AuditEventInput } from './persistence.js';
import { REPLAY_MAGIC, type ReplayRecord, replayLine } from './replay.js';
import { SHELL_TOOLS, WRITE_TOOLS } from './scheduler.js';
import type { PermissionAction, PermissionSource, ToolOrigin } from './types.js';
import { isVerificationResult } from './verification.js';

export type ObservabilityOptions = {
  runId: string;
  traceId: string;
  sessionId: string;
  cwd: string;
  /** Durable replay/trace sink. Absent means events are not recorded. */
  traceStore?: AgentSessionStore;
  /**
   * Append-only security audit sink. This is separate from the trace: audit
   * records are security decisions, not a debugging feed, and writing one
   * per event would fsync every text delta.
   */
  auditStore?: AgentSessionStore;
  /** Emit `run_metrics` even when no store is configured. */
  emitMetrics?: boolean;
  /** Milliseconds the context layer spent retrieving related files. */
  retrievalMs?: number;
  /** Fixed start time for deterministic tests. */
  startedAt?: number;
};

type ToolCallInfo = {
  name: string;
  arguments: unknown;
  origin?: ToolOrigin;
  source?: string;
};

type CorrelationState = {
  stepIndex: number;
  stepId: string | undefined;
  modelIndex: number;
  modelCallId: string | undefined;
};

/**
 * Wraps a run's event stream with correlation IDs, durable replay records,
 * security audit records, and a terminal `run_metrics` event.
 */
export async function* observeRun(
  source: AsyncIterable<AgentEvent>,
  opts: ObservabilityOptions,
): AsyncIterable<AgentEvent> {
  const state = new RunObserver(opts);
  for await (const raw of source) {
    if (raw.type === 'session_end') {
      const terminal = state.correlate(state.withDuration(raw));
      state.observe(terminal);
      if (state.shouldEmitMetrics) {
        const metrics = state.correlate({
          type: 'run_metrics',
          metrics: state.metrics(terminal),
        });
        for (const injected of await state.persist(metrics)) yield injected;
        yield metrics;
      }
      for (const injected of await state.persist(terminal)) yield injected;
      for (const injected of await state.audit(terminal)) yield injected;
      yield terminal;
      continue;
    }

    const event = state.correlate(state.withPermissionWait(raw));
    state.observe(event);
    for (const injected of await state.persist(event)) yield injected;
    for (const injected of await state.audit(event)) yield injected;
    yield event;
  }
}

class RunObserver {
  readonly shouldEmitMetrics: boolean;
  private readonly startedAt: number;
  private readonly state: CorrelationState = {
    stepIndex: -1,
    stepId: undefined,
    modelIndex: 0,
    modelCallId: undefined,
  };
  private readonly calls = new Map<string, ToolCallInfo>();
  private readonly permissionAskedAt = new Map<string, number>();
  private readonly modelSamples: number[] = [];
  private readonly toolSamples: number[] = [];
  private readonly permissionSamples: number[] = [];

  private eventCounter = 0;
  private traceSeq = 0;
  private traceFailure: string | null = null;
  private auditFailure: string | null = null;

  private steps = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private costUsd = 0;
  private modelCalls = 0;
  private modelDurationMs = 0;
  private modelRequestMs = 0;
  private modelTtftMs = 0;
  private retryCount = 0;
  private retryWaitMs = 0;
  private contextBuilds = 0;
  private contextDurationMs = 0;
  private contextRetrievalMs = 0;
  private compactions = 0;
  private compactionMs = 0;
  private toolCalls = 0;
  private toolDurationMs = 0;
  private approvalWaitMs = 0;
  private toolErrors = 0;
  private permissionChecks = 0;
  private permissionPrompts = 0;
  private permissionDenials = 0;
  private permissionWaitMs = 0;
  private verificationRuns = 0;
  private verificationStatus: RunMetrics['verification']['status'];

  constructor(private readonly opts: ObservabilityOptions) {
    this.startedAt = opts.startedAt ?? Date.now();
    this.shouldEmitMetrics =
      opts.emitMetrics ?? (opts.traceStore !== undefined || opts.auditStore !== undefined);
  }

  correlate(event: AgentEvent): AgentEvent {
    const step = this.stepFor(event);
    this.eventCounter += 1;
    return {
      ...event,
      event_id: `${this.opts.runId}:${this.eventCounter}`,
      run_id: this.opts.runId,
      trace_id: this.opts.traceId,
      ...(step.stepId !== undefined ? { span_id: step.stepId } : {}),
      ...(step.stepId !== undefined ? { step_id: step.stepId } : {}),
      ...(step.stepIndex >= 0 ? { step_index: step.stepIndex } : {}),
      ...(step.modelCallId !== undefined ? { model_call_id: step.modelCallId } : {}),
    };
  }

  withDuration(event: Extract<AgentEvent, { type: 'session_end' }>): AgentEvent {
    const end: AgentEvent = {
      ...event,
      duration_ms: Math.max(0, Date.now() - this.startedAt),
    };
    return end;
  }

  withPermissionWait(event: AgentEvent): AgentEvent {
    if (event.type !== 'permission_resolved' || event.approval_wait_ms !== undefined) {
      return event;
    }
    const askedAt = this.permissionAskedAt.get(event.requestId);
    if (askedAt === undefined) return event;
    this.permissionAskedAt.delete(event.requestId);
    return { ...event, approval_wait_ms: Math.max(0, Date.now() - askedAt) };
  }

  observe(event: AgentEvent): void {
    switch (event.type) {
      case 'permission_required':
        this.permissionAskedAt.set(event.requestId, Date.now());
        this.permissionPrompts += 1;
        break;
      case 'permission_decision':
        this.permissionChecks += 1;
        if (event.decision === 'deny') this.permissionDenials += 1;
        break;
      case 'permission_resolved':
        if (event.approval_wait_ms !== undefined) {
          this.permissionWaitMs += event.approval_wait_ms;
          this.permissionSamples.push(event.approval_wait_ms);
        }
        break;
      case 'tool_call_end':
        this.calls.set(event.id, {
          name: event.name,
          arguments: event.arguments,
          ...(event.origin !== undefined ? { origin: event.origin } : {}),
          ...(event.source !== undefined ? { source: event.source } : {}),
        });
        break;
      case 'tool_result': {
        this.toolCalls += 1;
        this.toolDurationMs += event.duration_ms;
        this.toolSamples.push(event.duration_ms);
        if (event.approval_wait_ms !== undefined) {
          this.approvalWaitMs += event.approval_wait_ms;
        }
        if (event.is_error) this.toolErrors += 1;
        break;
      }
      case 'message_end':
        this.modelCalls += 1;
        if (event.duration_ms !== undefined) {
          this.modelDurationMs += event.duration_ms;
          this.modelSamples.push(event.duration_ms);
        }
        if (event.request_ms !== undefined) this.modelRequestMs += event.request_ms;
        if (event.ttft_ms !== undefined) this.modelTtftMs += event.ttft_ms;
        if (event.retry_count !== undefined) this.retryCount += event.retry_count;
        if (event.retry_wait_ms !== undefined) this.retryWaitMs += event.retry_wait_ms;
        if (event.context_ms !== undefined && event.context_ms > 0) {
          this.contextBuilds += 1;
          this.contextDurationMs += event.context_ms;
        }
        if (event.retrieval_ms !== undefined) this.contextRetrievalMs += event.retrieval_ms;
        break;
      case 'error':
        // Provider failures carry the same timing fields as a successful
        // call; count them so a run that only ever failed still reports the
        // time spent waiting on the provider.
        if (event.duration_ms !== undefined) {
          this.modelCalls += 1;
          this.modelDurationMs += event.duration_ms;
          this.modelSamples.push(event.duration_ms);
          if (event.request_ms !== undefined) this.modelRequestMs += event.request_ms;
          if (event.ttft_ms !== undefined) this.modelTtftMs += event.ttft_ms;
          if (event.retry_count !== undefined) this.retryCount += event.retry_count;
          if (event.retry_wait_ms !== undefined) this.retryWaitMs += event.retry_wait_ms;
        }
        break;
      case 'usage':
        this.inputTokens +=
          event.input_tokens +
          (event.cache_read_input_tokens ?? 0) +
          (event.cache_creation_input_tokens ?? 0);
        this.outputTokens += event.output_tokens;
        this.costUsd += event.cost_usd;
        break;
      case 'compaction':
        this.compactions += 1;
        this.compactionMs += event.duration_ms ?? 0;
        break;
      case 'verification':
        this.verificationRuns += 1;
        this.verificationStatus = event.result.status;
        break;
      case 'session_end':
        if (event.verification !== undefined) this.verificationStatus = event.verification;
        break;
      default:
        break;
    }
  }

  metrics(terminal: AgentEvent): RunMetrics {
    const duration = terminal.type === 'session_end' ? terminal.duration_ms : undefined;
    return {
      started_at: this.startedAt,
      duration_ms: duration ?? Math.max(0, Date.now() - this.startedAt),
      steps: this.steps,
      model: {
        calls: this.modelCalls,
        duration_ms: this.modelDurationMs,
        request_ms: this.modelRequestMs,
        ttft_ms: this.modelTtftMs,
        retry_count: this.retryCount,
        retry_wait_ms: this.retryWaitMs,
        input_tokens: this.inputTokens,
        output_tokens: this.outputTokens,
        cost_usd: this.costUsd,
        p50_ms: percentile(this.modelSamples, 50),
        p95_ms: percentile(this.modelSamples, 95),
      },
      context: {
        builds: this.contextBuilds,
        duration_ms: this.contextDurationMs,
        retrieval_ms: this.contextRetrievalMs + (this.opts.retrievalMs ?? 0),
        compactions: this.compactions,
        compaction_ms: this.compactionMs,
      },
      tools: {
        calls: this.toolCalls,
        duration_ms: this.toolDurationMs,
        approval_wait_ms: this.approvalWaitMs,
        errors: this.toolErrors,
        p50_ms: percentile(this.toolSamples, 50),
        p95_ms: percentile(this.toolSamples, 95),
      },
      permissions: {
        checks: this.permissionChecks,
        prompts: this.permissionPrompts,
        denials: this.permissionDenials,
        wait_ms: this.permissionWaitMs,
        p50_wait_ms: percentile(this.permissionSamples, 50),
        p95_wait_ms: percentile(this.permissionSamples, 95),
      },
      verification: {
        runs: this.verificationRuns,
        ...(this.verificationStatus !== undefined ? { status: this.verificationStatus } : {}),
      },
    };
  }

  async persist(event: AgentEvent): Promise<AgentEvent[]> {
    const store = this.opts.traceStore;
    if (!store) return [];
    try {
      this.traceSeq += 1;
      const record: ReplayRecord = {
        magic: REPLAY_MAGIC,
        seq: this.traceSeq,
        t: Math.max(0, Date.now() - this.startedAt),
        event,
      };
      await store.appendReplayLine(this.opts.sessionId, redactSecrets(replayLine(record)).text);
      return [];
    } catch (err) {
      // Keep the in-memory run alive and leave the sequence number consumed.
      // Reusing it would make the persisted trace look contiguous and hide
      // the missing record from replay integrity checks.
      if (this.traceFailure !== null) return [];
      this.traceFailure = errorMessage(err);
      return [
        this.correlate({
          type: 'error',
          error: {
            message: `Could not persist trace: ${this.traceFailure}`,
            code: 'trace_write_failed',
          },
        }),
      ];
    }
  }

  async audit(event: AgentEvent): Promise<AgentEvent[]> {
    const store = this.opts.auditStore;
    if (!store) return [];
    const entries = auditEntries(event, this.calls, this.opts.cwd);
    const injected: AgentEvent[] = [];
    for (const entry of entries) {
      try {
        await store.appendAuditEvent(this.opts.sessionId, {
          ...entry,
          ...(event.run_id !== undefined ? { run_id: event.run_id } : {}),
          ...(event.trace_id !== undefined ? { trace_id: event.trace_id } : {}),
          ...(event.event_id !== undefined ? { event_id: event.event_id } : {}),
          ...(event.step_id !== undefined ? { step_id: event.step_id } : {}),
          ...(event.step_index !== undefined ? { step_index: event.step_index } : {}),
          ...(event.model_call_id !== undefined ? { model_call_id: event.model_call_id } : {}),
        });
      } catch (err) {
        if (this.auditFailure === null) {
          this.auditFailure = errorMessage(err);
          injected.push(
            this.correlate({
              type: 'error',
              error: {
                message: `Could not write security audit log: ${this.auditFailure}`,
                code: 'audit_write_failed',
              },
            }),
          );
        }
        break;
      }
    }
    return injected;
  }

  private stepFor(event: AgentEvent): CorrelationState {
    if (event.type === 'status' && event.status === 'thinking') {
      this.startStep();
    } else if (event.type === 'plan_step_status' && event.status === 'running') {
      this.startStep(typeof event.stepIndex === 'number' ? event.stepIndex : undefined);
    } else if (event.type === 'message_start' && event.role === 'assistant') {
      if (this.state.stepId === undefined) this.startStep(0);
    } else if (event.type === 'tool_call_start' && this.state.stepId === undefined) {
      this.startStep(0);
    }

    if (event.type === 'message_start' && event.role === 'assistant') {
      this.modelIndexForEvent();
    }

    return { ...this.state };
  }

  private startStep(index?: number): void {
    this.state.stepIndex = index ?? this.state.stepIndex + 1;
    this.state.stepId = `step_${this.state.stepIndex}`;
    this.state.modelIndex = 0;
    this.state.modelCallId = undefined;
    this.steps += 1;
  }

  private modelIndexForEvent(): void {
    this.state.modelIndex += 1;
    this.state.modelCallId = `${this.state.stepId ?? 'step_0'}:model:${this.state.modelIndex}`;
  }
}

function auditEntries(
  event: AgentEvent,
  calls: Map<string, ToolCallInfo>,
  cwd: string,
): AuditEventInput[] {
  switch (event.type) {
    case 'permission_decision':
      return [
        {
          category: 'permission',
          action: event.request.kind,
          outcome: event.decision,
          subject: {
            ...auditSubject(event.request),
            source: event.source.kind,
            rule: event.source.rule ?? null,
            tool_call_id: event.tool_call_id ?? null,
            tool_name: event.tool_name ?? null,
          },
          message: redact(event.source.label, 300),
        },
      ];
    case 'permission_resolved':
      return [
        {
          category: 'permission',
          action: 'prompt_answer',
          outcome: event.decision,
          subject: {
            request: event.request.kind,
            answer: event.answer ?? null,
            scope: event.scope ?? null,
            source: event.source?.kind ?? null,
            tool_call_id: event.tool_call_id ?? null,
            tool_name: event.tool_name ?? null,
            wait_ms: event.approval_wait_ms ?? null,
          },
          message: redact(event.source?.label ?? `user:${event.decision}`, 300),
        },
      ];
    case 'tool_call_end': {
      // Sandbox lifecycle starts before the tool runs: record the plan
      // attempt now so a setup failure reconstructs as
      // planned -> spawn_failed with the backend named on the terminal
      // record (tools report it in result meta).
      if (event.name === 'bash' || event.name === 'verify') {
        return [
          {
            category: 'sandbox',
            action: event.name,
            outcome: 'planned',
            subject: {
              tool: event.name,
              tool_call_id: event.id,
              command: redact(stringArg(event.arguments ?? {}, 'command') ?? '', 300) || null,
              cwd: redact(cwd, 300),
              sandbox_backend: null,
              sandbox_phase: 'planned',
            },
            message: `${event.name} sandbox plan attempted`,
          },
        ];
      }
      return [];
    }
    case 'tool_result': {
      const info = calls.get(event.id);
      const origin = event.origin ?? info?.origin;
      const source = event.source ?? info?.source;
      const subject: Record<string, string | number | boolean | null> = {
        tool: event.name,
        tool_call_id: event.id,
        origin: origin ?? null,
        source: source ?? null,
        error_code: event.error_code ?? null,
        duration_ms: event.duration_ms,
      };
      const callArgs = info?.arguments ?? {};
      const pathArg = stringArg(callArgs, 'path');
      const commandArg = stringArg(callArgs, 'command');

      // Extension execution is auditable on its own, even for tools that also
      // touch files or run commands, because the trust boundary is the origin.
      if (origin !== undefined && origin !== 'builtin') {
        return [
          {
            category: 'extension',
            action: event.name,
            outcome: event.is_error ? 'failure' : 'success',
            subject,
            message: redact(
              `extension ${origin} executed ${event.name}${event.error_code ? ` (${event.error_code})` : ''}`,
              400,
            ),
          },
        ];
      }

      if (event.name === 'bash' || event.name === 'verify' || SHELL_TOOLS.has(event.name)) {
        if (
          event.name === 'verify' &&
          event.structured?.type === 'json' &&
          isVerificationResult(event.structured.data)
        ) {
          const setupFailures = event.structured.data.checks.filter(
            (check) => check.status === 'blocked' && check.summary.startsWith('E_SANDBOX_SETUP:'),
          );
          const timeoutFailures = event.structured.data.checks.filter(
            (check) => check.status === 'failed' && check.summary.startsWith('E_TOOL_TIMEOUT:'),
          );
          const sandboxFailures = [
            ...setupFailures.map((check) => ({ check, errorCode: 'E_SANDBOX_SETUP' })),
            ...timeoutFailures.map((check) => ({ check, errorCode: 'E_TOOL_TIMEOUT' })),
          ];
          if (sandboxFailures.length > 0) {
            return sandboxFailures.map(({ check, errorCode }) => ({
              category: 'sandbox',
              action: 'verify',
              outcome: 'failure',
              subject: {
                ...subject,
                error_code: errorCode,
                command: redact(check.command, 300),
                cwd: redact(cwd, 300),
                sandbox_backend: event.meta?.backend ?? null,
                sandbox_phase:
                  errorCode === 'E_SANDBOX_SETUP' ? 'spawn_failed' : 'timeout',
              },
              message: redact(check.summary, 400),
            }));
          }
        }
        return [
          {
            category: 'sandbox',
            action: event.name,
            outcome: event.is_error ? 'failure' : 'success',
            subject: {
              ...subject,
              command: commandArg === null ? null : redact(commandArg, 300),
              cwd: redact(cwd, 300),
              sandbox_backend: event.meta?.backend ?? null,
              sandbox_phase:
                event.meta?.phase ??
                (event.error_code === 'E_SANDBOX_SETUP'
                  ? 'spawn_failed'
                  : event.error_code === 'E_TOOL_TIMEOUT'
                    ? 'timeout'
                    : 'exited'),
            },
            message: event.is_error ? redact(event.output, 400) : `${event.name} completed`,
          },
        ];
      }

      if (WRITE_TOOLS.has(event.name) && pathArg !== null) {
        return [
          {
            category: 'file',
            action: event.name,
            outcome: event.is_error ? 'failure' : 'success',
            subject: {
              ...subject,
              path: redact(relativeTo(cwd, pathArg), 300),
            },
          },
        ];
      }
      return [];
    }
    case 'session_end':
      return [
        {
          category: 'session',
          action: event.reason,
          outcome:
            event.reason === 'completed' || event.reason === 'plan'
              ? 'success'
              : event.reason === 'aborted'
                ? 'observed'
                : 'failure',
          subject: {
            reason: event.reason,
            code: event.error?.code ?? null,
            duration_ms: event.duration_ms ?? null,
            verification: event.verification ?? null,
            input_tokens: event.usage?.input_tokens ?? null,
            output_tokens: event.usage?.output_tokens ?? null,
          },
          ...(event.message !== undefined
            ? { message: redact(event.message, 400) }
            : event.error !== undefined
              ? { message: redact(event.error.message, 400) }
              : {}),
        },
      ];
    default:
      return [];
  }
}

function auditSubject(action: PermissionAction): Record<string, string | number | boolean | null> {
  switch (action.kind) {
    case 'file_read':
    case 'file_write':
      return {
        path: redact(action.path, 300),
        tool: action.tool ?? null,
        sensitive: action.sensitive ?? false,
        origin: action.origin ?? null,
      };
    case 'shell':
      return {
        command: redact(action.command, 300),
        cwd: redact(action.cwd, 300),
        tool: action.tool ?? null,
        origin: action.origin ?? null,
      };
    case 'network':
      return {
        url: redact(action.url, 300),
        tool: action.tool ?? null,
        origin: action.origin ?? null,
      };
    case 'subagent':
      return {
        tool: action.tool,
        task: redact(action.task, 300),
        origin: action.origin ?? null,
      };
    case 'other':
      return {
        tool: action.tool,
        source: action.source ?? null,
        origin: action.origin ?? null,
      };
  }
}

function relativeTo(cwd: string, target: string): string {
  if (!target.includes('/') && !target.includes('\\')) return target;
  const rel = nodePath.relative(cwd, nodePath.resolve(cwd, target));
  return rel.startsWith('..') ? target : rel;
}

function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const value = (args as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

function redact(value: string, max: number): string {
  return redactSecrets(value).text.slice(0, max);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Nearest-rank percentile; 0 for an empty sample. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

export type { PermissionSource };
