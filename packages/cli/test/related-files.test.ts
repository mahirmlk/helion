import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRelatedFilesProvider } from '../src/lib/related-files.js';

let dir: string;

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-related-'));
  await fsp.mkdir(path.join(dir, 'src'), { recursive: true });
  await fsp.writeFile(
    path.join(dir, 'src', 'foo.ts'),
    "import { x } from './bar';\nexport const a = 1;\n",
    'utf8',
  );
  await fsp.writeFile(path.join(dir, 'src', 'bar.ts'), 'export const x = 1;\n', 'utf8');
  await fsp.writeFile(path.join(dir, 'src', 'foo.test.ts'), 'test("foo", () => {});\n', 'utf8');
});

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function historyWithToolCall(pathArg: string): Message[] {
  return [
    { role: 'user', content: 'look at the file' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 't1', name: 'read', args: JSON.stringify({ path: pathArg }) }],
    },
    { role: 'tool', tool_call_id: 't1', name: 'read', content: 'file content' },
  ];
}

describe('createRelatedFilesProvider', () => {
  it('returns related files for seeds in history', async () => {
    const provider = createRelatedFilesProvider(() => ({
      history: historyWithToolCall('src/foo.ts'),
      cwd: dir,
    }));
    const related = await provider();
    const paths = related.map((r) => r.path);
    expect(paths).toContain('src/foo.test.ts');
    expect(paths).toContain('src/bar.ts');
  });

  it('returns empty when no seed files are in history', async () => {
    const provider = createRelatedFilesProvider(() => ({
      history: [{ role: 'user', content: 'hello' }],
      cwd: dir,
    }));
    expect(await provider()).toHaveLength(0);
  });

  it('skips seeds outside the cwd', async () => {
    const provider = createRelatedFilesProvider(() => ({
      history: historyWithToolCall('/etc/passwd'),
      cwd: dir,
    }));
    expect(await provider()).toHaveLength(0);
  });

  it('includes content for related files that exist', async () => {
    const provider = createRelatedFilesProvider(() => ({
      history: historyWithToolCall('src/foo.ts'),
      cwd: dir,
    }));
    const related = await provider();
    const bar = related.find((r) => r.path === 'src/bar.ts');
    expect(bar?.content).toContain('export const x = 1');
  });
});
