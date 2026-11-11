import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutoApprovePermissionEngine,
  type PermissionAction,
  type ToolContext,
} from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVerifyTool } from '../src/builtin/verify.js';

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
