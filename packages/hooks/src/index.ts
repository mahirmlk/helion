import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { policyFromEnv } from '@helion/security/policy';
import { type SandboxPlan, pathDirectories, planSandbox, sanitizeChildEnv } from '@helion/shell';

export type HookConfig = {
  'pre-tool-call'?: string;
  'post-tool-call'?: string;
  'pre-edit'?: string;
  'post-edit'?: string;
};

export type HookEvent = {
  type: 'pre-tool-call' | 'post-tool-call' | 'pre-edit' | 'post-edit';
  tool: string;
  args: unknown;
  output?: string;
  cwd: string;
};

export type HookResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type HookRunnerOptions = {
  timeoutMs?: number;
  maxOutputBytes?: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 100_000;

// Values are passed to the child as environment variables and expanded by the
// shell as data — never interpolated into the command string. A JSON-encoded
// args value containing `$(rm -rf ~)` is therefore inert.
function hookEnv(event: HookEvent): Record<string, string> {
  const args = JSON.stringify(event.args);
  const output = JSON.stringify(event.output ?? '');
  return {
    TOOL: event.tool,
    ARGS: args,
    CWD: event.cwd,
    OUTPUT: output,
    HELION_TOOL: event.tool,
    HELION_ARGS: args,
    HELION_CWD: event.cwd,
    HELION_OUTPUT: output,
  };
}

export class HookRunner {
  private readonly hooks: HookConfig;
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;

  constructor(hooks: HookConfig = {}, options: HookRunnerOptions = {}) {
    this.hooks = hooks;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  }

  has(event: HookEvent['type']): boolean {
    return typeof this.hooks[event] === 'string' && (this.hooks[event] as string).length > 0;
  }

  async run(event: HookEvent, signal?: AbortSignal): Promise<HookResult> {
    const cmd = this.hooks[event.type];
    if (!cmd) return { exitCode: 0, stdout: '', stderr: '' };
    if (signal?.aborted) {
      return { exitCode: -1, stdout: '', stderr: '[hook aborted before start]\n' };
    }
    return runShell(cmd, event.cwd, hookEnv(event), this.timeoutMs, this.maxOutputBytes, signal);
  }
}

function runShell(
  cmd: string,
  cwd: string,
  env: Record<string, string>,
  timeoutMs: number,
  maxOutputBytes: number,
  signal?: AbortSignal,
): Promise<HookResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const shellCmd = isWin ? translateToCmdTokens(cmd) : cmd;
    // Hook commands come from project config, which the agent may be able to
    // influence. They run inside the same OS sandbox as every other shell
    // command, and a hook that cannot be sandboxed does not run.
    let sandbox: SandboxPlan;
    try {
      sandbox = planSandbox({
        policy: policyFromEnv(),
        root: path.resolve(cwd),
        command: shellCmd,
        toolPaths: pathDirectories(),
      });
    } catch (err) {
      resolve({
        exitCode: -1,
        stdout: '',
        stderr: `[hook refused] ${err instanceof Error ? err.message : String(err)}\n`,
      });
      return;
    }
    // Hook commands come from project config; strip secret-shaped env vars
    // the way the bash tool does, then layer the HOOK_* data variables on top.
    const childEnv = {
      ...sanitizeChildEnv(process.env as Record<string, string | undefined>),
      ...env,
    } as Record<string, string>;
    const child = spawn(sandbox.command, sandbox.args, {
      cwd,
      env: childEnv,
      windowsHide: true,
      detached: !isWin,
    });

    let stdout = '';
    let stderr = '';
    const capBytes = { stdout: 0, stderr: 0 };
    const onData = (which: 'stdout' | 'stderr') => {
      return (d: Buffer): void => {
        const used = capBytes[which];
        if (used >= maxOutputBytes) return;
        const slice = d.length <= maxOutputBytes - used ? d : d.subarray(0, maxOutputBytes - used);
        capBytes[which] += slice.length;
        if (which === 'stdout') stdout += slice.toString('utf8');
        else stderr += slice.toString('utf8');
      };
    };
    child.stdout.on('data', onData('stdout'));
    child.stderr.on('data', onData('stderr'));

    let settled = false;
    const onAbort = (): void => {
      killProcessTree(child, isWin);
      settle({
        exitCode: -1,
        stdout,
        stderr: `${stderr}[hook aborted]\n`,
      });
    };
    const settle = (result: HookResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const killer = setTimeout(() => {
      // On timeout we cannot wait for 'close': a grandchild holding our stdout
      // (e.g. ping) would keep the stream open. Kill the tree and resolve now.
      killProcessTree(child, isWin);
      settle({
        exitCode: -1,
        stdout,
        stderr: `${stderr}[hook timed out after ${timeoutMs}ms]\n`,
      });
    }, timeoutMs);
    killer.unref?.();

    child.on('close', (code) => settle({ exitCode: code ?? -1, stdout, stderr }));
    child.on('error', (err) =>
      settle({ exitCode: -1, stdout, stderr: `${stderr}\n${err.message}` }),
    );
  });
}

function killProcessTree(child: ReturnType<typeof spawn>, isWin: boolean): void {
  if (child.pid === undefined) return;
  try {
    if (isWin) {
      // taskkill /T /F must run while the tree is alive; killing cmd.exe first
      // would orphan grandchildren (which keep our stdout open and delay
      // 'close'). It is a no-op if the pid is already gone.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.kill('SIGKILL');
    } else {
      // POSIX: kill the whole process group (spawned detached above).
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {}
}

// cmd.exe expands `%VAR%`, not `$VAR`. Translate the token *names* (never the
// values) so `$ARGS` works the same as on POSIX. cmd expansion of the env
// value is literal data — no injection.
function translateToCmdTokens(cmd: string): string {
  return cmd
    .replace(/\$TOOL\b/g, '%TOOL%')
    .replace(/\$ARGS\b/g, '%ARGS%')
    .replace(/\$CWD\b/g, '%CWD%')
    .replace(/\$OUTPUT\b/g, '%OUTPUT%');
}
