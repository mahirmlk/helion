import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type VerificationExecResult,
  isDocumentationPath,
  looksEnvironmentBlocked,
  planVerification,
  runVerification,
} from '../src/verify.js';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-verify-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function writePackageJson(scripts: Record<string, string>): Promise<void> {
  await fsp.writeFile(
    path.join(tmp, 'package.json'),
    JSON.stringify({ name: 'demo', version: '1.0.0', scripts }),
    'utf8',
  );
}

function result(over: Partial<VerificationExecResult> = {}): VerificationExecResult {
  return {
    exitCode: 0,
    stdout: 'ok',
    stderr: '',
    durationMs: 5,
    ...over,
  };
}

describe('planVerification', () => {
  it('uses the project’s own scripts', async () => {
    await writePackageJson({ typecheck: 'tsc --noEmit', lint: 'biome check .', test: 'vitest' });
    const plan = await planVerification({ cwd: tmp });
    expect(plan.checks.map((c) => c.name)).toEqual(['typecheck', 'lint', 'test']);
    expect(plan.checks[0]?.command).toBe('bun run typecheck');
  });

  it('accepts the other names a project uses for the same check', async () => {
    await writePackageJson({ 'check:types': 'tsc --noEmit', 'test:unit': 'vitest' });
    const plan = await planVerification({ cwd: tmp });
    expect(plan.checks.map((c) => c.name)).toEqual(['typecheck', 'test']);
    expect(plan.checks[1]?.command).toBe('bun run test:unit');
  });

  it('runs no checks for a documentation-only change', async () => {
    await writePackageJson({ typecheck: 'tsc --noEmit', test: 'vitest' });
    const plan = await planVerification({ cwd: tmp, changedPaths: ['docs/readme.md'] });
    expect(plan.checks).toEqual([]);
    expect(plan.reason).toContain('documentation');
  });

  it('runs the checks when the change touched code', async () => {
    await writePackageJson({ typecheck: 'tsc --noEmit' });
    const plan = await planVerification({ cwd: tmp, changedPaths: ['src/app.ts', 'docs/x.md'] });
    expect(plan.checks.map((c) => c.name)).toEqual(['typecheck']);
  });

  it('says so when the project has nothing to check with', async () => {
    const plan = await planVerification({ cwd: tmp });
    expect(plan.checks).toEqual([]);
    expect(plan.reason).toBeTruthy();
  });
});

describe('isDocumentationPath', () => {
  it('recognises documentation', () => {
    expect(isDocumentationPath('README.md')).toBe(true);
    expect(isDocumentationPath('docs/guide/intro.mdx')).toBe(true);
    expect(isDocumentationPath('docs/notes.txt')).toBe(true);
  });

  it('does not mistake code for documentation', () => {
    expect(isDocumentationPath('src/app.ts')).toBe(false);
    expect(isDocumentationPath('docs/build.py')).toBe(false);
  });
});

describe('runVerification', () => {
  it('reports a passing check', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'typecheck', command: 'bun run typecheck' }] },
      exec: async () => result(),
    });
    expect(outcome.status).toBe('verified_success');
    expect(outcome.checks[0]?.status).toBe('passed');
  });

  it('reports a failing check', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () => result({ exitCode: 1, stdout: '1 test failed' }),
    });
    expect(outcome.status).toBe('tests_failed');
    expect(outcome.checks[0]?.summary).toContain('1 test failed');
  });

  it('reports a timed-out check with a stable timeout code and retained output', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () =>
        result({
          exitCode: null,
          stdout: 'test suite started',
          timedOut: true,
        }),
    });
    expect(outcome.status).toBe('tests_failed');
    expect(outcome.checks[0]?.status).toBe('failed');
    expect(outcome.checks[0]?.summary).toContain('E_TOOL_TIMEOUT:');
    expect(outcome.checks[0]?.summary).toContain('test suite started');
  });

  it('reports an environment that could not run the check', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () => result({ exitCode: 127, stdout: '', stderr: 'bun: command not found' }),
    });
    expect(outcome.status).toBe('environment_blocked');
    expect(outcome.checks[0]?.status).toBe('blocked');
  });

  it('keeps a passing subset unverified when another planned check is blocked', async () => {
    const outcomes = [
      result(),
      result({ exitCode: null, stderr: 'test toolchain missing', blocked: true }),
    ];
    const outcome = await runVerification({
      plan: {
        checks: [
          { name: 'typecheck', command: 'bun run typecheck' },
          { name: 'test', command: 'bun run test' },
        ],
      },
      exec: async () => outcomes.shift() ?? result(),
    });

    expect(outcome.status).toBe('environment_blocked');
    expect(outcome.checks.map((check) => check.status)).toEqual(['passed', 'blocked']);
  });

  it('preserves the sandbox setup code on a blocked check', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () =>
        result({
          exitCode: null,
          stdout: '',
          stderr: 'E_SANDBOX_SETUP: bwrap is unavailable',
          blocked: true,
        }),
    });

    expect(outcome.status).toBe('environment_blocked');
    expect(outcome.checks[0]?.summary).toBe('E_SANDBOX_SETUP: bwrap is unavailable');
  });

  it('does not run anything when the permission is refused', async () => {
    let ran = false;
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () => {
        ran = true;
        return result();
      },
      ask: async () => false,
    });
    expect(ran).toBe(false);
    expect(outcome.status).toBe('tests_not_run');
    expect(outcome.checks[0]?.status).toBe('skipped');
  });

  it('asks once, with the commands it is about to run', async () => {
    const asked: string[][] = [];
    await runVerification({
      plan: {
        checks: [
          { name: 'typecheck', command: 'bun run typecheck' },
          { name: 'test', command: 'bun run test' },
        ],
      },
      exec: async () => result(),
      ask: async (commands) => {
        asked.push(commands);
        return true;
      },
    });
    expect(asked).toEqual([['bun run typecheck', 'bun run test']]);
  });

  it('reports a check that could not even start as blocked', async () => {
    const outcome = await runVerification({
      plan: { checks: [{ name: 'test', command: 'bun run test' }] },
      exec: async () => {
        throw new Error('no such file');
      },
    });
    expect(outcome.status).toBe('environment_blocked');
  });
});

describe('looksEnvironmentBlocked', () => {
  it('recognises a missing toolchain', () => {
    expect(looksEnvironmentBlocked(result({ stderr: 'sh: tsc: command not found' }))).toBe(true);
    expect(looksEnvironmentBlocked(result({ stderr: "'tsc' is not recognized" }))).toBe(true);
    expect(looksEnvironmentBlocked(result({ stderr: 'Cannot find module' }))).toBe(true);
  });

  it('does not mistake a failing test for a missing environment', () => {
    expect(
      looksEnvironmentBlocked(result({ exitCode: 1, stdout: '3 tests failed', stderr: '' })),
    ).toBe(false);
  });
});
