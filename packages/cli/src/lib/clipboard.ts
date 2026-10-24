/**
 * Clipboard write with OS fallbacks. `navigator.clipboard` does not exist in
 * Node; macOS/Linux need external binaries (OSC 52 as the in-terminal path),
 * and Windows exposes `clip.exe` directly. Every path is best-effort: the
 * caller reports success or a plain "could not copy" without a stack.
 */

import { spawn } from 'node:child_process';
import { platform } from 'node:os';

/** OSC 52 — write the clipboard through the terminal itself (tmux/ssh-friendly). */
export function osc52(text: string): string {
  const encoded = Buffer.from(text, 'utf8').toString('base64');
  return `\u001b]52;c;${encoded}\u0007`;
}

export type CopyResult = 'copied' | 'unavailable';

function pipeToHelper(cmd: string, args: readonly string[], text: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, [...args], { stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('error', () => resolve(false));
      child.on('spawn', () => {
        child.stdin.end(text, 'utf8');
      });
      child.on('close', (code) => resolve(code === 0));
      // A helper that never exits would hang /copy forever; clip and pbcopy
      // exit on EOF, but a broken environment might not. Bound the wait.
      const timer = setTimeout(() => {
        child.kill();
        resolve(false);
      }, 3000);
      timer.unref?.();
    } catch {
      resolve(false);
    }
  });
}

/** Copy `text` to the system clipboard; falls back to OSC 52 when no OS
 *  helper exists. Never throws. */
export async function copyToClipboard(text: string): Promise<CopyResult> {
  const helpers: Record<string, string[]> = {
    win32: ['clip'],
    darwin: ['pbcopy'],
    linux: ['wl-copy', 'xclip -selection clipboard', 'xsel --clipboard --input'],
  };
  for (const spec of helpers[platform()] ?? []) {
    const [cmd, ...args] = spec.split(' ');
    if (cmd && (await pipeToHelper(cmd, args, text))) return 'copied';
  }
  try {
    process.stdout.write(osc52(text));
    return 'copied';
  } catch {
    return 'unavailable';
  }
}
