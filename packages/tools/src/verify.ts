// Post-edit verification: the project's own checks, run and reported.
//
// The checks come from the project's own conventions — the scripts in its
// `package.json` — rather than a fixed list, because a project that
// spells its type check `typecheck` and one that spells it `check:types`
// are both common, and neither should be assumed.
//
// The selection is proportional: a documentation-only change does not
// need the test suite, and a change to code does.

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  type VerificationCheck,
  type VerificationResult,
  type VerificationStatus,
  classifyVerification,
} from '@helion/agent-core';

/** A check the project could run. */
export type VerificationPlanEntry = {
  /** What the check is called, e.g. `typecheck`. */
  name: string;
  /** The command to run. */
  command: string;
};

export type VerificationPlan = {
  checks: VerificationPlanEntry[];
  /**
   * Why there are no checks, when there are none.
   *
   * "the change was documentation only" and "the project has no checks"
   * are different answers, and both are answers.
   */
  reason?: string;
};

/** The scripts a project offers, by the names Helion looks for. */
const CHECK_SCRIPTS: Array<{ name: string; scripts: string[] }> = [
  { name: 'typecheck', scripts: ['typecheck', 'check:types', 'types', 'tsc'] },
  { name: 'lint', scripts: ['lint', 'check:lint'] },
  { name: 'test', scripts: ['test', 'test:unit', 'check:test'] },
];

/**
 * File extensions a documentation-only change consists of.
 *
 * A change that only touches these does not need the test suite. A change
 * that touches anything else does.
 */
const DOCUMENTATION_EXTENSIONS = new Set(['.md', '.mdx', '.txt', '.rst', '.adoc']);

export function isDocumentationPath(filePath: string): boolean {
  // Only a documentation extension makes a file documentation. A `.py`
  // build script under `docs/` is code and must be checked like code.
  return DOCUMENTATION_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/**
 * The checks to run for a change.
 *
 * `changedPaths` is what the change touched. When it is not given, the
 * plan is the full one: a caller that does not know what changed should
 * not be told the change was harmless.
 */
export async function planVerification(opts: {
  cwd: string;
  changedPaths?: readonly string[];
}): Promise<VerificationPlan> {
  const changed = opts.changedPaths;
  if (changed && changed.length > 0 && changed.every(isDocumentationPath)) {
    return { checks: [], reason: 'the change is documentation only' };
  }

  const scripts = await readProjectScripts(opts.cwd);
  if (scripts === null) {
    return { checks: [], reason: 'the project has no package.json to read checks from' };
  }
  if (Object.keys(scripts).length === 0) {
    return { checks: [], reason: 'the project defines no scripts to check with' };
  }

  const checks: VerificationPlanEntry[] = [];
  for (const { name, scripts: candidates } of CHECK_SCRIPTS) {
    const found = candidates.find((s) => typeof scripts[s] === 'string');
    if (found === undefined) continue;
    checks.push({ name, command: `bun run ${found}` });
  }
  if (checks.length === 0) {
    return {
      checks: [],
      reason: 'the project defines no typecheck, lint or test script',
    };
  }
  return { checks };
}

/** The scripts a project defines, or `null` when it has no `package.json`. */
async function readProjectScripts(cwd: string): Promise<Record<string, unknown> | null> {
  let raw: string;
  try {
    raw = await fsp.readFile(path.join(cwd, 'package.json'), 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { scripts?: unknown };
    const scripts = parsed.scripts;
    if (typeof scripts !== 'object' || scripts === null) return {};
    return scripts as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** What running a check produced. */
export type VerificationExecResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** The shell executor stopped the check after its time limit. */
  timedOut?: boolean;
  /** The check could not run: the toolchain is missing, the environment cannot answer. */
  blocked?: boolean;
  /** The check was not applicable and was not run. */
  skipped?: boolean;
};

/** Runs one command. */
export type VerificationExec = (command: string) => Promise<VerificationExecResult>;

/**
 * Output that says the environment could not run the check.
 *
 * A missing toolchain is not a failing test: it is an environment that
 * cannot answer, and repairing the change will not change that.
 */
const ENVIRONMENT_BLOCKED_PATTERNS: RegExp[] = [
  /\bcommand not found\b/i,
  /\bis not recognized\b/i,
  /\bno such file or directory\b/i,
  /\bmodule not found\b/i,
  /\bcannot find module\b/i,
  /\bis not installed\b/i,
  /\bENOENT\b/,
  /\bEACCES\b/,
];

/** Whether the output says the environment could not run the check. */
export function looksEnvironmentBlocked(result: VerificationExecResult): boolean {
  if (result.blocked) return true;
  const text = `${result.stdout}\n${result.stderr}`;
  return ENVIRONMENT_BLOCKED_PATTERNS.some((p) => p.test(text));
}

/**
 * Runs the planned checks and reports what they showed.
 *
 * `ask` is called once with every command that is about to run, so the
 * operator sees what the verification is going to do before it does it.
 * A refusal is a refusal: the checks are not run, and the result says
 * they were not run.
 */
export async function runVerification(opts: {
  plan: VerificationPlan;
  exec: VerificationExec;
  /** Asked once with the commands about to run. Returning false refuses. */
  ask?: (commands: string[]) => Promise<boolean>;
  now?: () => number;
}): Promise<VerificationResult> {
  const now = opts.now ?? (() => Date.now());
  const startedAt = now();
  if (opts.plan.checks.length === 0) {
    return {
      status: 'tests_not_run',
      checks: [],
      startedAt,
      finishedAt: now(),
    };
  }

  if (opts.ask) {
    const allowed = await opts.ask(opts.plan.checks.map((c) => c.command));
    if (!allowed) {
      // The checks were not run. That is not a failure and not a pass.
      return {
        status: 'tests_not_run',
        checks: opts.plan.checks.map((c) => ({
          name: c.name,
          command: c.command,
          status: 'skipped' as const,
          durationMs: 0,
          summary: 'not run: permission was refused',
        })),
        startedAt,
        finishedAt: now(),
      };
    }
  }

  const checks: VerificationCheck[] = [];
  for (const entry of opts.plan.checks) {
    let result: VerificationExecResult;
    try {
      result = await opts.exec(entry.command);
    } catch (err) {
      // A check that could not even start is an environment that cannot
      // answer.
      checks.push({
        name: entry.name,
        command: entry.command,
        status: 'blocked',
        durationMs: 0,
        summary: `could not run: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    if (result.skipped) {
      checks.push({
        name: entry.name,
        command: entry.command,
        status: 'skipped',
        durationMs: result.durationMs,
        summary: 'not applicable',
      });
      continue;
    }
    if (result.timedOut) {
      const partialOutput = summarizeOutput(result);
      checks.push({
        name: entry.name,
        command: entry.command,
        status: 'failed',
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        durationMs: result.durationMs,
        summary: `E_TOOL_TIMEOUT: check exceeded its time limit${partialOutput ? `. Partial output: ${partialOutput}` : ''}`,
      });
      continue;
    }
    if (looksEnvironmentBlocked(result)) {
      checks.push({
        name: entry.name,
        command: entry.command,
        status: 'blocked',
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        durationMs: result.durationMs,
        summary: summarizeOutput(result) || 'the environment could not run this check',
      });
      continue;
    }
    const passed = result.exitCode === 0;
    checks.push({
      name: entry.name,
      command: entry.command,
      status: passed ? 'passed' : 'failed',
      ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
      durationMs: result.durationMs,
      summary: summarizeOutput(result),
    });
  }

  return {
    status: classifyVerification(checks),
    checks,
    startedAt,
    finishedAt: now(),
  };
}

/** The first meaningful line of a check's output, for the summary. */
function summarizeOutput(result: VerificationExecResult): string {
  const text = `${result.stdout}\n${result.stderr}`;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length > 0) return line.slice(0, 300);
  }
  return result.exitCode === 0 ? 'passed' : `exit code ${result.exitCode ?? 'unknown'}`;
}

/** The status a result reports, for a caller that only wants the state. */
export function verificationStatus(result: VerificationResult): VerificationStatus {
  return result.status;
}
