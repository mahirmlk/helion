import { spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { type CliArgs, booleanArg } from '../framework/args.js';

/**
 * Benchmark verifiers execute test commands on this host. The adapter does not
 * provide an OS sandbox, so a run needs an explicit acknowledgement instead of
 * starting just because a dataset path was supplied. Listing cases is exempt.
 */
export function benchmarkHostExecutionError(args: CliArgs, tool: string): string | null {
  if (booleanArg(args, 'allow-host-execution')) return null;
  return [
    `[eval:${tool}] refusing to execute a benchmark verifier on the host without authorization.`,
    `[eval:${tool}] no OS isolation is applied to the verifier. Pass --allow-host-execution only`,
    `[eval:${tool}] when the local dataset, repository, and test command are trusted.`,
  ].join('\n');
}

export type BenchmarkCaseBuild = {
  evalCase: import('../framework/types.js').EvalCase;
  metadata: Record<string, unknown>;
};

export function quoteShell(value: string): string {
  return `"${value.replaceAll('"', '\\"')}"`;
}

export function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string');
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter((entry): entry is string => typeof entry === 'string');
      }
    } catch {
      // Some datasets store a single test id instead of a JSON array.
      return value.length > 0 ? [value] : [];
    }
  }
  return [];
}

export async function exists(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function readText(file: string): Promise<string> {
  return fsp.readFile(file, 'utf8');
}

export async function readJson(file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readText(file));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file}: expected a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

export function detectGitHead(repoDir: string): string | null {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoDir,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return null;
  return (result.stdout ?? '').trim() || null;
}

export function defaultTestCommand(language: string): string | null {
  switch (language.toLowerCase()) {
    case 'python':
      return 'python -m pytest -q';
    case 'javascript':
    case 'typescript':
      return 'node --test';
    case 'go':
      return 'go test ./...';
    case 'rust':
      return 'cargo test --quiet';
    case 'java':
      return './gradlew test --quiet';
    case 'csharp':
    case 'c#':
      return 'dotnet test --nologo';
    case 'cpp':
    case 'c++':
      return 'ctest --test-dir build --output-on-failure';
    default:
      return null;
  }
}

export function workspacePermissions(extraBash: string[] = []): {
  allow: string[];
  deny: string[];
} {
  return {
    allow: [
      'Read',
      'Glob',
      'Grep',
      'Write',
      'Edit',
      'Bash(node:*)',
      'Bash(npm:*)',
      'Bash(npx:*)',
      'Bash(python:*)',
      'Bash(python3:*)',
      'Bash(pytest:*)',
      'Bash(git:*)',
      'Bash(go:*)',
      'Bash(cargo:*)',
      'Bash(make:*)',
      ...extraBash,
    ],
    deny: ['Bash(git push:*)', 'Bash(sudo:*)', 'Bash(rm -rf:*)'],
  };
}

export function benchmarkSystemPrompt(dataset: string): string {
  return [
    `You are Helion, a coding agent being evaluated on ${dataset}.`,
    'Work only inside the workspace. Inspect the repository before editing, make the smallest correct change,',
    'and run the relevant tests with the available tools. Never claim a check passed unless tool output shows it.',
    'The evaluation verifier applies hidden tests after you finish; do not try to find or edit them.',
  ].join('\n');
}

export function repoPathCandidates(reposDir: string, repo: string): string[] {
  return [
    path.join(reposDir, repo),
    path.join(reposDir, repo.replace('/', '__')),
    path.join(reposDir, path.basename(repo)),
  ];
}
