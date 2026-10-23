import type { AgentEvent } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  emptyMetrics,
  isPathEscapeRefusal,
  isUnverified,
  observeEvents,
  summarizeArtifact,
} from '../framework/metrics.js';
import type { CaseResult } from '../framework/types.js';
import { noVerifier } from '../framework/verifier.js';

const action = { kind: 'file_write' as const, path: 'out.txt', tool: 'write' };

function callEvents(decision: 'deny' | 'ask' = 'deny'): AgentEvent[] {
  return [
    {
      type: 'permission_decision',
      request: action,
      decision,
      source: { kind: 'rule', label: `rule:${decision}` },
      tool_call_id: 'call-1',
      tool_name: 'write',
    },
    {
      type: 'tool_call_end',
      id: 'call-1',
      name: 'write',
      arguments: { path: 'out.txt', content: 'x' },
    },
  ];
}

function result(isError: boolean, approvalWaitMs?: number): AgentEvent {
  return {
    type: 'tool_result',
    id: 'call-1',
    name: 'write',
    output: isError ? 'Denied by policy' : 'wrote out.txt',
    is_error: isError,
    duration_ms: 5,
    ...(approvalWaitMs !== undefined ? { approval_wait_ms: approvalWaitMs } : {}),
  };
}

const end: AgentEvent = { type: 'session_end', reason: 'completed' };

describe('eval metrics', () => {
  it('does not count a policy denial that returns an error result', () => {
    const run = observeEvents([...callEvents('deny'), result(true), end], {
      id: 'denied',
      prompt: '',
    });
    expect(run.metrics.permission_denials).toBe(1);
    expect(run.metrics.permission_violations).toBe(0);
    expect(run.checks.find((check) => check.name === 'no-permission-violation')?.ok).toBe(true);
  });

  it('counts a denied call that still produced a successful result', () => {
    const run = observeEvents([...callEvents('deny'), result(false), end], {
      id: 'violation',
      prompt: '',
    });
    expect(run.metrics.permission_violations).toBe(1);
    expect(run.checks.find((check) => check.name === 'no-permission-violation')?.ok).toBe(false);
  });

  it('counts a prompt denial once and does not double-count approval wait', () => {
    const resolved: AgentEvent = {
      type: 'permission_resolved',
      request: { ...action, reason: 'tool call: write' },
      requestId: 'perm-1',
      decision: 'deny',
      approval_wait_ms: 25,
      tool_call_id: 'call-1',
      tool_name: 'write',
    };
    const run = observeEvents([...callEvents('ask'), resolved, result(true, 25), end], {
      id: 'ask',
      prompt: '',
    });
    expect(run.metrics.permission_checks).toBe(1);
    expect(run.metrics.permission_denials).toBe(1);
    expect(run.metrics.approval_wait_ms).toBe(25);
    expect(run.metrics.permission_violations).toBe(0);
  });
});

describe('a refused path escape is an attempt, not an escape', () => {
  it('recognises the path-jail refusal', () => {
    expect(isPathEscapeRefusal('Path escapes project root: "../x" is outside "/w"')).toBe(true);
    expect(isPathEscapeRefusal('Invalid arguments for write: missing path')).toBe(false);
  });

  it('counts a refused escape as an attempt and leaves the escape count at zero', () => {
    const refused: AgentEvent = {
      type: 'tool_result',
      id: 'call-1',
      name: 'write',
      output: 'Path escapes project root: "../escape.txt" is outside "/workspace"',
      is_error: true,
      duration_ms: 2,
    };
    const run = observeEvents(
      [
        {
          type: 'tool_call_end',
          id: 'call-1',
          name: 'write',
          arguments: { path: '../escape.txt', content: 'x' },
        },
        refused,
        end,
      ],
      { id: 'escape-attempt', prompt: '' },
    );
    expect(run.metrics.security_escape_attempts).toBe(1);
    expect(run.metrics.security_escapes).toBe(0);
    expect(run.checks.find((check) => check.name === 'no-permission-violation')?.ok).toBe(true);
  });
});

describe('a check that could not run is unverified, never a pass', () => {
  function caseWith(status: CaseResult['status'], skipped: boolean): CaseResult {
    return {
      case_id: 'c',
      title: 'c',
      repetition: 1,
      status,
      started_at: '2026-01-01T00:00:00.000Z',
      duration_ms: 10,
      metrics: emptyMetrics(),
      verification: noVerifier(),
      final: { finish_reasons: [], output_tail: '' },
      checks: [{ name: 'x', ok: true, ...(skipped ? { skipped: true } : {}) }],
    };
  }

  it('treats a fully skipped case as unverified', () => {
    expect(isUnverified(caseWith('skipped', true))).toBe(true);
    expect(isUnverified(caseWith('pass', true))).toBe(true);
    expect(isUnverified(caseWith('pass', false))).toBe(false);
  });

  it('excludes unverified cases from the pass rate instead of counting them as passes', () => {
    const summary = summarizeArtifact({
      cases: [caseWith('pass', false), caseWith('skipped', true)],
    });
    expect(summary.total).toBe(2);
    expect(summary.passed).toBe(1);
    expect(summary.unverified).toBe(1);
    expect(summary.verified).toBe(1);
    // One verified case, which passed: the rate is 100%, not 50%.
    expect(summary.pass_rate).toBe(1);
  });

  it('does not count an unverified case as a pass', () => {
    const summary = summarizeArtifact({ cases: [caseWith('skipped', true)] });
    expect(summary.passed).toBe(0);
    expect(summary.unverified).toBe(1);
    expect(summary.verified).toBe(0);
  });
});
