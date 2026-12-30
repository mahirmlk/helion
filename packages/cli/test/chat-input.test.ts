import { PassThrough } from 'node:stream';
import { expect, it } from 'vitest';
import { openChatInput } from '../src/lib/chat-input.js';

it('keeps Windows Bun in raw mode until the input handle closes', async () => {
  const changes: boolean[] = [];
  const raw = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode(value: boolean) {
      if (!value && !this.closed) throw new Error('still reading');
      this.isRaw = value;
      changes.push(value);
      return this;
    },
  });
  const input = openChatInput(raw, true);
  input.stream.setRawMode(true);
  input.stream.setRawMode(false);
  raw.write('a');
  expect(input.stream.read().toString()).toBe('a');
  expect(changes).toEqual([true]);
  await input.close();
  expect(changes).toEqual([true, false]);
});

it('leaves standard input management to Ink on other runtimes', async () => {
  const input = openChatInput(process.stdin, false);
  expect(input.stream).toBe(process.stdin);
  await input.close();
});
