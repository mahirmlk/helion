import { describe, expect, it } from 'vitest';
import { osc52 } from '../src/lib/clipboard.js';

describe('osc52', () => {
  it('encodes text as base64 in an OSC 52 sequence', () => {
    const seq = osc52('hello');
    expect(seq.startsWith('\u001b]52;c;')).toBe(true);
    expect(seq.endsWith('\u0007')).toBe(true);
    expect(Buffer.from(seq.slice('\u001b]52;c;'.length, -1), 'base64').toString('utf8')).toBe(
      'hello',
    );
  });
});
