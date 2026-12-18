import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function runNodeScript(
  scriptPath: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: path.dirname(scriptPath),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => resolve({ exitCode: code ?? -1, stdout, stderr }));
  });
}

export type LegacyVerifierResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export async function removeTempDirectory(dir: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fsp.rm(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (
        attempt >= 5 ||
        typeof err !== 'object' ||
        err === null ||
        !('code' in err) ||
        err.code !== 'EBUSY'
      ) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

/**
 * Run a legacy `verify_js` oracle against a copy of the workspace, outside it.
 *
 * The legacy suites wrote the oracle into the agent's own workspace
 * (`.helion-verify.mjs`) and ran it there. That put the oracle inside the
 * directory the agent can write to, so the agent could have edited the file
 * that decides whether it passed.
 *
 * The oracle is now written into its own temporary directory and the
 * workspace is *copied* into that directory. The agent's workspace is never
 * modified, and the copy the oracle sees is a snapshot taken after the agent
 * finished. The oracle keeps using relative paths (`src/lib.ts`), which
 * resolve against the copy's working directory exactly as before.
 *
 * The oracle file itself is written *inside* the copy so that a relative
 * `import('./src/math.ts')` resolves against the copy rather than the
 * temporary root, and the `tsx` loader is passed through so a case whose
 * fixture is TypeScript still imports.
 */
export async function runLegacyVerifier(
  workspace: string,
  verifyJs: string,
): Promise<LegacyVerifierResult> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-verify-'));
  const copy = path.join(dir, 'workspace');
  try {
    await fsp.cp(workspace, copy, { recursive: true, force: true, errorOnExist: false });
    const verifyFile = path.join(copy, '.helion-verify.mjs');
    const prelude = "import fs from 'node:fs';\nimport path from 'node:path';\n";
    await fsp.writeFile(verifyFile, `${prelude}${verifyJs}\n`, 'utf8');
    return await runNodeScriptIn(verifyFile, copy);
  } finally {
    await removeTempDirectory(dir);
  }
}

/**
 * Run a Node script with an explicit working directory.
 *
 * `tsx` is loaded when it is resolvable so a fixture written in TypeScript
 * can be imported by the oracle, matching how the suites ran before the
 * oracle was moved out of the workspace. The loader is resolved to an
 * absolute path because the oracle runs in a temporary directory that has no
 * `node_modules` of its own.
 */
export function runNodeScriptIn(scriptPath: string, cwd: string): Promise<LegacyVerifierResult> {
  return new Promise((resolve) => {
    const loader = tsxLoader();
    const args = loader ? ['--import', loader, scriptPath] : [scriptPath];
    // Evals are often launched with Bun, but the independent verifier relies
    // on Node's module loader and the `tsx` import hook. Resolve Node from PATH
    // in that case instead of invoking Bun with Node-only CLI flags.
    const runtime = typeof Bun === 'undefined' ? process.execPath : 'node';
    const child = spawn(runtime, args, {
      cwd,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => resolve({ exitCode: code ?? -1, stdout, stderr }));
  });
}

let tsxResolved: string | null | undefined;

/**
 * The absolute path of the `tsx` loader entry point, or null when it cannot
 * be resolved.
 */
function tsxLoader(): string | null {
  if (tsxResolved !== undefined) return tsxResolved;
  try {
    const require = createRequire(import.meta.url);
    // `tsx` exposes the loader as its package entry; resolving it to a file
    // URL keeps the path absolute and importable from any working directory.
    tsxResolved = pathToFileURL(require.resolve('tsx')).href;
  } catch {
    tsxResolved = null;
  }
  return tsxResolved;
}
