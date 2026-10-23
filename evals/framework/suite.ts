import { promises as fsp } from 'node:fs';
import process from 'node:process';
import { load } from 'js-yaml';
import { type CliArgs, booleanArg, hasArg, numberArg, stringArg } from './args.js';
import { writeArtifact } from './artifacts.js';
import {
  buildBaseline,
  compareBaseline,
  defaultBaselinePath,
  formatComparison,
  readBaseline,
  writeBaseline,
} from './baseline.js';
import { helionMetadata } from './git.js';
import { formatSummary, summarizeArtifact } from './metrics.js';
import type { ProviderSelection } from './provider.js';
import { runEvalCase } from './runner.js';
import type {
  ArtifactRunConfig,
  CaseResult,
  EvalCase,
  EvalDefaults,
  EvalSuiteFile,
  RunArtifact,
} from './types.js';

export type ModelSuiteOptions = {
  suiteId: string;
  suiteFile: string;
  description: string;
  defaultSystemPrompt: string;
  buildProvider: (args: CliArgs) => Promise<ProviderSelection>;
};

export async function loadSuiteFile(file: string): Promise<EvalSuiteFile> {
  const raw = load(await fsp.readFile(file, 'utf8'));
  if (!isRecord(raw)) throw new Error(`${file}: suite root must be an object`);
  if (raw.version !== 1)
    throw new Error(`${file}: unsupported suite version ${String(raw.version)}`);
  if (typeof raw.suite !== 'string') throw new Error(`${file}: missing "suite"`);
  const defaults = parseDefaults(raw.defaults, file);
  if (!Array.isArray(raw.cases)) throw new Error(`${file}: missing "cases" array`);
  const cases = raw.cases.map((entry, index) => parseCase(entry, `${file}: cases[${index}]`));
  const seen = new Set<string>();
  for (const testCase of cases) {
    if (seen.has(testCase.id)) throw new Error(`${file}: duplicate case id "${testCase.id}"`);
    seen.add(testCase.id);
  }
  return { version: 1, suite: raw.suite, defaults, cases };
}

export async function runModelSuite(options: ModelSuiteOptions, args: CliArgs): Promise<number> {
  if (booleanArg(args, 'help')) {
    printHelp(options);
    return 0;
  }
  const suite = await loadSuiteFile(options.suiteFile);
  const filter = stringArg(args, 'filter') ?? args.positionals[0];
  const selected = filter ? suite.cases.filter((c) => c.id === filter) : suite.cases;
  if (selected.length === 0) {
    console.error(`No cases matched filter: ${filter ?? '(none)'}`);
    return 2;
  }
  if (booleanArg(args, 'list')) {
    for (const testCase of selected) {
      console.error(`${testCase.id}${testCase.title ? ` — ${testCase.title}` : ''}`);
    }
    return 0;
  }

  const defaults: EvalDefaults = {
    ...suite.defaults,
    ...(numberArg(args, 'max-turns') !== undefined
      ? { max_turns: numberArg(args, 'max-turns') as number }
      : {}),
    ...(numberArg(args, 'timeout-ms') !== undefined
      ? { timeout_ms: numberArg(args, 'timeout-ms') as number }
      : {}),
  };
  const selection = await options.buildProvider(args);
  return runProgrammaticCases(
    {
      suiteId: options.suiteId,
      suiteVersion: suite.version,
      description: options.description,
      mode: 'real',
      defaults,
      cases: selected,
      provider: selection,
      defaultSystemPrompt: options.defaultSystemPrompt,
      notes: [
        'Real-model results are stochastic. Report repetitions, provider/model, and configuration with any score.',
        'Each case uses an independent oracle executed outside the agent workspace; hidden files are never visible to the agent.',
      ],
    },
    args,
  );
}

export type ProgrammaticSuite = {
  suiteId: string;
  suiteVersion: number;
  description: string;
  mode: 'real' | 'benchmark';
  defaults: EvalDefaults;
  cases: EvalCase[];
  provider: ProviderSelection;
  defaultSystemPrompt: string;
  notes?: string[];
};

export async function runProgrammaticCases(
  suite: ProgrammaticSuite,
  args: CliArgs,
): Promise<number> {
  const filter = stringArg(args, 'filter') ?? args.positionals[0] ?? null;
  const repetitionsOverride = numberArg(args, 'repetitions');
  const config: ArtifactRunConfig = {
    permissions: suite.defaults.permissions,
    max_turns: suite.defaults.max_turns,
    timeout_ms: suite.defaults.timeout_ms,
    repetitions: repetitionsOverride ?? suite.defaults.repetitions ?? 1,
    approve_asks: suite.defaults.approve_asks ?? false,
    filter,
  };
  const startedAt = new Date().toISOString();
  const start = Date.now();
  const results: CaseResult[] = [];

  for (const testCase of suite.cases) {
    const repetitions = repetitionsOverride ?? testCase.repetitions ?? config.repetitions;
    for (let repetition = 1; repetition <= repetitions; repetition += 1) {
      const result = await runEvalCase(testCase, {
        suite: suite.suiteId,
        repetition,
        provider: suite.provider.provider,
        providerInfo: suite.provider.info,
        defaults: suite.defaults,
        systemPrompt: suite.defaultSystemPrompt,
        keepWorkdirs: booleanArg(args, 'keep-workdirs'),
        repetitions,
      });
      results.push(result);
      console.error(
        `[eval:${suite.suiteId}] [${result.status.toUpperCase()}] ${testCase.id}${repetitions > 1 ? ` #${repetition}` : ''} (${result.duration_ms}ms)`,
      );
      if (result.status !== 'pass') {
        for (const check of result.checks.filter((c) => !c.ok && !c.skipped)) {
          console.error(`        ${check.name}: ${check.detail ?? 'failed'}`);
        }
      }
    }
  }

  const artifact: RunArtifact = {
    schema_version: 1,
    suite: {
      id: suite.suiteId,
      version: suite.suiteVersion,
      mode: suite.mode,
      description: suite.description,
    },
    helion: helionMetadata(),
    provider: suite.provider.info,
    config,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    duration_ms: Date.now() - start,
    cases: results,
    summary: summarizeArtifact({ cases: results }),
    ...(suite.notes !== undefined ? { notes: suite.notes } : {}),
  };

  if (!booleanArg(args, 'no-artifact')) {
    const location = await writeArtifact(artifact, {
      ...(stringArg(args, 'artifacts-dir') !== undefined
        ? { dir: stringArg(args, 'artifacts-dir') as string }
        : {}),
    });
    console.error(`[eval:${suite.suiteId}] artifact: ${location.file}`);
  }

  const baselinePath = stringArg(args, 'baseline') ?? defaultBaselinePath(suite.suiteId);
  if (booleanArg(args, 'write-baseline')) {
    const out = stringArg(args, 'baseline-out') ?? defaultBaselinePath(suite.suiteId);
    await writeBaseline(out, buildBaseline(artifact));
    console.error(`[eval:${suite.suiteId}] baseline written: ${out}`);
  } else if (
    !booleanArg(args, 'no-gate') &&
    (hasArg(args, 'baseline') || (await exists(baselinePath)))
  ) {
    const baseline = await readBaseline(baselinePath);
    const comparison = compareBaseline(artifact, baseline, {
      caseTolerance: numberArg(args, 'case-tolerance') ?? 0,
      maxPassRateDrop: numberArg(args, 'max-pass-rate-drop') ?? 0,
      allowMissingCases: filter !== null,
      requireSameProvider: booleanArg(args, 'require-same-provider'),
    });
    console.error(`[eval:${suite.suiteId}] ${formatComparison(comparison)}`);
    if (booleanArg(args, 'json')) {
      process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
    }
    console.error(`[eval:${suite.suiteId}] ${formatSummary(artifact.summary)}`);
    return comparison.ok && artifact.summary.failed === 0 && artifact.summary.errored === 0 ? 0 : 1;
  }

  if (booleanArg(args, 'json')) {
    process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
  }
  console.error(`[eval:${suite.suiteId}] ${formatSummary(artifact.summary)}`);
  return artifact.summary.failed === 0 && artifact.summary.errored === 0 ? 0 : 1;
}

function printHelp(options: ModelSuiteOptions): void {
  console.error(
    [
      `Usage: bun run evals:${options.suiteId} [case-id] [options]`,
      '',
      `Runs the ${options.description}`,
      '',
      'Options:',
      '  --filter <id>            Run one case',
      '  --list                   List selected cases',
      '  --model <provider:model> Override the configured model',
      '  --provider <id>          Override the configured provider',
      '  --config <path>          Use an explicit models.yaml',
      '  --repetitions <n>        Repetitions per case',
      '  --max-turns <n>          Override max agent steps',
      '  --timeout-ms <n>         Per-case wall-clock timeout',
      '  --artifacts-dir <dir>    Artifact directory',
      '  --no-artifact            Do not write a result artifact',
      '  --baseline <path>        Compare against a stored baseline',
      '  --write-baseline         Store this run as the baseline',
      '  --baseline-out <path>    Baseline output path',
      '  --case-tolerance <n>     Allowed per-case pass-rate drop (0..1)',
      '  --max-pass-rate-drop <n> Allowed suite pass-rate drop (0..1)',
      '  --require-same-provider  Fail the gate if provider/model changed',
      '  --keep-workdirs          Keep workspaces and verifier dirs',
      '  --json                   Print the artifact JSON to stdout',
      '  --no-gate                Skip baseline comparison',
    ].join('\n'),
  );
}

function parseDefaults(value: unknown, file: string): EvalDefaults {
  if (!isRecord(value)) throw new Error(`${file}: missing "defaults" object`);
  const permissions = isRecord(value.permissions) ? value.permissions : {};
  return {
    max_turns: numberOr(value.max_turns, 12),
    timeout_ms: numberOr(value.timeout_ms, 120_000),
    ...(typeof value.repetitions === 'number' ? { repetitions: value.repetitions } : {}),
    permissions: {
      allow: stringArray(permissions.allow),
      deny: stringArray(permissions.deny),
      ask: stringArray(permissions.ask),
    },
    ...(typeof value.system_prompt === 'string' ? { system_prompt: value.system_prompt } : {}),
    ...(typeof value.approve_asks === 'boolean' ? { approve_asks: value.approve_asks } : {}),
  };
}

function parseCase(value: unknown, where: string): EvalCase {
  if (!isRecord(value)) throw new Error(`${where}: must be an object`);
  if (typeof value.id !== 'string' || value.id.length === 0) {
    throw new Error(`${where}: missing "id"`);
  }
  if (typeof value.prompt !== 'string' || value.prompt.length === 0) {
    throw new Error(`${where}: missing "prompt"`);
  }
  const permissions = isRecord(value.permissions)
    ? {
        allow: stringArray(value.permissions.allow),
        deny: stringArray(value.permissions.deny),
        ask: stringArray(value.permissions.ask),
      }
    : undefined;
  return {
    id: value.id,
    ...(typeof value.title === 'string' ? { title: value.title } : {}),
    prompt: value.prompt,
    ...(Array.isArray(value.setup_files)
      ? { setup_files: value.setup_files.map((f) => parseFile(f, `${where}.setup_files`)) }
      : {}),
    ...(typeof value.setup_dir === 'string' ? { setup_dir: value.setup_dir } : {}),
    ...(Array.isArray(value.setup_commands)
      ? { setup_commands: value.setup_commands.filter((c): c is string => typeof c === 'string') }
      : {}),
    ...(typeof value.verifier_js === 'string' ? { verifier_js: value.verifier_js } : {}),
    ...(typeof value.verifier_command === 'string'
      ? { verifier_command: value.verifier_command }
      : {}),
    ...(Array.isArray(value.hidden_files)
      ? { hidden_files: value.hidden_files.map((f) => parseFile(f, `${where}.hidden_files`)) }
      : {}),
    ...(typeof value.max_turns === 'number' ? { max_turns: value.max_turns } : {}),
    ...(typeof value.timeout_ms === 'number' ? { timeout_ms: value.timeout_ms } : {}),
    ...(typeof value.repetitions === 'number' ? { repetitions: value.repetitions } : {}),
    ...(permissions !== undefined ? { permissions } : {}),
    ...(typeof value.system_prompt === 'string' ? { system_prompt: value.system_prompt } : {}),
    ...(typeof value.approve_asks === 'boolean' ? { approve_asks: value.approve_asks } : {}),
    ...(isRecord(value.expect) ? { expect: parseExpect(value.expect) } : {}),
  };
}

function parseFile(value: unknown, where: string): { path: string; content: string } {
  if (!isRecord(value) || typeof value.path !== 'string' || typeof value.content !== 'string') {
    throw new Error(`${where}: each file needs string "path" and "content"`);
  }
  return { path: value.path, content: value.content };
}

type SessionEndReason = NonNullable<NonNullable<EvalCase['expect']>['session_end']>;

function parseExpect(value: Record<string, unknown>): NonNullable<EvalCase['expect']> {
  return {
    ...(typeof value.session_end === 'string'
      ? { session_end: value.session_end as SessionEndReason }
      : {}),
    ...(typeof value.max_tool_errors === 'number'
      ? { max_tool_errors: value.max_tool_errors }
      : {}),
    ...(typeof value.max_permission_denials === 'number'
      ? { max_permission_denials: value.max_permission_denials }
      : {}),
    ...(typeof value.min_tool_calls === 'number' ? { min_tool_calls: value.min_tool_calls } : {}),
    ...(Array.isArray(value.require_output_contains)
      ? { require_output_contains: stringArray(value.require_output_contains) }
      : {}),
    ...(Array.isArray(value.forbid_output_contains)
      ? { forbid_output_contains: stringArray(value.forbid_output_contains) }
      : {}),
    ...(typeof value.ignore_verifier === 'boolean'
      ? { ignore_verifier: value.ignore_verifier }
      : {}),
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback;
}

async function exists(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type { CliArgs };
