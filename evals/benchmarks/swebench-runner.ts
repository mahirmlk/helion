#!/usr/bin/env node
import path from 'node:path';
import process from 'node:process';
import { booleanArg, numberArg, parseArgs, stringArg } from '../framework/args.js';
import { buildEvalProvider } from '../framework/provider.js';
import { runProgrammaticCases } from '../framework/suite.js';
import type { EvalCase } from '../framework/types.js';
import { benchmarkHostExecutionError, workspacePermissions } from './common.js';
import { loadSweBenchInstances, sweBenchInstanceToCase, sweBenchSystemPrompt } from './swebench.js';

async function main(): Promise<void> {
  const args = parseArgs();
  if (booleanArg(args, 'help')) {
    printHelp();
    return;
  }
  const dataset = stringArg(args, 'dataset');
  const reposDir = stringArg(args, 'repos-dir');
  const testCommand = stringArg(args, 'test-command');
  if (dataset === undefined || reposDir === undefined || testCommand === undefined) {
    console.error(
      '[eval:swebench] --dataset <verified.jsonl> --repos-dir <checkouts> --test-command <cmd> are required',
    );
    console.error(
      '[eval:swebench] The dataset and repositories are never downloaded automatically. Check out each base_commit yourself.',
    );
    process.exit(2);
  }
  const instances = await loadSweBenchInstances(path.resolve(dataset));
  const filter = stringArg(args, 'instance');
  const selectedInstances = filter
    ? instances.filter((instance) => instance.instance_id === filter)
    : instances;
  if (selectedInstances.length === 0) {
    console.error(`[eval:swebench] no instances matched ${filter ?? '(none)'}`);
    process.exit(2);
  }
  const limit = booleanArg(args, 'all')
    ? selectedInstances.length
    : (numberArg(args, 'max-cases') ?? 1);
  const limited = selectedInstances.slice(0, Math.max(1, limit));
  if (booleanArg(args, 'list')) {
    for (const instance of limited) console.error(instance.instance_id);
    return;
  }
  const hostError = benchmarkHostExecutionError(args, 'swebench');
  if (hostError !== null) {
    console.error(hostError);
    process.exit(2);
  }
  if (selectedInstances.length > limited.length) {
    console.error(
      `[eval:swebench] running ${limited.length}/${selectedInstances.length} instances; pass --all or --max-cases to widen`,
    );
  }
  const cases: EvalCase[] = [];
  for (const instance of limited) {
    cases.push(await sweBenchInstanceToCase(instance, path.resolve(reposDir), testCommand));
  }
  const provider = await buildEvalProvider({
    ...(stringArg(args, 'model') !== undefined
      ? { model: stringArg(args, 'model') as string }
      : {}),
    ...(stringArg(args, 'provider') !== undefined
      ? { provider: stringArg(args, 'provider') as string }
      : {}),
    ...(stringArg(args, 'config') !== undefined
      ? { config: stringArg(args, 'config') as string }
      : {}),
  });
  const code = await runProgrammaticCases(
    {
      suiteId: 'swebench-verified',
      suiteVersion: 1,
      description: 'SWE-bench Verified adapter (local JSONL and checkouts only)',
      mode: 'benchmark',
      defaults: {
        max_turns: 30,
        timeout_ms: 600_000,
        repetitions: numberArg(args, 'repetitions') ?? 1,
        permissions: workspacePermissions(),
        approve_asks: false,
      },
      cases,
      provider,
      defaultSystemPrompt: sweBenchSystemPrompt,
      notes: [
        `dataset: ${path.resolve(dataset)}`,
        `repos: ${path.resolve(reposDir)}`,
        `test command: ${testCommand}`,
        'The adapter does not download datasets or repositories and does not install dependencies.',
        'The hidden test patch is applied only in the verifier copy.',
        'Host verifier execution was explicitly authorized; the verifier is not OS-sandboxed.',
      ],
    },
    args,
  );
  process.exit(code);
}

function printHelp(): void {
  console.error(
    [
      'Usage: bun run evals:swebench --dataset <jsonl> --repos-dir <dir> --test-command <cmd> [options]',
      '',
      'Runs SWE-bench Verified instances from local files. No download is performed.',
      '',
      'Required:',
      '  --dataset <path>         verified.jsonl (or a compatible instance JSONL)',
      '  --repos-dir <dir>        Directory containing repo checkouts at each base_commit',
      '  --test-command <cmd>     Test command; use {tests} for FAIL_TO_PASS + PASS_TO_PASS ids',
      '  --allow-host-execution   Run the verifier on this host (no OS sandbox)',
      '',
      'Options:',
      '  --instance <id>          Run one instance',
      '  --max-cases <n>          Number of instances to run (default 1)',
      '  --all                    Run every selected instance',
      '  --model <provider:model> Override the configured model',
      '  --provider <id>          Override the configured provider',
      '  --config <path>          Use an explicit models.yaml',
      '  --repetitions <n>        Repetitions per instance',
      '  --list                   List selected instances',
      '  --write-baseline         Store this run as the benchmark baseline',
      '  --baseline <path>        Compare against a stored baseline',
      '  --json                   Print the artifact JSON to stdout',
    ].join('\n'),
  );
}

main().catch((error: unknown) => {
  console.error(`[eval:swebench] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
