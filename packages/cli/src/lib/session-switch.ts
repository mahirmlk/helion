import { sessionBranchName } from './git.js';

/**
 * Pure plan for the git side of an in-app session switch (HELION_TUI §5):
 * resume switches to the session's branch when it exists, a fresh session
 * gets its own branch. The caller previews a required checkout with the
 * shared confirmation prompt and refuses the switch when git refuses.
 */
export type SessionSwitchPlan =
  | { kind: 'none' }
  | { kind: 'checkout'; branch: string }
  | { kind: 'create'; branch: string };

export type ResumeSwitchInput = {
  gitBranches: boolean;
  isRepo: boolean;
  currentBranch: string | null;
  branchExists: boolean;
  sessionId: string;
};

export function planResumeSwitch(input: ResumeSwitchInput): SessionSwitchPlan {
  if (!input.gitBranches || !input.isRepo || !input.branchExists) return { kind: 'none' };
  const branch = sessionBranchName(input.sessionId);
  if (input.currentBranch === branch) return { kind: 'none' };
  return { kind: 'checkout', branch };
}

export type NewSwitchInput = {
  gitBranches: boolean;
  isRepo: boolean;
  sessionId: string;
};

export function planNewSwitch(input: NewSwitchInput): SessionSwitchPlan {
  if (!input.gitBranches || !input.isRepo) return { kind: 'none' };
  return { kind: 'create', branch: sessionBranchName(input.sessionId) };
}
