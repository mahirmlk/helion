import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { printCompletion } from '../src/lib/completion.js';

function captureStdout(fn: () => void): string {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      cb();
    },
  });
  const orig = process.stdout.write.bind(process.stdout);
  (process.stdout as { write: typeof process.stdout.write }).write = ((
    s: string | Uint8Array,
  ): boolean => {
    stream.write(typeof s === 'string' ? Buffer.from(s) : Buffer.from(s));
    return true;
  }) as typeof process.stdout.write;
  try {
    fn();
  } finally {
    (process.stdout as { write: typeof process.stdout.write }).write = orig;
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('printCompletion', () => {
  it('emits a bash script for bash', () => {
    const out = captureStdout(() => printCompletion('bash'));
    expect(out).toContain('_helion_completion');
    expect(out).toContain('helion');
  });
  it('emits a zsh script for zsh', () => {
    const out = captureStdout(() => printCompletion('zsh'));
    expect(out).toContain('#compdef');
  });
  it('emits a fish script for fish', () => {
    const out = captureStdout(() => printCompletion('fish'));
    expect(out).toContain('complete -c helion');
  });
  it('emits a powershell script for powershell', () => {
    const out = captureStdout(() => printCompletion('powershell'));
    expect(out).toContain('Register-ArgumentCompleter');
  });
});
