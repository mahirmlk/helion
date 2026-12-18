import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderSummary, summarizeProject, writeAgentsMd } from '../src/commands/init.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-init-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('summarizeProject', () => {
  it('detects TypeScript files and tooling', async () => {
    await fsp.writeFile(path.join(tmp, 'index.ts'), 'export const x = 1;', 'utf8');
    await fsp.writeFile(path.join(tmp, 'package.json'), '{}', 'utf8');
    await fsp.mkdir(path.join(tmp, 'src'), { recursive: true });
    await fsp.writeFile(path.join(tmp, 'src', 'lib.ts'), 'export const y = 2;', 'utf8');
    const summary = await summarizeProject(tmp);
    expect(summary.languages.TypeScript).toBeGreaterThan(0);
    expect(summary.tooling).toContain('package.json');
    expect(summary.topLevelDirs).toContain('src');
  });

  it('skips node_modules and .git directories', async () => {
    await fsp.mkdir(path.join(tmp, 'node_modules', 'foo'), { recursive: true });
    await fsp.writeFile(path.join(tmp, 'node_modules', 'foo', 'x.ts'), '', 'utf8');
    await fsp.mkdir(path.join(tmp, '.git'), { recursive: true });
    const summary = await summarizeProject(tmp);
    expect(summary.topLevelDirs).not.toContain('node_modules');
    expect(summary.topLevelDirs).not.toContain('.git');
  });
});

describe('renderSummary', () => {
  it('produces a markdown block with all sections', () => {
    const out = renderSummary({
      rootPath: '/tmp/proj',
      totalFiles: 5,
      topLevelDirs: ['src', 'tests'],
      languages: { TypeScript: 3, Python: 2 },
      tooling: ['package.json', 'tsconfig.json'],
      recentCommits: '',
    });
    expect(out).toContain('# proj');
    expect(out).toContain('TypeScript: 3');
    expect(out).toContain('package.json');
    expect(out).toContain('src');
  });
});

describe('writeAgentsMd', () => {
  it('writes the file to .helion/AGENTS.md', async () => {
    const file = await writeAgentsMd(tmp, '# my project\n\nbody');
    expect(file).toBe(path.join(tmp, '.helion', 'AGENTS.md'));
    const content = await fsp.readFile(file, 'utf8');
    expect(content).toContain('# my project');
  });
});
