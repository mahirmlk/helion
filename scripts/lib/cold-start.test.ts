import { describe, expect, it } from 'vitest';
import { parseRunCount, requireSuccessfulExit } from './cold-start.mjs';
import { parsePositiveSafeInteger } from './numeric-args.mjs';

describe('cold-start benchmark validation', () => {
  it.each(['0', '-1', '1.5', '3runs', 'NaN', '9007199254740992'])(
    'rejects invalid run count %s',
    (value) => {
      expect(() => parseRunCount(value)).toThrow('--runs must be a positive safe integer');
    },
  );

  it('accepts a positive integer run count', () => {
    expect(parseRunCount('9')).toBe(9);
  });

  it('rejects fractional and malformed repo-map benchmark inputs', () => {
    expect(() => parsePositiveSafeInteger('1.5', '--runs')).toThrow(
      '--runs must be a positive safe integer',
    );
    expect(() => parsePositiveSafeInteger('10000files', '--files')).toThrow(
      '--files must be a positive safe integer',
    );
    expect(parsePositiveSafeInteger('10000', '--files')).toBe(10_000);
  });

  it('accepts successful commands only', () => {
    expect(() => requireSuccessfulExit('--version', { status: 0, signal: null })).not.toThrow();
    expect(() => requireSuccessfulExit('--version', { status: 1, signal: null })).toThrow(
      'command "--version" exited with status 1',
    );
    expect(() => requireSuccessfulExit('--version', { status: null, signal: 'SIGTERM' })).toThrow(
      'command "--version" terminated by signal SIGTERM',
    );
    expect(() =>
      requireSuccessfulExit('--version', {
        status: null,
        signal: null,
        error: new Error('ENOENT'),
      }),
    ).toThrow('spawn failed for "--version": ENOENT');
  });
});
