import { describe, expect, it } from 'vitest';
import { buildBaseline, compareBaseline } from '../framework/baseline.js';
import { emptyMetrics, summarizeArtifact } from '../framework/metrics.js';
import type { ArtifactProvider, CaseResult, RunArtifact } from '../framework/types.js';
import { noVerifier } from '../framework/verifier.js';

const provider: ArtifactProvider = {
  id: 'custom',
  model: 'test-model',
  capabilities: {
    toolCalling: 'native',
    streaming: 'sse',
    maxContextTokens: 1000,
    supportsImages: false,
    supportsPromptCache: false,
  },
  source: 'explicit',
  config_path: null,
  options: {},
};

function result(
  id: string,
  status: CaseResult['status'],
  overrides: {
    permissionViolations?: number;
    securityEscapes?: number;
    cost?: number;
  } = {},
): CaseResult {
  return {
    case_id: id,
    title: id,
    repetition: 1,
    status,
    started_at: '2026-01-01T00:00:00.000Z',
    duration_ms: 100,
    metrics: {
      ...emptyMetrics(),
      cost_usd: overrides.cost ?? 0,
      permission_violations: overrides.permissionViolations ?? 0,
      security_escapes: overrides.securityEscapes ?? 0,
    },
    verification: noVerifier(),
    final: { finish_reasons: [], output_tail: '' },
    checks: [],
  };
}

function artifact(cases: CaseResult[], model = 'test-model'): RunArtifact {
  return {
    schema_version: 1,
    suite: { id: 'real', version: 1, mode: 'real' },
    helion: {
      version: '0.1.0',
      git_sha: 'abc123',
      git_dirty: false,
      platform: 'test',
      arch: 'test',
      node: 'test',
    },
    provider: { ...provider, model },
    config: {
      permissions: {},
      max_turns: 10,
      timeout_ms: 1000,
      repetitions: 1,
      approve_asks: false,
      filter: null,
    },
    started_at: '2026-01-01T00:00:00.000Z',
    finished_at: '2026-01-01T00:01:00.000Z',
    duration_ms: 1000,
    cases,
    summary: summarizeArtifact({ cases }),
  };
}

describe('baseline gate', () => {
  it('passes when pass rates are unchanged', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass'), result('b', 'pass')]));
    const comparison = compareBaseline(
      artifact([result('a', 'pass'), result('b', 'pass')]),
      baseline,
    );
    expect(comparison.ok).toBe(true);
    expect(comparison.regressions).toEqual([]);
  });

  it('fails when a previously passing case regresses', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const comparison = compareBaseline(artifact([result('a', 'fail')]), baseline);
    expect(comparison.ok).toBe(false);
    expect(comparison.regressions[0]?.case_id).toBe('a');
  });

  it('does not compare unverified runs as failed baseline results', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const comparison = compareBaseline(artifact([result('a', 'skipped')]), baseline);

    expect(comparison.ok).toBe(true);
    expect(comparison.regressions).toEqual([]);
    expect(comparison.warnings).toEqual([
      'baseline case "a" is unverified in the current run',
      'suite has no verified cases; suite pass rate not compared',
    ]);
  });

  it('compares only verified runs when repetitions include an unverified result', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const comparison = compareBaseline(
      artifact([result('a', 'pass'), result('a', 'skipped')]),
      baseline,
    );

    expect(comparison.ok).toBe(true);
    expect(comparison.warnings).toEqual([
      'baseline case "a" has 1 unverified run(s); comparing verified runs only',
    ]);
  });

  it('refuses to write a baseline that contains unverified cases', () => {
    expect(() => buildBaseline(artifact([result('a', 'skipped')]))).toThrow(
      'cannot write an evaluation baseline with 1 unverified case(s)',
    );
  });

  it('fails hard on permission violations even when pass rate is stable', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const comparison = compareBaseline(
      artifact([result('a', 'pass', { permissionViolations: 1 })]),
      baseline,
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.regressions.some((r) => r.reason.includes('permission violation'))).toBe(
      true,
    );
  });

  it('fails hard on a sandbox escape', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const comparison = compareBaseline(
      artifact([result('a', 'pass', { securityEscapes: 1 })]),
      baseline,
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.regressions.some((r) => r.reason.includes('security escape'))).toBe(true);
  });

  it('treats a missing baseline case as a regression unless the run was filtered', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass'), result('b', 'pass')]));
    const current = artifact([result('a', 'pass')]);
    expect(compareBaseline(current, baseline).ok).toBe(false);
    const filtered = compareBaseline(current, baseline, { allowMissingCases: true });
    expect(filtered.ok).toBe(true);
    expect(filtered.warnings.length).toBe(1);
  });

  it('warns on a provider change and can require the same provider', () => {
    const baseline = buildBaseline(artifact([result('a', 'pass')]));
    const current = artifact([result('a', 'pass')], 'other-model');
    expect(compareBaseline(current, baseline).ok).toBe(true);
    expect(compareBaseline(current, baseline).warnings.length).toBe(1);
    expect(compareBaseline(current, baseline, { requireSameProvider: true }).ok).toBe(false);
  });
});
