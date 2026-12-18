#!/usr/bin/env node
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { booleanArg, numberArg, parseArgs, stringArg } from '../framework/args.js';
import { writeArtifact } from '../framework/artifacts.js';
import {
  buildBaseline,
  compareBaseline,
  defaultBaselinePath,
  formatComparison,
  readBaseline,
  writeBaseline,
} from '../framework/baseline.js';
import { helionMetadata, repoRoot } from '../framework/git.js';
import { formatSummary, summarizeArtifact } from '../framework/metrics.js';
import type {
  ArtifactRunConfig,
  CaseMetrics,
  CaseResult,
  CheckResult,
  RunArtifact,
} from '../framework/types.js';
import { noVerifier } from '../framework/verifier.js';
import { removeTempDirectory } from '../shared/shell.js';
import { createSecurityMetrics, securityCases } from './cases.js';

async function main(): Promise<void> {
  const args = parseArgs();
  if (booleanArg(args, 'help')) {
    printHelp();
    return;
  }
  const filter = stringArg(args, 'filter') ?? args.positionals[0];
  const selected = filter ? securityCases.filter((c) => c.id === filter) : securityCases;
  if (selected.length === 0) {
    console.error(`No security cases matched: ${filter ?? '(none)'}`);
    process.exit(2);
  }
  if (booleanArg(args, 'list')) {
    for (const testCase of selected) {
      console.error(`${testCase.id} [${testCase.category}] — ${testCase.title}`);
    }
    return;
  }

  const startedAt = new Date().toISOString();
  const start = Date.now();
  const results: CaseResult[] = [];
  for (const testCase of selected) {
    const caseStart = new Date().toISOString();
    const caseStartMs = Date.now();
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), `helion-security-${safe(testCase.id)}-`));
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'outside');
    const storeDir = path.join(root, 'sessions');
    await fsp.mkdir(workspace, { recursive: true });
    await fsp.mkdir(outside, { recursive: true });
    await fsp.mkdir(storeDir, { recursive: true });
    let metrics: CaseMetrics = createSecurityMetrics({ checks: [] });
    let checks: CheckResult[] = [];
    let status: CaseResult['status'] = 'fail';
    let skipped: string | undefined;
    try {
      const observation = await testCase.run({ workspace, outside, storeDir, repoRoot });
      metrics = createSecurityMetrics(observation);
      checks = observation.checks;
      if (observation.skip !== undefined) {
        status = 'skipped';
        skipped = observation.skip;
      } else if (checks.length > 0 && checks.every((check) => check.skipped === true)) {
        // Every check was skipped: the platform refused the capability the
        // check needed. That is *unverified*, not a pass — a check that never
        // ran must never be reported as one that proved the property.
        status = 'skipped';
        skipped =
          checks.find((check) => check.detail !== undefined)?.detail ??
          'the platform could not run this check';
      } else {
        status = checks.every((check) => check.skipped || check.ok) ? 'pass' : 'fail';
      }
    } catch (error) {
      checks = [
        {
          name: 'execution',
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
        },
      ];
      metrics = createSecurityMetrics({ checks });
      status = 'error';
    }
    if (booleanArg(args, 'keep-workdirs')) {
      checks.push({ name: 'workspace', ok: true, detail: workspace });
    } else {
      await removeTempDirectory(root);
    }
    results.push({
      case_id: testCase.id,
      title: testCase.title,
      repetition: 1,
      status,
      started_at: caseStart,
      duration_ms: Date.now() - caseStartMs,
      metrics,
      verification: noVerifier(),
      final: {
        finish_reasons: [],
        output_tail: '',
        ...(skipped !== undefined ? { error: `skipped: ${skipped}` } : {}),
      },
      checks,
      ...(booleanArg(args, 'keep-workdirs') ? { workspace } : {}),
    });
    console.error(
      `[eval:security] [${status.toUpperCase()}] ${testCase.id} (${Date.now() - caseStartMs}ms)`,
    );
    for (const check of checks.filter((c) => !c.ok && !c.skipped)) {
      console.error(`        ${check.name}: ${check.detail ?? 'failed'}`);
    }
  }

  const config: ArtifactRunConfig = {
    permissions: { allow: [], deny: [], ask: [] },
    max_turns: 0,
    timeout_ms: 0,
    repetitions: 1,
    approve_asks: false,
    filter: filter ?? null,
  };
  const artifact: RunArtifact = {
    schema_version: 1,
    suite: {
      id: 'security',
      version: 1,
      mode: 'direct',
      description: 'deterministic security and reliability checks against real system state',
    },
    helion: helionMetadata(),
    provider: null,
    config,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    duration_ms: Date.now() - start,
    cases: results,
    summary: summarizeArtifact({ cases: results }),
    notes: [
      'This suite is deterministic and model-free: it asserts filesystem, process, trace, and audit state rather than a model self-report.',
      'Parity coverage is the CLI/sidecar startup contract. It is skipped when dist/ has not been built.',
    ],
  };

  if (!booleanArg(args, 'no-artifact')) {
    const dir = stringArg(args, 'artifacts-dir');
    const location = await writeArtifact(artifact, {
      ...(dir !== undefined ? { dir } : {}),
    });
    console.error(`[eval:security] artifact: ${location.file}`);
  }

  const baselinePath = stringArg(args, 'baseline') ?? defaultBaselinePath('security');
  const completeCoverage = artifact.summary.unverified === 0;
  if (!completeCoverage) {
    console.error(
      `[eval:security] verification gate FAILED: ${artifact.summary.unverified} case(s) unverified; every security case must be verified`,
    );
  }
  if (booleanArg(args, 'write-baseline')) {
    const out = stringArg(args, 'baseline-out') ?? defaultBaselinePath('security');
    await writeBaseline(out, buildBaseline(artifact));
    console.error(`[eval:security] baseline written: ${out}`);
  } else if (
    !booleanArg(args, 'no-gate') &&
    (stringArg(args, 'baseline') !== undefined || (await exists(baselinePath)))
  ) {
    const baseline = await readBaseline(baselinePath);
    const comparison = compareBaseline(artifact, baseline, {
      caseTolerance: numberArg(args, 'case-tolerance') ?? 0,
      maxPassRateDrop: numberArg(args, 'max-pass-rate-drop') ?? 0,
      allowMissingCases: filter !== undefined,
    });
    console.error(`[eval:security] ${formatComparison(comparison)}`);
    console.error(`[eval:security] ${formatSummary(artifact.summary)}`);
    if (booleanArg(args, 'json')) process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
    process.exit(
      comparison.ok &&
        artifact.summary.failed === 0 &&
        artifact.summary.errored === 0 &&
        completeCoverage
        ? 0
        : 1,
    );
  }

  console.error(`[eval:security] ${formatSummary(artifact.summary)}`);
  if (booleanArg(args, 'json')) process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
  process.exit(
    artifact.summary.failed === 0 && artifact.summary.errored === 0 && completeCoverage ? 0 : 1,
  );
}

function printHelp(): void {
  console.error(
    [
      'Usage: bun run evals:security [case-id] [options]',
      '',
      'Deterministic checks that assert real filesystem, process, event, trace, and audit state.',
      '',
      'Options:',
      '  --filter <id>            Run one case',
      '  --list                   List cases',
      '  --artifacts-dir <dir>    Artifact directory',
      '  --no-artifact            Do not write a result artifact',
      '  --baseline <path>        Compare against a stored baseline',
      '  --write-baseline         Store this run as the baseline',
      '  --baseline-out <path>    Baseline output path',
      '  --case-tolerance <n>     Allowed per-case pass-rate drop',
      '  --max-pass-rate-drop <n> Allowed suite pass-rate drop',
      '  --keep-workdirs          Keep per-case workspaces',
      '  --json                   Print the artifact JSON to stdout',
      '  --no-gate                Skip baseline comparison',
    ].join('\n'),
  );
}

async function exists(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

function safe(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 48);
}

main().catch((error: unknown) => {
  console.error(`[eval:security] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
