import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { repoRoot } from './git.js';
import { isUnverified, p50 } from './metrics.js';
import type {
  Baseline,
  BaselineCase,
  BaselineComparison,
  BaselineRegression,
  CaseResult,
  RunArtifact,
} from './types.js';

export type BaselineGateOptions = {
  /** Allowed drop in a case's pass rate before it is a regression. */
  caseTolerance?: number;
  /** Allowed drop in the suite's overall pass rate. */
  maxPassRateDrop?: number;
  /** A filtered run cannot prove that absent baseline cases still exist. */
  allowMissingCases?: boolean;
  requireSameProvider?: boolean;
};

export function defaultBaselinePath(suite: string): string {
  return path.join(repoRoot, 'evals', 'baselines', `${suite}.json`);
}

export function buildBaseline(artifact: RunArtifact): Baseline {
  if (artifact.summary.unverified > 0) {
    throw new Error(
      `cannot write an evaluation baseline with ${artifact.summary.unverified} unverified case(s)`,
    );
  }
  const groups = new Map<string, CaseResult[]>();
  for (const result of artifact.cases) {
    const group = groups.get(result.case_id) ?? [];
    group.push(result);
    groups.set(result.case_id, group);
  }
  const cases: BaselineCase[] = [...groups.entries()]
    .map(([caseId, results]) => {
      const passes = results.filter((r) => r.status === 'pass').length;
      const totalCost = results.reduce((sum, r) => sum + r.metrics.cost_usd, 0);
      return {
        case_id: caseId,
        repetitions: results.length,
        pass_rate: results.length === 0 ? 0 : passes / results.length,
        p50_duration_ms: p50(results.map((r) => r.duration_ms)),
        mean_cost_usd: results.length === 0 ? 0 : totalCost / results.length,
      };
    })
    .sort((a, b) => a.case_id.localeCompare(b.case_id));

  return {
    schema_version: 1,
    suite: artifact.suite.id,
    mode: artifact.suite.mode,
    created_at: new Date().toISOString(),
    git_sha: artifact.helion.git_sha,
    provider: artifact.provider
      ? { id: artifact.provider.id, model: artifact.provider.model }
      : null,
    cases,
    summary: {
      pass_rate: artifact.summary.pass_rate,
      first_attempt_success_rate: artifact.summary.first_attempt_success_rate,
      recovery_success_rate: artifact.summary.recovery_success_rate,
      cost_per_successful_case_usd: artifact.summary.cost_per_successful_case_usd,
      permission_violations: artifact.summary.permission_violations,
      security_escapes: artifact.summary.security_escapes,
    },
  };
}

export async function writeBaseline(file: string, baseline: Baseline): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
}

export async function readBaseline(file: string): Promise<Baseline> {
  const raw = await fsp.readFile(file, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!isBaseline(parsed)) throw new Error(`not a Helion evaluation baseline: ${file}`);
  return parsed;
}

export function compareBaseline(
  artifact: RunArtifact,
  baseline: Baseline,
  options: BaselineGateOptions = {},
): BaselineComparison {
  const regressions: BaselineRegression[] = [];
  const warnings: string[] = [];
  const caseTolerance = options.caseTolerance ?? 0;
  const maxDrop = options.maxPassRateDrop ?? 0;

  if (baseline.suite !== artifact.suite.id) {
    regressions.push({
      case_id: '*',
      baseline_pass_rate: 0,
      current_pass_rate: 0,
      reason: `baseline is for suite "${baseline.suite}", current run is "${artifact.suite.id}"`,
    });
  }
  if (baseline.mode !== artifact.suite.mode) {
    regressions.push({
      case_id: '*',
      baseline_pass_rate: 0,
      current_pass_rate: 0,
      reason: `baseline mode is "${baseline.mode}", current mode is "${artifact.suite.mode}"`,
    });
  }

  if (options.requireSameProvider && baseline.provider !== null && artifact.provider !== null) {
    if (
      baseline.provider.id !== artifact.provider.id ||
      baseline.provider.model !== artifact.provider.model
    ) {
      regressions.push({
        case_id: '*',
        baseline_pass_rate: 0,
        current_pass_rate: 0,
        reason: `provider changed: baseline ${baseline.provider.id}/${baseline.provider.model}, current ${artifact.provider.id}/${artifact.provider.model}`,
      });
    }
  } else if (baseline.provider !== null && artifact.provider !== null) {
    if (
      baseline.provider.id !== artifact.provider.id ||
      baseline.provider.model !== artifact.provider.model
    ) {
      warnings.push(
        `provider differs from baseline: ${baseline.provider.id}/${baseline.provider.model} -> ${artifact.provider.id}/${artifact.provider.model}`,
      );
    }
  }

  if (artifact.summary.permission_violations > 0) {
    regressions.push({
      case_id: '*',
      baseline_pass_rate: 0,
      current_pass_rate: 0,
      reason: `${artifact.summary.permission_violations} permission violation(s); the target is zero`,
    });
  }
  if (artifact.summary.security_escapes > 0) {
    regressions.push({
      case_id: '*',
      baseline_pass_rate: 0,
      current_pass_rate: 0,
      reason: `${artifact.summary.security_escapes} security escape(s); the target is zero`,
    });
  }

  const currentGroups = new Map<string, CaseResult[]>();
  for (const result of artifact.cases) {
    const group = currentGroups.get(result.case_id) ?? [];
    group.push(result);
    currentGroups.set(result.case_id, group);
  }

  for (const baselineCase of baseline.cases) {
    const current = currentGroups.get(baselineCase.case_id);
    if (!current || current.length === 0) {
      if (!options.allowMissingCases) {
        regressions.push({
          case_id: baselineCase.case_id,
          baseline_pass_rate: baselineCase.pass_rate,
          current_pass_rate: 0,
          reason: 'case was in the baseline but did not run',
        });
      } else {
        warnings.push(`baseline case "${baselineCase.case_id}" did not run (filtered run)`);
      }
      continue;
    }
    const verified = current.filter((result) => !isUnverified(result));
    if (verified.length === 0) {
      warnings.push(`baseline case "${baselineCase.case_id}" is unverified in the current run`);
      continue;
    }
    if (verified.length < current.length) {
      warnings.push(
        `baseline case "${baselineCase.case_id}" has ${current.length - verified.length} unverified run(s); comparing verified runs only`,
      );
    }
    const passes = verified.filter((r) => r.status === 'pass').length;
    const currentRate = passes / verified.length;
    if (currentRate + caseTolerance < baselineCase.pass_rate) {
      regressions.push({
        case_id: baselineCase.case_id,
        baseline_pass_rate: baselineCase.pass_rate,
        current_pass_rate: currentRate,
        reason: `pass rate dropped by ${((baselineCase.pass_rate - currentRate) * 100).toFixed(1)} points`,
      });
    }
  }

  if (artifact.summary.verified === 0) {
    warnings.push('suite has no verified cases; suite pass rate not compared');
  } else if (artifact.summary.pass_rate + maxDrop < baseline.summary.pass_rate) {
    // The per-case checks already identify which case moved. This adds the
    // suite-level budget so a broad, small regression is still visible.
    if (regressions.length === 0) {
      regressions.push({
        case_id: '*',
        baseline_pass_rate: baseline.summary.pass_rate,
        current_pass_rate: artifact.summary.pass_rate,
        reason: `suite pass rate dropped by ${((baseline.summary.pass_rate - artifact.summary.pass_rate) * 100).toFixed(1)} points`,
      });
    }
  }

  return { ok: regressions.length === 0, regressions, warnings };
}

export function formatComparison(comparison: BaselineComparison): string {
  if (comparison.ok && comparison.warnings.length === 0) return 'baseline gate passed';
  const lines: string[] = [];
  if (comparison.regressions.length > 0) {
    lines.push('baseline gate FAILED:');
    for (const regression of comparison.regressions) {
      lines.push(
        `  - ${regression.case_id}: ${regression.reason} (${(regression.baseline_pass_rate * 100).toFixed(1)}% -> ${(regression.current_pass_rate * 100).toFixed(1)}%)`,
      );
    }
  } else {
    lines.push('baseline gate passed');
  }
  for (const warning of comparison.warnings) lines.push(`  warning: ${warning}`);
  return lines.join('\n');
}

function isBaseline(value: unknown): value is Baseline {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.schema_version === 1 &&
    typeof record.suite === 'string' &&
    typeof record.mode === 'string' &&
    Array.isArray(record.cases) &&
    typeof record.summary === 'object'
  );
}
