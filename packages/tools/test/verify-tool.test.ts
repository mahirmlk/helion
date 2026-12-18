import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutoApprovePermissionEngine,
  type PermissionAction,
  type ToolContext,
} from '@helion/agent-core';
import { defaultPolicy } from '@helion/security/policy';
import { exec, planSandbox } from '@helion/shell';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVerifyTool } from '../src/builtin/verify.js';

vi.mock('@helion/shell', () => ({
  detectSandboxBackend: vi.fn((policy: { backend: string }) => policy.backend),
  exec: vi.fn(),
  pathDirectories: vi.fn(() => []),
  planSandbox: vi.fn(),
}));

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-verify-tool-'));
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

function context(
  options: { changedPaths?: string[]; approvedActions?: PermissionAction[] } = {},
): ToolContext {
  return {
    cwd: tmp,
    env: {},
    abortSignal: new AbortController().signal,
    permissions: new AutoApprovePermissionEngine(),
    authorizeEffect: async () => true,
    ...(options.changedPaths !== undefined ? { changedPaths: options.changedPaths } : {}),
    ...(options.approvedActions !== undefined ? { approvedActions: options.approvedActions } : {}),
  };
}

describe('verify tool — permission planning', () => {
  it("plans the project's own commands, not the model's", async () => {
    await writePackageJson({ typecheck: 'tsc --noEmit', test: 'vitest' });
    const plan = createVerifyTool().planPermissionActions;
    expect(plan).toBeDefined();
    if (!plan) throw new Error('verify must plan its actions');
    const actions = await plan({}, context());
    expect(actions).toEqual([
      { kind: 'shell', command: 'bun run typecheck', cwd: tmp, tool: 'verify' },
      { kind: 'shell', command: 'bun run test', cwd: tmp, tool: 'verify' },
    ]);
  });

  it('classifies executor timeouts as failed checks with E_TOOL_TIMEOUT', async () => {
    await writePackageJson({ test: 'vitest' });
    vi.mocked(planSandbox).mockReturnValue({
      backend: 'linux-bubblewrap',
      command: 'bwrap',
      args: [],
      description: 'test sandbox',
      contained: true,
    });
    vi.mocked(exec).mockResolvedValue({
      stdout: 'suite started',
      stderr: '',
      exitCode: null,
      timedOut: true,
      durationMs: 1000,
      signal: 'SIGTERM',
      truncated: false,
    });
    const action: PermissionAction = { kind: 'shell', command: 'bun run test', cwd: tmp };

    const output = await createVerifyTool({ policy: defaultPolicy() }).execute(
      {},
      context({ changedPaths: ['src/index.ts'], approvedActions: [action] }),
    );

    expect(output.type).toBe('json');
    if (output.type !== 'json') throw new Error('expected a json result');
    expect(output.data).toMatchObject({
      status: 'tests_failed',
      checks: [
        {
          status: 'failed',
          summary: expect.stringContaining('E_TOOL_TIMEOUT:'),
        },
      ],
    });
    expect(output.data).toMatchObject({
      checks: [
        {
          summary: expect.stringContaining('suite started'),
        },
      ],
    });
  });

  it('plans no actions for a documentation-only change', async () => {
    await writePackageJson({ test: 'vitest' });
    const plan = createVerifyTool().planPermissionActions;
    if (!plan) throw new Error('verify must plan its actions');
    expect(await plan({}, context({ changedPaths: ['README.md'] }))).toEqual([]);
  });

  it('runs no check that the agent did not approve', async () => {
    await writePackageJson({ test: 'vitest' });
    const output = await createVerifyTool().execute(
      {},
      context({ changedPaths: ['src/a.ts'], approvedActions: [] }),
    );
    expect(output.type).toBe('json');
    if (output.type !== 'json') throw new Error('expected a json result');
    expect(output.data).toMatchObject({ status: 'tests_not_run', checks: [] });
  });
});
