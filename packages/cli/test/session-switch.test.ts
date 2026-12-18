import { describe, expect, it } from 'vitest';
import { sessionBranchName } from '../src/lib/git.js';
import { planNewSwitch, planResumeSwitch } from '../src/lib/session-switch.js';

const ID = 'sess_target123';
const BRANCH = sessionBranchName(ID);

describe('planResumeSwitch (HELION_TUI §5)', () => {
  const base = {
    gitBranches: true,
    isRepo: true,
    currentBranch: 'main',
    branchExists: true,
    sessionId: ID,
  };

  it('checks out the session branch when it exists and differs', () => {
    expect(planResumeSwitch(base)).toEqual({ kind: 'checkout', branch: BRANCH });
  });

  it('is a no-op when already on the session branch', () => {
    expect(planResumeSwitch({ ...base, currentBranch: BRANCH })).toEqual({ kind: 'none' });
  });

  it('is a no-op when the branch does not exist yet', () => {
    expect(planResumeSwitch({ ...base, branchExists: false })).toEqual({ kind: 'none' });
  });

  it('respects --no-git-branches and non-repositories', () => {
    expect(planResumeSwitch({ ...base, gitBranches: false })).toEqual({ kind: 'none' });
    expect(planResumeSwitch({ ...base, isRepo: false })).toEqual({ kind: 'none' });
  });
});

describe('planNewSwitch (HELION_TUI §5)', () => {
  it('creates the fresh session branch in a repo with branches enabled', () => {
    expect(planNewSwitch({ gitBranches: true, isRepo: true, sessionId: ID })).toEqual({
      kind: 'create',
      branch: BRANCH,
    });
  });

  it('is a no-op without branches or outside a repo', () => {
    expect(planNewSwitch({ gitBranches: false, isRepo: true, sessionId: ID })).toEqual({
      kind: 'none',
    });
    expect(planNewSwitch({ gitBranches: true, isRepo: false, sessionId: ID })).toEqual({
      kind: 'none',
    });
  });
});
