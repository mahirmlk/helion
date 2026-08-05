import { spawn } from 'node:child_process';
import process from 'node:process';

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

export class HookRunner {
  private readonly hooks: HookConfig;

  constructor(hooks: HookConfig = {}) {
    this.hooks = hooks;
  }

  has(event: HookEvent['type']): boolean {
    return typeof this.hooks[event] === 'string' && (this.hooks[event] as string).length > 0;
  }

  async run(event: HookEvent): Promise<HookResult> {
    const cmd = this.hooks[event.type];
    if (!cmd) return { exitCode: 0, stdout: '', stderr: '' };
    const interpolated = this.interpolate(cmd, event);
    return runShell(interpolated, event.cwd);
  }

  private interpolate(cmd: string, event: HookEvent): string {
    const args = JSON.stringify(event.args);
    return cmd
      .replace(/\$TOOL\b/g, event.tool)
      .replace(/\$ARGS\b/g, args)
      .replace(/\$CWD\b/g, event.cwd)
      .replace(/\$OUTPUT\b/g, JSON.stringify(event.output ?? ''));
  }
}

function runShell(cmd: string, cwd: string): Promise<HookResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', cmd], { cwd, windowsHide: true })
      : spawn('/bin/sh', ['-c', cmd], { cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ exitCode: code ?? -1, stdout, stderr });
    });
    child.on('error', (err) => {
      resolve({ exitCode: -1, stdout: '', stderr: err.message });
    });
  });
}
