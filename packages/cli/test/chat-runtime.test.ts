import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceLeaseHeldError, acquireWorkspaceLease } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runChat } from '../src/commands/chat-runtime.js';

let root: string;
let cwd: string;
let dataDir: string;

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-chat-lease-'));
  cwd = path.join(root, 'workspace');
  dataDir = path.join(root, 'state');
  await fsp.mkdir(cwd);
});

afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true });
});

describe('runChat workspace lease', () => {
  it('rejects a second interactive run before starting providers or MCP', async () => {
    const lease = await acquireWorkspaceLease(cwd, path.join(dataDir, 'workspace-leases'));
    const providerFactory = vi.fn(async () => null);
    try {
      await expect(
        runChat({
          cwd,
          dataDir,
          providerFactory,
          tools: [],
          systemPrompt: 'test',
        }),
      ).rejects.toBeInstanceOf(WorkspaceLeaseHeldError);
      expect(providerFactory).not.toHaveBeenCalled();
    } finally {
      await lease.release();
    }
  });
});
