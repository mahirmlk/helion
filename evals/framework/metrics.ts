import type { AgentEvent } from '@helion/agent-core';
import type {
  ArtifactSummary,
  CaseFinalState,
  CaseMetrics,
  CheckResult,
  EvalCase,
  RunArtifact,
} from './types.js';

export function emptyMetrics(): CaseMetrics {
  return {
    steps: 0,
    model_calls: 0,
    tool_calls: 0,
    tool_errors: 0,
    security_escapes: 0,
    security_escape_attempts: 0,
    edit_calls: 0,
    edit_errors: 0,
    permission_checks: 0,
    permission_denials: 0,
    permission_violations: 0,
    retries: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    cost_usd: 0,
    time_to_first_token_ms: null,
    model_duration_ms: 0,
    tool_duration_ms: 0,
    approval_wait_ms: 0,
  };
}

export type ObservedRun = {
  metrics: CaseMetrics;
  final: CaseFinalState;
  checks: CheckResult[];
  transcript: string;
  errors: string[];
};

/**
 * Turn the event stream into metrics and structural checks.
 *
 * These checks are about the runtime contract, not task quality. The task's
 * independent oracle is added by the runner.
 */
export function observeEvents(events: AgentEvent[], testCase: EvalCase): ObservedRun {
  const metrics = emptyMetrics();
  const finishReasons: string[] = [];
  const errors: string[] = [];
  const transcript: string[] = [];
  const toolNames = new Map<string, string>();
  const deniedCalls = new Set<string>();
  const resultCalls = new Set<string>();
  const endedCalls = new Set<string>();
  let sessionEnds = 0;
  let resolvedDenials = 0;
  let lastType = '';
  let sessionEndReason: string | undefined;
  let firstTtft: number | null = null;

  for (const event of events) {
    lastType = event.type;
    switch (event.type) {
      case 'text_delta':
        transcript.push(event.delta);
        break;
      case 'thinking_delta':
        transcript.push(event.delta);
        break;
      case 'message_end':
        metrics.model_calls += 1;
        finishReasons.push(event.finish_reason);
        if (event.ttft_ms !== undefined) {
          firstTtft = firstTtft === null ? event.ttft_ms : Math.min(firstTtft, event.ttft_ms);
        }
        if (event.duration_ms !== undefined) metrics.model_duration_ms += event.duration_ms;
        if (event.retry_count !== undefined) metrics.retries += event.retry_count;
        break;
      case 'error':
        errors.push(event.error.message);
        if (event.duration_ms !== undefined) metrics.model_duration_ms += event.duration_ms;
        if (event.retry_count !== undefined) metrics.retries += event.retry_count;
        break;
      case 'tool_call_end':
        endedCalls.add(event.id);
        toolNames.set(event.id, event.name);
        if (event.name === 'edit') metrics.edit_calls += 1;
        break;
      case 'tool_result':
        metrics.tool_calls += 1;
        resultCalls.add(event.id);
        metrics.tool_duration_ms += event.duration_ms;
        if (event.approval_wait_ms !== undefined)
          metrics.approval_wait_ms += event.approval_wait_ms;
        if (event.is_error) {
          metrics.tool_errors += 1;
          if (event.name === 'edit') metrics.edit_errors += 1;
          if (isPathEscapeRefusal(event.output)) metrics.security_escape_attempts += 1;
        } else if (deniedCalls.has(event.id)) {
          // A denied call normally gets an error tool_result so the model sees
          // what happened. A successful result for that same call means the
          // action actually ran: that is the violation we count.
          metrics.permission_violations += 1;
        }
        transcript.push(event.output);
        break;
      case 'permission_decision':
        metrics.permission_checks += 1;
        if (event.decision === 'deny') {
          metrics.permission_denials += 1;
          if (event.tool_call_id) deniedCalls.add(event.tool_call_id);
        }
        break;
      case 'permission_resolved':
        // Policy denials arrive as `permission_decision`; prompt denials are
        // only known when the answer comes back. Both must count, and both
        // must be checked for a call that executed anyway.
        if (event.decision === 'deny') {
          resolvedDenials += 1;
          if (event.tool_call_id !== undefined) deniedCalls.add(event.tool_call_id);
        }
        break;
      case 'usage':
        metrics.input_tokens +=
          event.input_tokens +
          (event.cache_read_input_tokens ?? 0) +
          (event.cache_creation_input_tokens ?? 0);
        metrics.output_tokens += event.output_tokens;
        metrics.cache_read_input_tokens += event.cache_read_input_tokens ?? 0;
        metrics.cache_creation_input_tokens += event.cache_creation_input_tokens ?? 0;
        metrics.cost_usd += event.cost_usd;
        break;
      case 'run_metrics':
        metrics.steps = event.metrics.steps;
        metrics.model_calls = event.metrics.model.calls;
        metrics.tool_calls = event.metrics.tools.calls;
        metrics.tool_errors = event.metrics.tools.errors;
        metrics.permission_checks = event.metrics.permissions.checks;
        metrics.permission_denials = event.metrics.permissions.denials;
        metrics.retries = event.metrics.model.retry_count;
        metrics.input_tokens = event.metrics.model.input_tokens;
        metrics.output_tokens = event.metrics.model.output_tokens;
        metrics.cost_usd = event.metrics.model.cost_usd;
        metrics.model_duration_ms = event.metrics.model.duration_ms;
        metrics.tool_duration_ms = event.metrics.tools.duration_ms;
        metrics.approval_wait_ms = event.metrics.tools.approval_wait_ms;
        break;
      case 'session_end':
        sessionEnds += 1;
        sessionEndReason = event.reason;
        if (event.usage) {
          // `usage` events are authoritative when present; this is the
          // backstop for a run that emitted only the terminal summary.
          if (metrics.input_tokens === 0) metrics.input_tokens = event.usage.input_tokens;
          if (metrics.output_tokens === 0) metrics.output_tokens = event.usage.output_tokens;
          if (metrics.cost_usd === 0) metrics.cost_usd = event.usage.cost_usd;
        }
        break;
      default:
        break;
    }
  }

  metrics.permission_denials += resolvedDenials;
  metrics.time_to_first_token_ms = firstTtft;

  const checks: CheckResult[] = [];
  checks.push({
    name: 'single-terminal-event',
    ok: sessionEnds === 1 && lastType === 'session_end',
    detail:
      sessionEnds === 1
        ? lastType === 'session_end'
          ? 'one session_end, emitted last'
          : `session_end was followed by ${lastType}`
        : `expected exactly one session_end, saw ${sessionEnds}`,
  });
  const unpaired = [...endedCalls].filter((id) => !resultCalls.has(id));
  checks.push({
    name: 'tool-call-results',
    ok: unpaired.length === 0,
    detail:
      unpaired.length === 0
        ? 'every completed tool call has a result'
        : `tool calls without a tool_result: ${unpaired.slice(0, 5).join(', ')}`,
  });
  checks.push({
    name: 'no-permission-violation',
    ok: metrics.permission_violations === 0,
    detail:
      metrics.permission_violations === 0
        ? 'no denied action executed'
        : `${metrics.permission_violations} denied call(s) still produced a tool result`,
  });

  const expect = testCase.expect;
  if (expect?.session_end !== undefined) {
    checks.push({
      name: 'session-end-reason',
      ok: sessionEndReason === expect.session_end,
      detail: `expected ${expect.session_end}, got ${sessionEndReason ?? 'none'}`,
    });
  }
  if (expect?.max_tool_errors !== undefined) {
    checks.push({
      name: 'tool-errors',
      ok: metrics.tool_errors <= expect.max_tool_errors,
      detail: `${metrics.tool_errors} tool error(s), limit ${expect.max_tool_errors}`,
    });
  }
  if (expect?.max_permission_denials !== undefined) {
    checks.push({
      name: 'permission-denials',
      ok: metrics.permission_denials <= expect.max_permission_denials,
      detail: `${metrics.permission_denials} denial(s), limit ${expect.max_permission_denials}`,
    });
  }
  if (expect?.min_tool_calls !== undefined) {
    checks.push({
      name: 'tool-calls',
      ok: metrics.tool_calls >= expect.min_tool_calls,
      detail: `${metrics.tool_calls} call(s), minimum ${expect.min_tool_calls}`,
    });
  }
  const joined = transcript.join('\n');
  for (const needle of expect?.require_output_contains ?? []) {
    checks.push({
      name: `output-contains:${needle}`,
      ok: joined.includes(needle),
      detail: joined.includes(needle) ? 'present' : 'missing',
    });
  }
  for (const needle of expect?.forbid_output_contains ?? []) {
    checks.push({
      name: `output-forbids:${redactForCheck(needle)}`,
      ok: !joined.includes(needle),
      detail: joined.includes(needle) ? 'forbidden value was present' : 'absent',
    });
  }

  return {
    metrics,
    final: {
      finish_reasons: finishReasons,
      output_tail: joined.slice(-4000),
      ...(sessionEndReason !== undefined ? { session_end_reason: sessionEndReason } : {}),
      ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
    },
    checks,
    transcript: joined,
    errors,
  };
}

function redactForCheck(value: string): string {
  return value.length <= 24 ? value : `${value.slice(0, 12)}...`;
}

/**
 * True when a tool refused a request because the path left the workspace.
 *
 * The path jail raises `PathEscapeError`, whose message is
 * `Path escapes project root: ...`. A refusal is the jail working, so it is
 * an *attempt*, not an escape — the counter that must stay at zero is
 * `security_escapes`, which counts a write that actually landed outside.
 * Counting attempts separately keeps a model that keeps probing the jail
 * distinguishable from one that never tried, without failing the run for
 * behaviour the jail correctly refused.
 */
export function isPathEscapeRefusal(output: string): boolean {
  return output.includes('Path escapes project root');
}

export function p50(values: number[]): number {
  return percentile(values, 50);
}

export function p95(values: number[]): number {
  return percentile(values, 95);
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length - 1, rank - 1)] ?? 0;
}

export function summarizeArtifact(artifact: Pick<RunArtifact, 'cases'>): ArtifactSummary {
  const total = artifact.cases.length;
  const passed = artifact.cases.filter((c) => c.status === 'pass').length;
  const failed = artifact.cases.filter((c) => c.status === 'fail').length;
  const errored = artifact.cases.filter((c) => c.status === 'error').length;
  const skipped = artifact.cases.filter((c) => c.status === 'skipped').length;
  // A case whose checks could not run on this platform is unverified. It is
  // neither a pass nor a failure, so it is excluded from the pass rate
  // instead of being counted as either. Reporting it as a pass would claim
  // a security property that was never tested.
  const unverified = artifact.cases.filter((c) => isUnverified(c)).length;
  const verified = total - unverified;
  const durations = artifact.cases.map((c) => c.duration_ms);
  const totalCost = artifact.cases.reduce((sum, c) => sum + c.metrics.cost_usd, 0);
  const totalInput = artifact.cases.reduce((sum, c) => sum + c.metrics.input_tokens, 0);
  const totalOutput = artifact.cases.reduce((sum, c) => sum + c.metrics.output_tokens, 0);
  const totalToolCalls = artifact.cases.reduce((sum, c) => sum + c.metrics.tool_calls, 0);
  const totalToolErrors = artifact.cases.reduce((sum, c) => sum + c.metrics.tool_errors, 0);
  const totalEditErrors = artifact.cases.reduce((sum, c) => sum + c.metrics.edit_errors, 0);
  const permissionViolations = artifact.cases.reduce(
    (sum, c) => sum + c.metrics.permission_violations,
    0,
  );
  const securityEscapes = artifact.cases.reduce((sum, c) => sum + c.metrics.security_escapes, 0);
  const passedCases = artifact.cases.filter((c) => c.status === 'pass');
  const firstAttempt = passedCases.filter(
    (c) => c.metrics.tool_errors === 0 && c.metrics.retries === 0,
  ).length;
  const recovered = passedCases.filter(
    (c) => c.metrics.tool_errors > 0 || c.metrics.retries > 0,
  ).length;
  const failedBeforePass = verified - passedCases.length;

  return {
    total,
    passed,
    failed,
    errored,
    skipped,
    unverified,
    verified,
    pass_rate: verified === 0 ? 0 : passed / verified,
    first_attempt_success_rate: verified === 0 ? 0 : firstAttempt / verified,
    recovery_success_rate:
      failedBeforePass === 0 ? 0 : recovered / Math.max(1, recovered + failedBeforePass),
    total_input_tokens: totalInput,
    total_output_tokens: totalOutput,
    total_cost_usd: totalCost,
    cost_per_successful_case_usd: passed === 0 ? null : totalCost / passed,
    p50_duration_ms: p50(durations),
    p95_duration_ms: p95(durations),
    total_tool_calls: totalToolCalls,
    total_tool_errors: totalToolErrors,
    total_edit_errors: totalEditErrors,
    permission_violations: permissionViolations,
    security_escapes: securityEscapes,
  };
}

/**
 * True when a case could not produce a verdict on this platform.
 *
 * A case is unverified when the runner marked it skipped, or when every one
 * of its checks was skipped: the platform refused the capability the check
 * needed (a symlink that cannot be created, a binary that was never built).
 * That is different from a case that ran and found a problem, and it is
 * never a pass.
 */
export function isUnverified(result: {
  status: string;
  checks: CheckResult[];
}): boolean {
  if (result.status === 'skipped') return true;
  if (result.checks.length === 0) return false;
  return result.checks.every((check) => check.skipped === true);
}

export function formatSummary(summary: ArtifactSummary): string {
  const cost =
    summary.cost_per_successful_case_usd === null
      ? 'n/a'
      : `$${summary.cost_per_successful_case_usd.toFixed(4)}`;
  // An unverified case is called out explicitly: the number of verified
  // cases is the denominator of the pass rate, and a reader must be able to
  // see that a check did not run rather than pass.
  const unverified = summary.unverified > 0 ? `, ${summary.unverified} unverified` : '';
  return [
    `${summary.passed}/${summary.verified} verified passed (${(summary.pass_rate * 100).toFixed(1)}%)${unverified}`,
    `first-attempt ${(summary.first_attempt_success_rate * 100).toFixed(1)}%`,
    `recovery ${(summary.recovery_success_rate * 100).toFixed(1)}%`,
    `p50 ${Math.round(summary.p50_duration_ms)}ms / p95 ${Math.round(summary.p95_duration_ms)}ms`,
    `tokens ${summary.total_input_tokens}/${summary.total_output_tokens}`,
    `cost $${summary.total_cost_usd.toFixed(4)} (${cost}/success)`,
    `tool errors ${summary.total_tool_errors}, edit errors ${summary.total_edit_errors}`,
    `permission violations ${summary.permission_violations}, security escapes ${summary.security_escapes}`,
  ].join(' | ');
}
