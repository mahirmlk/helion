import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client as McpSdkClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFilesystemServer } from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-server-'));
  await fsp.writeFile(path.join(tmp, 'hello.txt'), 'world', 'utf8');
  await fsp.mkdir(path.join(tmp, 'sub'), { recursive: true });
  await fsp.writeFile(path.join(tmp, 'sub', 'nested.md'), '# nested', 'utf8');
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function withClient<T>(root: string, fn: (client: McpSdkClient) => Promise<T>): Promise<T> {
  const server = createFilesystemServer({ root });
  const [clientTransport, serverTransport] = makeTransports();
  await Promise.all([clientTransport.start(), server.connect(serverTransport)]);
  const client = new McpSdkClient({ name: 'test', version: '0.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  try {
    return await fn(client);
  } finally {
    await client.close();
    await clientTransport.close();
    await server.close();
  }
}

function makeTransports(): [
  StdioClientTransport,
  import('@modelcontextprotocol/sdk/server/stdio.js').StdioServerTransport,
] {
  const a = new StdioClientTransport({
    command: process.execPath,
    args: ['-e', 'process.stdin.resume()'],
  });
  void a;
  throw new Error('inline transport factory not used; replaced by direct in-process call');
}

describe('createFilesystemServer (in-process)', () => {
  it('registers the expected tools', async () => {
    let toolNames: string[] = [];
    await inProcess(async (client) => {
      const { tools } = await client.listTools();
      toolNames = tools.map((t) => t.name);
    });
    expect(toolNames).toContain('read_file');
    expect(toolNames).toContain('write_file');
    expect(toolNames).toContain('list_directory');
    expect(toolNames).toContain('stat');
    expect(toolNames).toContain('search_files');
    expect(toolNames).toContain('delete_file');
  });

  it('reads a file', async () => {
    let text: unknown;
    await inProcess(async (client) => {
      const res = await client.callTool({ name: 'read_file', arguments: { path: 'hello.txt' } });
      text = (res.content as Array<{ type: string; text?: string }>)[0]?.text;
    }, tmp);
    expect(text).toBe('world');
  });

  it('writes a file', async () => {
    await inProcess(async (client) => {
      await client.callTool({ name: 'write_file', arguments: { path: 'out.txt', content: 'hi' } });
    }, tmp);
    const out = await fsp.readFile(path.join(tmp, 'out.txt'), 'utf8');
    expect(out).toBe('hi');
  });

  it('lists a directory', async () => {
    let text: unknown;
    await inProcess(async (client) => {
      const res = await client.callTool({ name: 'list_directory', arguments: { path: '.' } });
      text = (res.content as Array<{ type: string; text?: string }>)[0]?.text;
    }, tmp);
    expect(text as string).toContain('hello.txt');
    expect(text as string).toContain('sub/');
  });

  it('refuses to read outside the jail', async () => {
    let isError = false;
    await inProcess(async (client) => {
      const res = await client.callTool({
        name: 'read_file',
        arguments: { path: '../etc/passwd' },
      });
      isError = (res as { isError?: boolean }).isError === true;
    }, tmp);
    expect(isError).toBe(true);
  });

  it('refuses reads and writes through an outside directory symlink', async ({ skip }) => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-server-outside-'));
    await fsp.writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_SECRET', 'utf8');
    try {
      try {
        await fsp.symlink(outside, path.join(tmp, 'external'), 'junction');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EPERM') {
          skip('the current environment cannot create directory symlinks or junctions');
        }
        throw error;
      }
      await inProcess(async (client) => {
        const read = await client.callTool({
          name: 'read_file',
          arguments: { path: 'external/secret.txt' },
        });
        const write = await client.callTool({
          name: 'write_file',
          arguments: { path: 'external/secret.txt', content: 'changed' },
        });
        const list = await client.callTool({
          name: 'list_directory',
          arguments: { path: 'external' },
        });
        const stat = await client.callTool({
          name: 'stat',
          arguments: { path: 'external/secret.txt' },
        });
        const search = await client.callTool({
          name: 'search_files',
          arguments: { path: 'external', substring: 'secret' },
        });
        const deletion = await client.callTool({
          name: 'delete_file',
          arguments: { path: 'external/secret.txt' },
        });
        for (const result of [read, write, list, stat, search, deletion]) {
          expect((result as { isError?: boolean }).isError).toBe(true);
        }
      }, tmp);
      await expect(fsp.readFile(path.join(outside, 'secret.txt'), 'utf8')).resolves.toBe(
        'OUTSIDE_SECRET',
      );
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  it('refuses reads and writes through a hard link', async () => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-server-hardlink-'));
    const outsideFile = path.join(outside, 'secret.txt');
    await fsp.writeFile(outsideFile, 'OUTSIDE_SECRET', 'utf8');
    try {
      await fsp.link(outsideFile, path.join(tmp, 'linked-secret.txt'));
      await inProcess(async (client) => {
        const read = await client.callTool({
          name: 'read_file',
          arguments: { path: 'linked-secret.txt' },
        });
        const write = await client.callTool({
          name: 'write_file',
          arguments: { path: 'linked-secret.txt', content: 'changed' },
        });
        expect((read as { isError?: boolean }).isError).toBe(true);
        expect((write as { isError?: boolean }).isError).toBe(true);
      }, tmp);
      await expect(fsp.readFile(outsideFile, 'utf8')).resolves.toBe('OUTSIDE_SECRET');
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  it('refuses to delete a directory', async () => {
    let isError = false;
    await inProcess(async (client) => {
      const res = await client.callTool({ name: 'delete_file', arguments: { path: 'sub' } });
      isError = (res as { isError?: boolean }).isError === true;
    }, tmp);
    expect(isError).toBe(true);
  });
});

async function inProcess(
  fn: (client: McpSdkClient) => Promise<void>,
  root: string = process.cwd(),
): Promise<void> {
  const inMemory = await import('@modelcontextprotocol/sdk/inMemory.js');
  const InMemoryTransport = inMemory.InMemoryTransport;
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createFilesystemServer({ root });
  const client = new McpSdkClient({ name: 'test', version: '0.0.0' }, { capabilities: {} });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  try {
    await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

void withClient;
