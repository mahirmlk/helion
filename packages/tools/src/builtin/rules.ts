import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileFingerprint, FileStat, FileStore } from '@helion/fs';
import {
  type GroundingTracker,
  assertNotAborted,
  authorizeEffect,
  recordWrite,
} from '../grounding.js';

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
  /**
   * When set, updating an existing rules file requires the model to have
   * read it first — the same read-before-write gate every other write tool
   * answers to. The rules are project memory; overwriting one blind is how
   * a model erases conventions it never saw.
   */
  grounding?: GroundingTracker;
};

/**
 * Self-updating project memory. When the user corrects the agent (or the agent
 * discovers a convention), this persists the lesson to `.helion/rules.md`,
 * which is loaded at the top of the system prompt on every future session.
 *
 * The mutation goes through the same controlled path as every other write —
 * jailed, grounded, and journaled — so a rules change is undoable like any
 * other file change.
 */
export function createUpdateRulesTool(fs: FileStore, options: UpdateRulesToolOptions = {}): Tool {
  const rulesPath = options.rulesPath ?? DEFAULT_RULES_PATH;
  const { grounding } = options;
  return {
    name: 'update_project_rules',
    description:
      'Persist a project convention or correction to `.helion/rules.md` so future ' +
      'sessions follow it. Call this when the user corrects the agent, or when you ' +
      'discover a firm project standard (import style, test conventions, invariant).',
    parameters: UpdateRulesToolParameters,
    tags: ['write'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
      const { rule, action } = args as { rule?: unknown; action?: unknown; path?: unknown };
      if (typeof rule !== 'string' || rule.trim() === '') {
        return errorResult(
          'Error: update_project_rules requires a non-empty rule string',
          'E_INVALID_ARGUMENTS',
        );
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
      const authorized = await authorizeEffect(
        ctx,
        (approvedAction) =>
          approvedAction.kind === 'file_write' &&
          approvedAction.tool === 'update_project_rules' &&
          approvedAction.path === target,
        args,
      );
      if (!authorized) {
        return errorResult(
          'authorization expired or was revoked before the rules update',
          'E_PERMISSION_REVOKED',
        );
      }
      try {
        let current: string | null = null;
        let expectedFingerprint: FileFingerprint | null = null;
        try {
          const observed = await fs.readWithStat(target);
          current = observed.content;
          expectedFingerprint = fingerprintFor(observed.stat);
          if (grounding) {
            const diff = grounding.statusFor(target, expectedFingerprint);
            if (diff.kind !== 'ok') return errorResult(grounding.reason(diff), 'E_STALE_GROUNDING');
          }
        } catch (error) {
          if (!isMissingPath(error)) throw error;
          const tracked = grounding?.tracked(target);
          if (grounding && tracked?.read) {
            const diff = grounding.statusFor(target, null);
            return errorResult(grounding.reason(diff), 'E_STALE_GROUNDING');
          }
        }
        let next: string;
        if (mode === 'replace') {
          next = `${ruleText}\n`;
        } else {
          const body = current?.trimEnd() ?? '';
          next = body.length > 0 ? `${body}\n\n- ${ruleText}\n` : `- ${ruleText}\n`;
        }
        assertNotAborted(ctx);
        const result = await fs.applyEdit(
          current !== null
            ? { kind: 'overwrite', path: target, content: next }
            : { kind: 'create', path: target, content: next },
          { expectedFingerprint },
        );
        if (!result.ok) {
          return errorResult(
            `Error updating ${target}: ${result.error} — ${result.details}`,
            'E_FILE_MUTATION',
          );
        }
        await recordWrite(grounding, fs, target);
        return textResult(
          `Updated ${target} (${mode}): a new project rule is persisted for future sessions. ` +
            `Review it in ${target} — the file is part of the project.`,
        );
      } catch (err) {
        if (ctx?.abortSignal?.aborted) throw err;
        return errorResult(
          `Error updating ${target}: ${err instanceof Error ? err.message : String(err)}`,
          'E_RULES_UPDATE',
        );
      }
    },
  };
}

function fingerprintFor(stat: FileStat): FileFingerprint {
  return {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    ctimeMs: stat.ctimeMs,
    ...(stat.dev !== undefined ? { dev: stat.dev } : {}),
    ...(stat.ino !== undefined ? { ino: stat.ino } : {}),
    ...(stat.contentHash !== undefined ? { contentHash: stat.contentHash } : {}),
  };
}

function isMissingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
