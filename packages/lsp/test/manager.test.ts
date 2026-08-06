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
    off: () => {},
    onDiagnostics: () => {},
  } as unknown as LspClient;
}

function fakeClientWithRecords() {
  const opened: string[] = [];
  const changed: string[] = [];
  const onEvents: Array<[string, (p: unknown) => void]> = [];
  let diagnosticsResult: unknown[] = [];
  const client = {
    initialize: async () => ({ capabilities: {} }),
    openDocument: (uri: string) => {
      opened.push(uri);
    },
    changeDocument: (uri: string) => {
      changed.push(uri);
    },
    diagnostics: () => diagnosticsResult,
    definition: async () => [],
    references: async () => [],
    shutdown: async () => {},
    close: () => {},
    on: (method: string, h: (p: unknown) => void) => {
      onEvents.push([method, h]);
    },
    off: () => {},
    onDiagnostics: () => {},
    setDiagnostics: (d: unknown[]) => {
      diagnosticsResult = d;
    },
    fireDiagnostics: (uri: string, d: unknown[]) => {
      for (const [, h] of onEvents) h({ uri, diagnostics: d });
    },
  } as unknown as LspClient & {
    setDiagnostics: (d: unknown[]) => void;
    fireDiagnostics: (uri: string, d: unknown[]) => void;
  };
  return { client, opened, changed };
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

  test('concurrent open of same language spawns a single client', async () => {
    let spawned = 0;
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => {
        spawned += 1;
        return fakeClient();
      },
    });
    await Promise.all([manager.openDocument('a.ts', 'text'), manager.openDocument('b.ts', 'text')]);
    expect(spawned).toBe(1);
  });

  test('diagnostics are cached until the document is updated', async () => {
    let diagnosticsCalls = 0;
    const { client } = fakeClientWithRecords();
    (client as unknown as { setDiagnostics: (d: unknown[]) => void }).setDiagnostics([
      { message: 'old' },
    ]);
    const originalDiagnostics = client.diagnostics.bind(client);
    client.diagnostics = () => {
      diagnosticsCalls += 1;
      return originalDiagnostics();
    };
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => client,
    });
    await manager.openDocument('a.ts', 'text');
    await manager.diagnostics('a.ts');
    await manager.diagnostics('a.ts');
    // First uncached query reads twice (length probe + result); the second is served from cache.
    expect(diagnosticsCalls).toBe(2);

    // After an update the stale cache is dropped and the next query re-runs.
    await manager.updateDocument('a.ts', 'changed');
    (client as unknown as { setDiagnostics: (d: unknown[]) => void }).setDiagnostics([
      { message: 'new' },
    ]);
    const result = await manager.diagnostics('a.ts');
    expect(diagnosticsCalls).toBe(4);
    expect(result).toEqual([{ message: 'new' }]);
  });

  test('updateDocument without a prior open ensures didOpen is sent', async () => {
    const { client, opened, changed } = fakeClientWithRecords();
    (client as unknown as { setDiagnostics: (d: unknown[]) => void }).setDiagnostics([]);
    const manager = new LspManager({
      cwd: process.cwd(),
      registry: fakeRegistry(),
      spawnClient: () => client,
    });
    await manager.updateDocument('a.ts', 'text');
    expect(opened).toHaveLength(1);
    expect(changed).toHaveLength(1);
    // A later diagnostics query does not re-open.
    await manager.diagnostics('a.ts');
    expect(opened).toHaveLength(1);
  });
});
