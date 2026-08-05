export type WorkflowStep = {
  action: 'command' | 'prompt';
  value: string;
  waitFor?: 'tool_result' | 'message_end' | 'permission';
};

export type Workflow = {
  name: string;
  description: string;
  steps: WorkflowStep[];
};

export const BUILT_IN_WORKFLOWS: ReadonlyArray<Workflow> = [
  {
    name: 'review-pr',
    description: 'Review the current git diff and provide feedback',
    steps: [
      { action: 'command', value: '/git-diff' },
      {
        action: 'prompt',
        value: 'Review the above diff for bugs, style issues, and security concerns. Be specific.',
      },
    ],
  },
  {
    name: 'ship-feature',
    description: 'Full feature shipping workflow: review, test, commit',
    steps: [
      { action: 'command', value: '/git-status' },
      {
        action: 'prompt',
        value: 'Review the current changes and write comprehensive tests for them',
      },
      { action: 'command', value: '/git-diff', waitFor: 'message_end' },
      {
        action: 'prompt',
        value: 'If tests look good, summarize what was changed for the commit message',
      },
    ],
  },
  {
    name: 'bugfix',
    description: 'Debug a bug: reproduce, diagnose, fix, test',
    steps: [
      { action: 'prompt', value: 'I need to fix a bug. Let me describe it: {{target}}' },
      { action: 'prompt', value: 'Based on the investigation above, implement the fix' },
      { action: 'command', value: '/git-diff', waitFor: 'message_end' },
    ],
  },
  {
    name: 'explain',
    description: 'Explain code in detail',
    steps: [
      {
        action: 'prompt',
        value:
          'Explain the code in {{target}}. Cover: purpose, architecture, key functions, edge cases, and how it fits into the larger codebase.',
      },
    ],
  },
  {
    name: 'refactor',
    description: 'Refactor code with tests',
    steps: [
      {
        action: 'prompt',
        value:
          'Analyze {{target}} and suggest refactoring opportunities. Focus on readability, performance, and maintainability.',
      },
      {
        action: 'prompt',
        value: 'Implement the refactoring suggestions. Run tests after each change.',
      },
      { action: 'command', value: '/git-diff', waitFor: 'message_end' },
    ],
  },
];

export function resolveWorkflowTemplate(value: string, target?: string): string {
  if (!target) return value.replace(/\{\{target\}\}/g, '');
  return value.replace(/\{\{target\}\}/g, target);
}
