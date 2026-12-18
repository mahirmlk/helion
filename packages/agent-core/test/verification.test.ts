import { describe, expect, it } from 'vitest';
import {
  type VerificationCheck,
  classifyVerification,
  describeVerification,
  isVerificationResult,
  isVerified,
} from '../src/verification.js';

function check(
  name: string,
  status: VerificationCheck['status'],
  durationMs = 10,
): VerificationCheck {
  return { name, command: `run ${name}`, status, durationMs, summary: `${name} ${status}` };
}

describe('classifyVerification', () => {
  it('says nothing was checked when there was nothing to check', () => {
    expect(classifyVerification([])).toBe('tests_not_run');
  });

  it('is verified when every check that ran passed', () => {
    expect(classifyVerification([check('typecheck', 'passed'), check('test', 'passed')])).toBe(
      'verified_success',
    );
  });

  it('is not verified when a check that ran failed', () => {
    expect(classifyVerification([check('typecheck', 'passed'), check('test', 'failed')])).toBe(
      'partial',
    );
    expect(classifyVerification([check('test', 'failed')])).toBe('tests_failed');
  });

  it('distinguishes an environment that could not answer from a failure', () => {
    // A missing toolchain is not a failing test. Repairing the change
    // will not change it.
    expect(classifyVerification([check('test', 'blocked')])).toBe('environment_blocked');
    expect(classifyVerification([check('test', 'skipped')])).toBe('tests_not_run');
  });

  it('never reports verified success when a planned check was blocked', () => {
    expect(classifyVerification([check('typecheck', 'passed'), check('test', 'blocked')])).toBe(
      'environment_blocked',
    );
  });

  it('does not let a skipped check make a passing run partial', () => {
    // The check was not applicable; it says nothing about the change.
    expect(classifyVerification([check('typecheck', 'passed'), check('test', 'skipped')])).toBe(
      'verified_success',
    );
  });

  it('does not let a blocked check hide a failure', () => {
    expect(classifyVerification([check('test', 'failed'), check('lint', 'blocked')])).toBe(
      'tests_failed',
    );
    expect(
      classifyVerification([
        check('typecheck', 'passed'),
        check('test', 'failed'),
        check('lint', 'blocked'),
      ]),
    ).toBe('partial');
  });
});

describe('describeVerification', () => {
  it('says what the checks showed', () => {
    const result = {
      status: 'verified_success' as const,
      checks: [check('typecheck', 'passed'), check('test', 'passed')],
      startedAt: 0,
      finishedAt: 1,
    };
    expect(describeVerification(result)).toContain('verified');
    expect(isVerified(result)).toBe(true);
  });

  it('does not call an unverified run verified', () => {
    const result = {
      status: 'tests_not_run' as const,
      checks: [],
      startedAt: 0,
      finishedAt: 1,
    };
    expect(describeVerification(result)).toContain('not verified');
    expect(isVerified(result)).toBe(false);
  });
});

describe('isVerificationResult', () => {
  it('recognises a verification result', () => {
    expect(
      isVerificationResult({
        status: 'verified_success',
        checks: [check('typecheck', 'passed')],
        startedAt: 0,
        finishedAt: 1,
      }),
    ).toBe(true);
  });

  it('rejects a success status that contradicts a blocked check', () => {
    expect(
      isVerificationResult({
        status: 'verified_success',
        checks: [check('typecheck', 'passed'), check('test', 'blocked')],
        startedAt: 0,
        finishedAt: 1,
      }),
    ).toBe(false);
  });

  it('does not recognise anything else', () => {
    expect(isVerificationResult(null)).toBe(false);
    expect(isVerificationResult('verified_success')).toBe(false);
    expect(isVerificationResult({ status: 'verified_success' })).toBe(false);
    // A status that is not one of the five is not a verification result.
    expect(
      isVerificationResult({ status: 'all_good', checks: [], startedAt: 0, finishedAt: 1 }),
    ).toBe(false);
  });

  it('rejects a check that is missing its fields', () => {
    expect(
      isVerificationResult({
        status: 'verified_success',
        checks: [{ name: 'test' }],
        startedAt: 0,
        finishedAt: 1,
      }),
    ).toBe(false);
  });
});
