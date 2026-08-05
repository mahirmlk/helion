import { describe, expect, it } from 'vitest';
import { HookRunner } from '../src/index.js';

describe('HookRunner', () => {
  it('runs a simple post-edit hook with placeholders', async () => {
    const runner = new HookRunner({ 'post-edit': 'echo $TOOL on $CWD' });
    const result = await runner.run({
      type: 'post-edit',
      tool: 'edit',
      args: { path: 'a.txt' },
      cwd: process.cwd(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toMatch(/edit on/);
  });

  it('returns zero exit when no hook is configured', async () => {
    const runner = new HookRunner({});
    const result = await runner.run({
      type: 'pre-tool-call',
      tool: 'read',
      args: {},
      cwd: process.cwd(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('reports non-zero exit when the hook command fails', async () => {
    const runner = new HookRunner({ 'pre-tool-call': 'exit 7' });
    const result = await runner.run({
      type: 'pre-tool-call',
      tool: 'x',
      args: {},
      cwd: process.cwd(),
    });
    expect(result.exitCode).not.toBe(0);
  });
});
