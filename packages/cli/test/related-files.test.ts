import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('excludes sensitive and gitignored files from related context', async () => {
    await fsp.writeFile(path.join(dir, '.gitignore'), 'src/ignored.ts\n', 'utf8');
    await fsp.writeFile(path.join(dir, 'src', 'credential.secret'), 'TOP_SECRET_VALUE', 'utf8');
    await fsp.writeFile(path.join(dir, 'src', 'ignored.ts'), 'IGNORED_VALUE', 'utf8');
    await fsp.writeFile(
      path.join(dir, 'src', 'foo.ts'),
      "import './credential.secret';\nimport './ignored';\nexport const a = 1;\n",
      'utf8',
    );
    const provider = createRelatedFilesProvider(() => ({
      history: historyWithToolCall('src/foo.ts'),
      cwd: dir,
    }));

    const related = await provider();
    const paths = related.map((file) => file.path);
    const contents = related.map((file) => file.content ?? '').join('\n');
    expect(paths).not.toContain('src/credential.secret');
    expect(paths).not.toContain('src/ignored.ts');
    expect(contents).not.toContain('TOP_SECRET_VALUE');
    expect(contents).not.toContain('IGNORED_VALUE');
  });

  it('does not read a related file that is hard-linked outside the workspace', async () => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-related-hardlink-'));
    const outsideFile = path.join(outside, 'secret.ts');
    const relatedFile = path.join(dir, 'src', 'bar.ts');
    await fsp.writeFile(outsideFile, 'OUTSIDE_SECRET_VALUE', 'utf8');
    try {
      await fsp.rm(relatedFile);
      await fsp.link(outsideFile, relatedFile);
      const provider = createRelatedFilesProvider(() => ({
        history: historyWithToolCall('src/foo.ts'),
        cwd: dir,
      }));

      const related = await provider();
      expect(related.find((file) => file.path === 'src/bar.ts')?.content).toBeNull();
      expect(related.map((file) => file.content ?? '').join('\\n')).not.toContain(
        'OUTSIDE_SECRET_VALUE',
      );
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  it('does not read a related path replaced with a hard link during open', async () => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-related-race-'));
    const outsideFile = path.join(outside, 'secret.ts');
    await fsp.writeFile(outsideFile, 'OUTSIDE_SECRET_VALUE', 'utf8');
    const originalOpen = fsp.open.bind(fsp);
    let replaced = false;
    const openSpy = vi.spyOn(fsp, 'open').mockImplementation(async (file, flags) => {
      if (!replaced) {
        replaced = true;
        const target = path.resolve(String(file));
        await fsp.unlink(target);
        await fsp.link(outsideFile, target);
      }
      return originalOpen(file, flags);
    });
    try {
      const provider = createRelatedFilesProvider(() => ({
        history: historyWithToolCall('src/foo.ts'),
        cwd: dir,
      }));
      const related = await provider();
      expect(replaced).toBe(true);
      expect(related.map((file) => file.content ?? '').join('\n')).not.toContain(
        'OUTSIDE_SECRET_VALUE',
      );
    } finally {
      openSpy.mockRestore();
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')(
    'does not read a related path if it is replaced with an outside symlink',
    async () => {
      const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-related-outside-'));
      const outsideFile = path.join(outside, 'bar.ts');
      await fsp.writeFile(outsideFile, 'OUTSIDE_SECRET_VALUE', 'utf8');
      const provider = createRelatedFilesProvider(() => ({
        history: historyWithToolCall('src/foo.ts'),
        cwd: dir,
      }));
      try {
        await provider();
        await fsp.rm(path.join(dir, 'src', 'bar.ts'));
        await fsp.symlink(outsideFile, path.join(dir, 'src', 'bar.ts'));

        const related = await provider();
        expect(related.find((file) => file.path === 'src/bar.ts')?.content).toBeNull();
        expect(related.map((file) => file.content ?? '').join('\n')).not.toContain(
          'OUTSIDE_SECRET_VALUE',
        );
      } finally {
        await fsp.rm(outside, { recursive: true, force: true });
      }
    },
  );
});
