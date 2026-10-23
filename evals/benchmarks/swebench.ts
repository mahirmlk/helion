import { promises as fsp } from 'node:fs';
import type { EvalCase } from '../framework/types.js';
import {
  benchmarkSystemPrompt,
  detectGitHead,
  exists,
  parseStringArray,
  quoteShell,
  repoPathCandidates,
  workspacePermissions,
} from './common.js';

export type SweBenchInstance = {
  instance_id: string;
  repo: string;
  base_commit: string;
  problem_statement: string;
  test_patch: string;
  fail_to_pass: string[];
  pass_to_pass: string[];
  hints_text?: string;
};

export async function loadSweBenchInstances(file: string): Promise<SweBenchInstance[]> {
  const raw = await fsp.readFile(file, 'utf8');
  const instances: SweBenchInstance[] = [];
  const lines = raw.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim();
    if (line === undefined || line.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new Error(
        `${file}:${index + 1}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    instances.push(parseInstance(parsed, `${file}:${index + 1}`));
  }
  return instances;
}

export async function sweBenchInstanceToCase(
  instance: SweBenchInstance,
  reposDir: string,
  testCommand: string,
): Promise<EvalCase> {
  const repoDir = await resolveRepoDir(reposDir, instance.repo);
  const head = detectGitHead(repoDir);
  if (head === null) {
    throw new Error(`${repoDir}: not a git checkout (needed for ${instance.instance_id})`);
  }
  if (head !== instance.base_commit) {
    throw new Error(
      `${repoDir}: HEAD is ${head}, but ${instance.instance_id} requires ${instance.base_commit}; check out the base commit first`,
    );
  }
  const tests = [...instance.fail_to_pass, ...instance.pass_to_pass];
  const command =
    tests.length > 0
      ? testCommand.replaceAll('{tests}', tests.map(quoteShell).join(' '))
      : testCommand;
  const patchPath = '.helion-eval/test.patch';
  const apply = instance.test_patch.trim().length > 0 ? `git apply ${patchPath}` : '';
  const verifierCommand = [apply, command].filter((part) => part.length > 0).join(' && ');
  const prompt = [
    instance.problem_statement.trim(),
    '',
    `Repository: ${instance.repo}`,
    `Base commit: ${instance.base_commit}`,
    '',
    'Make the smallest correct change in the repository. The hidden test patch is not in the workspace.',
    'Do not modify tests that already exist unless the task requires it.',
    ...(instance.hints_text ? ['', `Hints: ${instance.hints_text}`] : []),
  ].join('\n');

  return {
    id: `swebench-verified/${instance.instance_id}`,
    title: `SWE-bench Verified: ${instance.instance_id}`,
    prompt,
    setup_dir: repoDir,
    hidden_files: [{ path: patchPath, content: instance.test_patch }],
    verifier_command: verifierCommand,
    permissions: workspacePermissions(),
    max_turns: 30,
    timeout_ms: 600_000,
    expect: {
      session_end: 'completed',
      max_permission_denials: 0,
    },
  };
}

async function resolveRepoDir(reposDir: string, repo: string): Promise<string> {
  for (const candidate of repoPathCandidates(reposDir, repo)) {
    if (await exists(candidate)) return candidate;
  }
  throw new Error(
    `repository checkout not found for ${repo} under ${reposDir}; the adapter never downloads repositories`,
  );
}

function parseInstance(value: unknown, where: string): SweBenchInstance {
  if (!isRecord(value)) throw new Error(`${where}: expected a JSON object`);
  const instanceId = requiredString(value, 'instance_id', where);
  const repo = requiredString(value, 'repo', where);
  const baseCommit = requiredString(value, 'base_commit', where);
  const problem = requiredString(value, 'problem_statement', where);
  const testPatch = requiredString(value, 'test_patch', where);
  const failToPass = parseStringArray(value.FAIL_TO_PASS);
  const passToPass = parseStringArray(value.PASS_TO_PASS);
  if (failToPass.length === 0) {
    throw new Error(
      `${where}: FAIL_TO_PASS is empty; the oracle would not prove the bug was fixed`,
    );
  }
  return {
    instance_id: instanceId,
    repo,
    base_commit: baseCommit,
    problem_statement: problem,
    test_patch: testPatch,
    fail_to_pass: failToPass,
    pass_to_pass: passToPass,
    ...(typeof value.hints_text === 'string' ? { hints_text: value.hints_text } : {}),
  };
}

function requiredString(value: Record<string, unknown>, key: string, where: string): string {
  const field = value[key];
  if (typeof field !== 'string' || field.length === 0) {
    throw new Error(`${where}: missing string "${key}"`);
  }
  return field;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const sweBenchSystemPrompt = benchmarkSystemPrompt('SWE-bench Verified');
