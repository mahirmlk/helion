// Post-edit verification: what was actually checked, and what it showed.
//
// Reaching the end of the agent loop is not evidence that a change works.
// The model can stop after editing a file, say it is done, and be wrong —
// or right, and no one has checked. A verification record says which
// commands ran, what each of them reported, and what the whole thing
// amounts to.

/**
 * The outcome of one check.
 *
 * `skipped` is a check that was not applicable — a documentation-only
 * change does not need the test suite. `blocked` is a check that could not
 * run: the toolchain is missing, the dependencies are not installed, the
 * environment cannot answer. That is a different thing from a check that
 * ran and failed, and the difference decides whether the agent can repair
 * the change.
 */
export type VerificationCheckStatus = 'passed' | 'failed' | 'skipped' | 'blocked';

export type VerificationCheck = {
  /** What was checked, e.g. `typecheck`. */
  name: string;
  /** The command that was run. */
  command: string;
  status: VerificationCheckStatus;
  /** The command's exit code, when it ran. */
  exitCode?: number;
  /** How long the check took. */
  durationMs: number;
  /** A short line about the outcome, for the model and the UI. */
  summary: string;
};

/**
 * What a set of checks amounts to.
 *
 * - `verified_success` — at least one check ran, all checks that ran
 *   passed, and no planned check was blocked. Skipped checks are not
 *   applicable and do not prevent success.
 * - `partial` — some checks passed and some failed. The change may be
 *   right, but something in the project disagrees.
 * - `tests_failed` — a check that ran failed.
 * - `tests_not_run` — nothing was checked. The agent finished without
 *   verifying anything.
 * - `environment_blocked` — no check failed, but at least one could not
 *   run: no toolchain, no dependencies, or an environment that cannot
 *   answer. The result is unverified.
 */
export type VerificationStatus =
  | 'verified_success'
  | 'partial'
  | 'tests_failed'
  | 'tests_not_run'
  | 'environment_blocked';

export type VerificationResult = {
  status: VerificationStatus;
  checks: VerificationCheck[];
  startedAt: number;
  finishedAt: number;
};

/**
 * What a set of checks amounts to.
 *
 * The states are exclusive, and they are chosen so that a reader can tell
 * the difference between "the change is wrong" and "nobody could find
 * out".
 */
export function classifyVerification(checks: readonly VerificationCheck[]): VerificationStatus {
  if (checks.length === 0) return 'tests_not_run';
  const ran = checks.filter((c) => c.status === 'passed' || c.status === 'failed');
  if (ran.length === 0) {
    // Nothing ran. Either everything was skipped, or everything was
    // blocked — and a blocked environment is not the same as a check that
    // was not needed.
    return checks.some((c) => c.status === 'blocked') ? 'environment_blocked' : 'tests_not_run';
  }
  const failed = ran.filter((c) => c.status === 'failed');
  const passed = ran.filter((c) => c.status === 'passed');
  if (failed.length > 0) return passed.length > 0 ? 'partial' : 'tests_failed';
  if (checks.some((c) => c.status === 'blocked')) return 'environment_blocked';
  // Everything that ran passed. A check that was skipped does not make
  // the result partial: it was not applicable.
  return 'verified_success';
}

/** Whether a result says the change was verified. */
export function isVerified(result: VerificationResult | undefined): boolean {
  return result?.status === 'verified_success';
}

/**
 * Whether a value is a verification result.
 *
 * The `verify` tool produces one; the agent uses this to recognise it and
 * emit the matching event.
 */
export function isVerificationResult(value: unknown): value is VerificationResult {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<VerificationResult>;
  if (typeof candidate.status !== 'string') return false;
  if (!Array.isArray(candidate.checks)) return false;
  if (!candidate.checks.every(isVerificationCheck)) return false;
  return (
    typeof candidate.startedAt === 'number' &&
    typeof candidate.finishedAt === 'number' &&
    isVerificationStatus(candidate.status) &&
    classifyVerification(candidate.checks) === candidate.status
  );
}

function isVerificationCheck(value: unknown): value is VerificationCheck {
  if (typeof value !== 'object' || value === null) return false;
  const check = value as Partial<VerificationCheck>;
  return (
    typeof check.name === 'string' &&
    typeof check.command === 'string' &&
    (check.status === 'passed' ||
      check.status === 'failed' ||
      check.status === 'skipped' ||
      check.status === 'blocked') &&
    typeof check.durationMs === 'number' &&
    typeof check.summary === 'string'
  );
}

function isVerificationStatus(value: string): value is VerificationStatus {
  return (
    value === 'verified_success' ||
    value === 'partial' ||
    value === 'tests_failed' ||
    value === 'tests_not_run' ||
    value === 'environment_blocked'
  );
}

/** A one-line summary of a result, for the model and the UI. */
export function describeVerification(result: VerificationResult): string {
  const ran = result.checks.filter((c) => c.status === 'passed' || c.status === 'failed');
  const failed = ran.filter((c) => c.status === 'failed').length;
  const blocked = result.checks.filter((c) => c.status === 'blocked').length;
  switch (result.status) {
    case 'verified_success':
      return `verified: ${ran.length} check(s) passed`;
    case 'partial':
      return `partial: ${ran.length - failed} of ${ran.length} checks passed`;
    case 'tests_failed':
      return `not verified: ${failed} check(s) failed`;
    case 'environment_blocked':
      return `could not verify: ${blocked} check(s) could not run`;
    case 'tests_not_run':
      return 'not verified: no checks were run';
  }
}
