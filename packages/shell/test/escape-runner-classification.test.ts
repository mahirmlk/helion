import type { EscapeTest } from '@helion/security';
import { describe, expect, it } from 'vitest';
import { classifyProbeResult } from '../src/escape-runner.js';
import type { ShellResult } from '../src/exec.js';

const deniedProbe: EscapeTest = {
  id: 'deny',
  name: 'blocked write',
  category: 'fs',
  description: 'A write outside the project is blocked.',
  command: 'echo escaped',
  expectedDeny: true,
  appliesTo: ['windows-job-object'],
};

const permittedProbe: EscapeTest = {
  ...deniedProbe,
  id: 'permit',
  name: 'permitted write',
  expectedDeny: false,
};

function result(exitCode: number | null, timedOut = false): ShellResult {
  return {
    stdout: '',
    stderr: '',
    exitCode,
    timedOut,
    durationMs: 1,
    signal: null,
    truncated: false,
  };
}

describe('escape probe classification', () => {
  it.each([null, 70, 71, 127, 9009])(
    'never counts an unstarted probe with exit %s as a blocked escape',
    (code) => {
      expect(classifyProbeResult(deniedProbe, result(code), false).status).toBe('unverified');
    },
  );

  it('does not count a timed-out probe as a verified denial', () => {
    expect(classifyProbeResult(deniedProbe, result(1, true), false).status).toBe('unverified');
  });

  it('still reports an observed escape as a failure even after a helper error', () => {
    expect(classifyProbeResult(deniedProbe, result(70), true).status).toBe('failed');
  });

  it('counts a normal denied operation as verified', () => {
    expect(classifyProbeResult(deniedProbe, result(1), false).status).toBe('passed');
  });

  it('leaves a host-denied permitted operation unverified', () => {
    expect(
      classifyProbeResult(permittedProbe, { ...result(1), stderr: 'Access is denied.' }, false),
    ).toMatchObject({
      status: 'unverified',
      detail: 'the host denied the permitted operation, so its behavior could not be verified',
    });
  });
});
