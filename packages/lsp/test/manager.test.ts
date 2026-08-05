import { describe, expect, test } from 'vitest';
import type { LspClient } from '../src/client.js';
import { LspManager } from '../src/manager.js';
import type { ServerRegistry } from '../src/server-registry.js';

function fakeRegistry(): ServerRegistry {
  return {
    lookup: (file) =>
      file.endsWith('.ts') ? { command: 'fake-ts', languageId: 'typescript' } : null,
    register: () => {},
  };
}

function fakeClient(): LspClient {
  return {
    initialize: async () => ({ capabilities: {} }),
    openDocument: () => {},
    changeDocument: () => {},
    diagnostics: () => [],
    definition: async () => [],
    references: async () => [],
    shutdown: async () => {},
    close: () => {},
    on: () => {},
    onDiagnostics: () => {},
  } as unknown as LspClient;
}

describe('LspManager', () => {
  test('disabled manager never spawns clients', async () => {
    let spawned = 0;
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      enabled: false,
      spawnClient: () => {
        spawned += 1;
        return fakeClient();
      },
    });
    await manager.openDocument('a.ts', 'text');
    await manager.updateDocument('a.ts', 'more');
    expect(spawned).toBe(0);
    expect(await manager.diagnostics('a.ts')).toEqual([]);
  });

  test('opens a document through the registry server', async () => {
    const opened: string[] = [];
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: (opts) => {
        expect(opts.command).toBe('fake-ts');
        const client = fakeClient();
        const original = client.openDocument;
        client.openDocument = ((uri: string) => {
          opened.push(uri);
          original(uri, 'typescript', '');
        }) as typeof client.openDocument;
        return client;
      },
    });
    await manager.openDocument('a.ts', 'text');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/a\.ts$/);
  });

  test('no registry match produces no client and no error', async () => {
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => {
        throw new Error('should not spawn');
      },
    });
    await manager.openDocument('a.xyz', 'text');
    expect(await manager.diagnostics('a.xyz')).toEqual([]);
  });

  test('spawn errors surface from openDocument', async () => {
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => {
        throw new Error('boom');
      },
    });
    await expect(manager.openDocument('a.ts', 'text')).rejects.toThrow('boom');
  });

  test('closes all clients on close', async () => {
    let closed = 0;
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => {
        const client = fakeClient();
        client.close = () => {
          closed += 1;
        };
        return client;
      },
    });
    await manager.openDocument('a.ts', 'text');
    await manager.close();
    expect(closed).toBe(1);
  });
});
