import type { PermissionAction, ToolResult } from './types.js';
import type { VerificationResult, VerificationStatus } from './verification.js';

export type AgentEvent =
  | { type: 'session_start'; session_id: string; model: string }
  | { type: 'status'; status: 'thinking' }
  | { type: 'status'; status: 'tool_executing'; tool: string }
  | { type: 'message_start'; role: 'assistant' | 'user' }
  | { type: 'text_delta'; delta: string }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'thinking_end' }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; name: string; arguments: unknown }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      output: string;
      is_error: boolean;
      duration_ms: number;
      /** Structured form of the result when the tool returned one; lets a UI
       *  render a JSON tree or an image preview instead of the flattened text. */
      structured?: ToolResult;
    }
  | { type: 'permission_required'; request: PermissionRequest; requestId: string }
  | {
      type: 'permission_resolved';
      request: PermissionRequest;
      requestId: string;
      decision: 'allow' | 'deny';
    }
  | {
      type: 'usage';
      input_tokens: number;
      output_tokens: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
      cost_usd: number;
    }
  | {
      type: 'compaction';
      before_tokens: number;
      after_tokens: number;
      summary: string;
    }
  /**
   * A preview of an edit the model is still streaming.
   *
   * The event is part of the contract and both surfaces render it, but
   * nothing produces it yet: the streaming edit parser and its coordinator
   * exist as a library capability (`@helion/tools`), and no surface feeds
   * them the stream. Until one does, this event never occurs.
   */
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
  | {
      type: 'message_end';
      finish_reason: 'stop' | 'tool_use' | 'max_tokens' | 'error' | 'plan';
    }
  | { type: 'error'; error: { message: string; code?: string } }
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
      type: 'session_end';
      reason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan';
      /** Optional human-readable context for the termination (e.g. a loop stop). */
      message?: string;
      /**
       * What the verification showed, when the run verified anything.
       *
       * Absent means the run verified nothing. It is never
       * `verified_success` merely because the loop ended: reaching the
       * end of the agent's turn is not evidence that a change works.
       */
      verification?: VerificationStatus;
    };

export type PermissionRequest = PermissionAction & {
  reason: string;
};
