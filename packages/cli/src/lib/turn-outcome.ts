/**
 * Maps a terminal session_end reason (+ the turn's verification status)
 * to the outcome persisted on session metadata (HELION_SHIP §7.1). Pure
 * and shared by the TUI, headless daemon, and one-shot runner so Home
 * labels come from one derivation. Unknown reasons record as errors —
 * never silently as success.
 */
export type RecordedTurnOutcome = {
  kind: 'completed' | 'plan' | 'aborted' | 'limit' | 'error';
  reason: string;
  checks: 'passed' | 'failed' | 'blocked' | 'none';
};

export function outcomeForTerminal(
  reason: string,
  verificationStatus: string | null | undefined,
): RecordedTurnOutcome {
  switch (reason) {
    case 'completed': {
      const checks =
        verificationStatus === 'passed' ||
        verificationStatus === 'failed' ||
        verificationStatus === 'blocked'
          ? verificationStatus
          : 'none';
      return { kind: 'completed', reason, checks };
    }
    case 'plan':
      return { kind: 'plan', reason, checks: 'none' };
    case 'aborted':
      return { kind: 'aborted', reason, checks: 'none' };
    case 'limit':
      return { kind: 'limit', reason, checks: 'none' };
    default:
      return { kind: 'error', reason, checks: 'none' };
  }
}
