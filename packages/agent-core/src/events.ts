import type {
  PermissionAction,
  PermissionAnswer,
  PermissionDecision,
  PermissionScope,
  PermissionSource,
  ToolOrigin,
  ToolResult,
} from './types.js';
import type { VerificationResult, VerificationStatus } from './verification.js';

/**
 * Correlation metadata attached to every event emitted by a run.
 *
 * `run_id` is the boundary for one `Agent.run()` (one turn); `session_id`
 * remains the broader conversation boundary. `step_id`/`step_index` identify
 * the loop iteration, and `model_call_id` identifies the provider request that
 * produced the surrounding assistant/tool events. `span_id` is the step span,
 * and `event_id` is unique within the run.
 *
 * The fields are optional on the type so hand-built test events and replay
 * files recorded before correlation existed stay valid. Live runs set all of
 * them through `observability.ts`.
 */
export type EventCorrelation = {
  event_id?: string;
  run_id?: string;
  trace_id?: string;
  span_id?: string;
  step_id?: string;
  step_index?: number;
  model_call_id?: string;
};

export type ModelCallTiming = {
  /** Total wall time from the first provider attempt through the last byte. */
  duration_ms?: number;
  /** Time to first non-`message_start` provider chunk. */
  ttft_ms?: number;
  /** Provider request time excluding retry backoff sleeps. */
  request_ms?: number;
  retry_count?: number;
  retry_wait_ms?: number;
};

export type RunMetrics = {
  started_at: number;
  duration_ms: number;
  steps: number;
  model: {
    calls: number;
    duration_ms: number;
    request_ms: number;
    ttft_ms: number;
    retry_count: number;
    retry_wait_ms: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
    p50_ms: number;
    p95_ms: number;
  };
  context: {
    builds: number;
    duration_ms: number;
    retrieval_ms: number;
    compactions: number;
    compaction_ms: number;
  };
  tools: {
    calls: number;
    duration_ms: number;
    approval_wait_ms: number;
    errors: number;
    p50_ms: number;
    p95_ms: number;
  };
  permissions: {
    checks: number;
    prompts: number;
    denials: number;
    wait_ms: number;
    p50_wait_ms: number;
    p95_wait_ms: number;
  };
  verification: {
    runs: number;
    status?: VerificationStatus;
  };
};

type AgentEventPayload =
  | { type: 'session_start'; session_id: string; model: string }
  | { type: 'status'; status: 'thinking' }
  | { type: 'status'; status: 'tool_executing'; tool: string }
  | { type: 'message_start'; role: 'assistant' | 'user' }
  | { type: 'text_delta'; delta: string }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'thinking_end' }
  | { type: 'tool_call_start'; id: string; name: string; origin?: ToolOrigin; source?: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | {
      type: 'tool_call_end';
      id: string;
      name: string;
      arguments: unknown;
      origin?: ToolOrigin;
      source?: string;
    }
  | ({
      type: 'tool_result';
      id: string;
      name: string;
      output: string;
      is_error: boolean;
      /** Actual tool execution time, excluding permission/approval wait. */
      duration_ms: number;
      /** Time spent in policy checks and user approval, when applicable. */
      approval_wait_ms?: number;
      /** End-to-end call time (approval + execution). */
      total_duration_ms?: number;
      /** Machine-readable error category, when the tool returned one. */
      error_code?: string;
      /**
       * Tool-reported execution metadata (e.g. sandbox backend and
       * lifecycle phase for shell tools). Copied from the tool result;
       * consumers that ignore unknown fields are unaffected.
       */
      meta?: Record<string, string>;
      origin?: ToolOrigin;
      source?: string;
      /** Structured form of the result when the tool returned one; lets a UI
       *  render a JSON tree or an image preview instead of the flattened text. */
      structured?: ToolResult;
    } & ModelCallTiming)
  | {
      type: 'permission_required';
      request: PermissionRequest;
      requestId: string;
      tool_call_id?: string;
      tool_name?: string;
      source?: PermissionSource;
    }
  | {
      type: 'permission_resolved';
      request: PermissionRequest;
      requestId: string;
      decision: 'allow' | 'deny';
      /** The raw answer from the user, when the decision came from a prompt. */
      answer?: PermissionAnswer;
      /** How long the user took to answer. */
      approval_wait_ms?: number;
      source?: PermissionSource;
      scope?: PermissionScope;
      tool_call_id?: string;
      tool_name?: string;
    }
  | {
      /**
       * A policy decision, emitted for every permission check — not only the
       * checks that prompt the user. The security audit log is built from
       * these records, so an auto-allowed action is still explained.
       */
      type: 'permission_decision';
      request: PermissionAction;
      decision: PermissionDecision;
      source: PermissionSource;
      requestId?: string;
      answer?: PermissionAnswer;
      scope?: PermissionScope;
      tool_call_id?: string;
      tool_name?: string;
    }
  | {
      type: 'usage';
      /** Provider-reported uncached input tokens; cache buckets are separate. */
      input_tokens: number;
      output_tokens: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
      cost_usd: number;
      /** Provider counts when supplied, otherwise the provider's local estimator. */
      token_source: 'provider' | 'estimated' | 'mixed';
      /** Helion's model catalog estimate; no provider-reported billing is available. */
      cost_source: 'catalog_estimate' | 'unavailable';
    }
  | ({
      type: 'compaction';
      before_tokens: number;
      after_tokens: number;
      summary: string;
      /** Time spent building the context window before compaction. */
      build_ms?: number;
      /** Time spent in the summarizer. */
      summarize_ms?: number;
      /** Total compaction time. */
      duration_ms?: number;
    } & ModelCallTiming)
  /** A preview of the changed content from an edit or write call being streamed. */
  | {
      type: 'edit_ghost';
      id: string;
      name: string;
      /** Path of the file being edited, once known from the stream. */
      path?: string;
      /** True once the full search/replace pair has been detected. */
      ready: boolean;
      /** Ghost diff body (the speculative new content), when available. */
      preview?: string;
    }
  | {
      type: 'plan_proposed';
      steps: Array<{ id: string; tool: string; args: unknown; rationale: string }>;
      text: string;
    }
  | {
      type: 'plan_step_status';
      planId: string;
      stepId: string;
      stepIndex: number;
      status: 'pending' | 'running' | 'done' | 'error';
    }
  | ({
      type: 'message_end';
      finish_reason: 'stop' | 'tool_use' | 'max_tokens' | 'error' | 'plan';
      /** Time spent assembling context for this model call. */
      context_ms?: number;
      /** Part of `context_ms` spent retrieving related files. */
      retrieval_ms?: number;
    } & ModelCallTiming)
  | ({
      type: 'error';
      error: { message: string; code?: string };
      /** Provider timing, when this error came from a model call. */
    } & ModelCallTiming)
  | {
      /**
       * The result of a verification run.
       *
       * The commands that were executed and what each of them showed. A
       * reader — the model, the UI, a transcript — can tell a verified
       * change from an unverified one.
       */
      type: 'verification';
      result: VerificationResult;
    }
  | {
      type: 'run_metrics';
      metrics: RunMetrics;
    }
  | {
      type: 'session_end';
      reason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan';
      /** Optional human-readable context for the termination (e.g. a loop stop). */
      message?: string;
      /** Structured termination error, including a machine-readable code. */
      error?: { message: string; code?: string };
      /** Total run time from `session_start` to this terminal event. */
      duration_ms?: number;
      /** Usage accumulated by the run, when a tracker is configured. */
      usage?: {
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
      };
      /**
       * What the verification showed, when the run verified anything.
       *
       * Absent means the run verified nothing. It is never
       * `verified_success` merely because the loop ended: reaching the
       * end of the agent's turn is not evidence that a change works.
       */
      verification?: VerificationStatus;
    };

/**
 * Every event emitted by a run. Correlation fields are intersected into the
 * discriminated union so narrowing on `type` keeps working.
 */
export type AgentEvent = AgentEventPayload & EventCorrelation;

export type PermissionRequest = PermissionAction & {
  reason: string;
};
