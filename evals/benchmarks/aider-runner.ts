#!/usr/bin/env node
import path from 'node:path';
import process from 'node:process';
import { booleanArg, numberArg, parseArgs, stringArg } from '../framework/args.js';
import { buildEvalProvider } from '../framework/provider.js';
import { runProgrammaticCases } from '../framework/suite.js';
import { aiderExerciseToCase, aiderSystemPrompt, loadAiderExercises } from './aider-polyglot.js';
import { benchmarkHostExecutionError, workspacePermissions } from './common.js';

async function main(): Promise<void> {
  const args = parseArgs();
  if (booleanArg(args, 'help')) {
    printHelp();
    return;
  }
  const dataset = stringArg(args, 'dataset');
  if (dataset === undefined) {
    console.error('[eval:aider] --dataset <polyglot-benchmark checkout> is required');
    console.error(
      '[eval:aider] The dataset is never downloaded automatically. Clone it yourself and pass its path.',
    );
    process.exit(2);
  }
  const datasetDir = path.resolve(dataset);
  const exercises = await loadAiderExercises(datasetDir, {
    ...(stringArg(args, 'language') !== undefined
      ? { language: stringArg(args, 'language') as string }
      : {}),
    ...(stringArg(args, 'exercise') !== undefined
      ? { exercise: stringArg(args, 'exercise') as string }
      : {}),
  });
  if (exercises.length === 0) {
    console.error(`[eval:aider] no exercises found under ${datasetDir}`);
    process.exit(2);
  }
  const limit = booleanArg(args, 'all') ? exercises.length : (numberArg(args, 'max-cases') ?? 1);
  const selected = exercises.slice(0, Math.max(1, limit));
  if (booleanArg(args, 'list')) {
    for (const exercise of selected) console.error(exercise.id);
    return;
  }
  const hostError = benchmarkHostExecutionError(args, 'aider');
  if (hostError !== null) {
    console.error(hostError);
    process.exit(2);
  }
  if (exercises.length > selected.length) {
    console.error(
      `[eval:aider] running ${selected.length}/${exercises.length} exercises; pass --all or --max-cases to widen`,
    );
  }
  const testCommand = stringArg(args, 'test-command');
  const cases = selected.map((exercise) => aiderExerciseToCase(exercise, testCommand));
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
      suiteId: 'aider-polyglot',
      suiteVersion: 1,
      description: 'Aider Polyglot benchmark adapter (local dataset only)',
      mode: 'benchmark',
      defaults: {
        max_turns: 20,
        timeout_ms: 300_000,
        repetitions: numberArg(args, 'repetitions') ?? 1,
        permissions: workspacePermissions(),
        approve_asks: false,
      },
      cases,
      provider,
      defaultSystemPrompt: aiderSystemPrompt,
      notes: [
        `dataset: ${datasetDir}`,
        `dataset git head: ${selected[0]?.datasetHead ?? 'unknown'}`,
        'The adapter does not download datasets or install language dependencies.',
        'Hidden tests are copied only into the verifier copy after the agent finishes.',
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
      'Usage: bun run evals:aider --dataset <path> [options]',
      '',
      'Runs exercises from a local Aider Polyglot checkout. No download is performed.',
      '',
      'Options:',
      '  --dataset <path>         Required. Path to polyglot-benchmark or a language directory',
      '  --language <name>        Filter by language (python, javascript, ...)',
      '  --exercise <slug>        Filter by exercise directory name',
      '  --max-cases <n>          Number of exercises to run (default 1)',
      '  --all                    Run every selected exercise',
      '  --test-command <cmd>     Override the language test command',
      '  --allow-host-execution   Run the verifier on this host (no OS sandbox)',
      '  --model <provider:model> Override the configured model',
      '  --provider <id>          Override the configured provider',
      '  --config <path>          Use an explicit models.yaml',
      '  --repetitions <n>        Repetitions per exercise',
      '  --list                   List selected exercises',
      '  --write-baseline         Store this run as the benchmark baseline',
      '  --baseline <path>        Compare against a stored baseline',
      '  --json                   Print the artifact JSON to stdout',
    ].join('\n'),
  );
}

main().catch((error: unknown) => {
  console.error(`[eval:aider] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
