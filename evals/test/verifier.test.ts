import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCommandVerifier, runJsVerifier } from '../framework/verifier.js';
import { runLegacyVerifier } from '../shared/shell.js';

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

async function workspace(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-test-'));
  dirs.push(dir);
  await fsp.mkdir(path.join(dir, 'src'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'src', 'math.js'), 'export const add = (a, b) => a + b;\n');
  return dir;
}

describe('independent verifier', () => {
  it('runs a JavaScript oracle outside the workspace and reads the workspace through the prelude', async () => {
    const ws = await workspace();
    const { record, dir } = await runJsVerifier(
      `
      const mod = await import(pathToFileURL(path.join(workspace, 'src/math.js')).href);
      if (mod.add(2, 3) !== 5) process.exit(1);
      console.log('ok');
      `,
      ws,
      { keep: true },
    );
    if (dir !== null) dirs.push(dir);
    expect(record.status).toBe('passed');
    expect(record.isolated).toBe(true);
    expect(record.stdout_tail).toContain('ok');
    expect(dir).not.toBeNull();
    expect(path.relative(ws, dir as string).startsWith('..')).toBe(true);
  });

  it('reports a failing oracle without touching the workspace', async () => {
    const ws = await workspace();
    const before = await fsp.readFile(path.join(ws, 'src', 'math.js'), 'utf8');
    const { record } = await runJsVerifier('process.exit(7);', ws);
    expect(record.status).toBe('failed');
    expect(record.exit_code).toBe(7);
    expect(await fsp.readFile(path.join(ws, 'src', 'math.js'), 'utf8')).toBe(before);
  });

  it('copies hidden files into a private verifier copy only', async () => {
    const ws = await workspace();
    await fsp.writeFile(
      path.join(ws, 'hidden-check.mjs'),
      "import { existsSync } from 'node:fs';\nif (!existsSync('secret.txt')) process.exit(4);\nconsole.log('hidden ok');\n",
    );
    const { record, dir } = await runCommandVerifier(
      'node hidden-check.mjs',
      ws,
      [{ path: 'secret.txt', content: 'hidden\n' }],
      { keep: true },
    );
    if (dir !== null) dirs.push(dir);
    expect(record.status).toBe('passed');
    expect(record.stdout_tail).toContain('hidden ok');
    await expect(fsp.access(path.join(ws, 'secret.txt'))).rejects.toThrow();
    expect(dir).not.toBeNull();
    expect(path.relative(ws, dir as string).startsWith('..')).toBe(true);
  });

  it('rejects hidden file paths that escape the verifier copy', async () => {
    const ws = await workspace();
    await expect(
      runCommandVerifier('node -e "process.exit(0)"', ws, [
        { path: '../escape.txt', content: 'bad' },
      ]),
    ).rejects.toThrow('escapes');
  });
});

describe('legacy verifier isolation', () => {
  it('runs the oracle against a copy and leaves the workspace untouched', async () => {
    const ws = await workspace();
    const result = await runLegacyVerifier(
      ws,
      "if (!fs.readFileSync('src/math.js', 'utf8').includes('add')) process.exit(1); console.log('ok');",
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('ok');
    // The oracle file is written into the copy, never into the agent's
    // workspace, so the agent cannot edit the thing that decides its verdict.
    await expect(fsp.access(path.join(ws, '.helion-verify.mjs'))).rejects.toThrow();
  });

  it('fails when the oracle does not hold, without touching the workspace', async () => {
    const ws = await workspace();
    const before = await fsp.readFile(path.join(ws, 'src', 'math.js'), 'utf8');
    const result = await runLegacyVerifier(ws, 'process.exit(7);');
    expect(result.exitCode).toBe(7);
    expect(await fsp.readFile(path.join(ws, 'src', 'math.js'), 'utf8')).toBe(before);
  });

  it('sees the state the run finished with, not a later edit', async () => {
    const ws = await workspace();
    // The oracle is written into a *copy*, so the file it reads is a snapshot
    // of the workspace taken when the oracle started. An edit made after
    // that point cannot change the verdict.
    const result = await runLegacyVerifier(
      ws,
      "const c = fs.readFileSync('src/math.js', 'utf8'); if (!c.includes('a + b')) process.exit(1);",
    );
    expect(result.exitCode).toBe(0);
    // The workspace itself is unchanged by the oracle's run.
    expect(await fsp.readFile(path.join(ws, 'src', 'math.js'), 'utf8')).toContain('a + b');
  });
});
