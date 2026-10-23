import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { repoRoot } from './git.js';
import type { SetupFile, VerificationRecord } from './types.js';

export type VerifierOptions = {
  /** Keep the verifier directory for debugging. */
  keep?: boolean;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Run a JavaScript oracle outside the agent's workspace.
 *
 * The verifier gets the workspace path through `HELION_EVAL_WORKSPACE` and must
 * use the prelude helpers (`read`, `exists`, `readJson`) or absolute paths
 * derived from `workspace`. The script is generated in its own temporary
 * directory, so the agent never sees it and cannot edit it.
 */
export async function runJsVerifier(
  source: string,
  workspace: string,
  options: VerifierOptions = {},
): Promise<{ record: VerificationRecord; dir: string | null }> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-verifier-'));
  const file = path.join(dir, 'verify.mjs');
  const prelude = [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import { pathToFileURL } from 'node:url';",
    'const workspace = process.env.HELION_EVAL_WORKSPACE;',
    "if (!workspace) { console.error('HELION_EVAL_WORKSPACE is not set'); process.exit(2); }",
    'const read = (rel) => fs.readFileSync(path.join(workspace, rel), "utf8");',
    'const exists = (rel) => fs.existsSync(path.join(workspace, rel));',
    'const readJson = (rel) => JSON.parse(read(rel));',
    '',
  ].join('\n');
  await fsp.writeFile(file, `${prelude}\n${source}\n`, 'utf8');
  const started = Date.now();
  try {
    const result = await runProcess(
      process.execPath,
      ['--import', 'tsx', file],
      repoRoot,
      {
        ...process.env,
        HELION_EVAL_WORKSPACE: workspace,
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    return {
      record: {
        kind: 'js',
        status: result.exitCode === 0 ? 'passed' : result.timedOut ? 'error' : 'failed',
        exit_code: result.exitCode,
        duration_ms: Date.now() - started,
        stdout_tail: tail(result.stdout),
        stderr_tail: tail(result.stderr),
        isolated: true,
      },
      dir: options.keep ? dir : null,
    };
  } finally {
    if (!options.keep) await removeDir(dir);
  }
}

/**
 * Run a command oracle in a private copy of the workspace.
 *
 * The copy means hidden tests can be added for verification without ever
 * existing in the directory the agent could read.
 */
export async function runCommandVerifier(
  command: string,
  workspace: string,
  hiddenFiles: SetupFile[] = [],
  options: VerifierOptions = {},
): Promise<{ record: VerificationRecord; dir: string | null }> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-verifier-'));
  const repo = path.join(dir, 'repo');
  const started = Date.now();
  try {
    await fsp.cp(workspace, repo, {
      recursive: true,
      force: true,
      errorOnExist: false,
    });
    for (const file of hiddenFiles) {
      const dest = safeJoin(repo, file.path);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, file.content, 'utf8');
    }
    const result = await runShell(
      command,
      repo,
      {
        ...process.env,
        HELION_EVAL_WORKSPACE: repo,
        HELION_EVAL_VERIFIER_DIR: dir,
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    return {
      record: {
        kind: 'command',
        status: result.exitCode === 0 ? 'passed' : result.timedOut ? 'error' : 'failed',
        command,
        exit_code: result.exitCode,
        duration_ms: Date.now() - started,
        stdout_tail: tail(result.stdout),
        stderr_tail: tail(result.stderr),
        isolated: true,
      },
      dir: options.keep ? dir : null,
    };
  } finally {
    if (!options.keep) await removeDir(dir);
  }
}

export function noVerifier(): VerificationRecord {
  return { kind: 'none', status: 'not_run', duration_ms: 0, isolated: true };
}

export async function runShellCommand(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> {
  return runShell(command, cwd, env, timeoutMs);
}

function safeJoin(root: string, relative: string): string {
  const normalized = path.normalize(relative);
  if (path.isAbsolute(normalized) || normalized.startsWith('..')) {
    throw new Error(`hidden file path escapes the verifier workspace: ${relative}`);
  }
  const dest = path.resolve(root, normalized);
  const rel = path.relative(root, dest);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`hidden file path escapes the verifier workspace: ${relative}`);
  }
  return dest;
}

function tail(value: string): string {
  return value.length <= 4000 ? value : value.slice(-4000);
}

async function removeDir(dir: string): Promise<void> {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

type ProcessResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

function runShell(command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number) {
  const isWin = process.platform === 'win32';
  return runProcess(
    isWin ? 'cmd.exe' : '/bin/sh',
    isWin ? ['/d', '/s', '/c', command] : ['-c', command],
    cwd,
    env,
    timeoutMs,
  );
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', (data: Buffer) => {
      stdout += data.toString('utf8');
    });
    child.stderr.on('data', (data: Buffer) => {
      stderr += data.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut });
    });
  });
}

export { repoRoot };
