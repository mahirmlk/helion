import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '@helion/fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditGhostCallbacks } from './edit-ghost.js';

describe('edit ghost callbacks', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    root = undefined;
  });

  it('publishes changed content during streaming and leaves the real file untouched', async () => {
    root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-ghost-'));
    const files = await FileStore.create(root);
    await files.write('secret.txt', 'private context and token');
    const events: unknown[] = [];
    const callbacks = createEditGhostCallbacks(files, (event) => events.push(event));

    await callbacks.onToolCallDelta({
      id: 'call-1',
      name: 'edit',
      argumentsBuffer: '{"path":"secret.txt","old":"token","new":"redacted"',
    });

    expect(events).toEqual([
      {
        type: 'edit_ghost',
        id: 'call-1',
        name: 'edit',
        path: 'secret.txt',
        ready: true,
        preview: '- token\n+ redacted',
      },
    ]);
    expect(JSON.stringify(events)).not.toContain('private context');

    await callbacks.onToolCallEnd({
      id: 'call-1',
      name: 'edit',
      arguments: { path: 'secret.txt', old: 'token', new: 'redacted' },
    });
    callbacks.reset();
    expect(await files.read('secret.txt')).toBe('private context and token');
  });
});
