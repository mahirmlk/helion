import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';

export const DEFAULT_RULES_PATH = '.helion/rules.md';

export const UpdateRulesToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    rule: { type: 'string', description: 'The project rule to persist for future sessions' },
    action: {
      type: 'string',
      enum: ['append', 'replace'],
      description:
        'append: add the rule to the existing rules file (default). ' +
        'replace: overwrite the rules file with just this rule.',
      default: 'append',
    },
    path: {
      type: 'string',
      description: `Rules file to write, relative to the project root (default: ${DEFAULT_RULES_PATH})`,
    },
  },
  required: ['rule'],
  additionalProperties: false,
};

export type UpdateRulesToolOptions = {
  /**
   * Path to the project rules file, relative to project root.
   * Default `.helion/rules.md`.
   */
  rulesPath?: string;
};

/**
 * Self-updating project memory. When the user corrects the agent (or the agent
 * discovers a convention), this persists the lesson to `.helion/rules.md`,
 * which is loaded at the top of the system prompt on every future session.
 */
export function createUpdateRulesTool(fs: FileStore, options: UpdateRulesToolOptions = {}): Tool {
  const rulesPath = options.rulesPath ?? DEFAULT_RULES_PATH;
  return {
    name: 'update_project_rules',
    description:
      'Persist a project convention or correction to `.helion/rules.md` so future ' +
      'sessions follow it. Call this when the user corrects the agent, or when you ' +
      'discover a firm project standard (import style, test conventions, invariant).',
    parameters: UpdateRulesToolParameters,
    tags: ['write'],
    execute: async (args) => {
      const { rule, action } = args as { rule?: unknown; action?: unknown; path?: unknown };
      if (typeof rule !== 'string' || rule.trim() === '') {
        return errorResult('Error: update_project_rules requires a non-empty rule string');
      }
      // The target path is part of the call so the permission prompt shows
      // which file is about to change.
      const target =
        typeof args === 'object' &&
        args !== null &&
        typeof (args as { path?: unknown }).path === 'string'
          ? (args as { path: string }).path.trim() || rulesPath
          : rulesPath;
      const mode = action === 'replace' ? 'replace' : 'append';
      const ruleText = rule.trim();
      try {
        let current = '';
        try {
          current = await fs.read(target);
        } catch {
          current = '';
        }
        let next: string;
        if (mode === 'replace') {
          next = `${ruleText}\n`;
        } else {
          const body = current.trimEnd();
          next = body.length > 0 ? `${body}\n\n- ${ruleText}\n` : `- ${ruleText}\n`;
        }
        await fs.write(target, next);
        return textResult(
          `Updated ${target} (${mode}): a new project rule is persisted for future sessions. ` +
            `Review it in ${target} — the file is part of the project.`,
        );
      } catch (err) {
        return errorResult(
          `Error updating ${target}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}
