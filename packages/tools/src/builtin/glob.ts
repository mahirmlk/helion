import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { isSensitivePath } from '@helion/security';
import { assertNotAborted, authorizeEffect } from '../grounding.js';
import { globToRegex } from './glob-utils.js';

export const GlobToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    pattern: { type: 'string', description: 'Glob pattern, e.g. "src/**/*.ts"' },
    path: { type: 'string', description: 'Directory to search (default: project root)' },
  },
  required: ['pattern'],
  additionalProperties: false,
};

export function createGlobTool(fs: FileStore): Tool {
  return {
    name: 'glob',
    description: 'List files matching a glob pattern. Respects .gitignore.',
    parameters: GlobToolParameters,
    tags: ['read-only'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
      const { pattern, path } = args as { pattern: string; path?: string };
      const authorized = await authorizeEffect(
        ctx,
        (action) =>
          action.kind === 'file_read' && action.tool === 'glob' && action.path === (path ?? 'glob'),
        args,
      );
      if (!authorized)
        return errorResult(
          'authorization expired or was revoked before the search',
          'E_PERMISSION_REVOKED',
        );
      const entries = await fs.list(path ?? '.');
      const re = globToRegex(pattern);
      const matched = entries
        .filter((e) => e.isFile && !isSensitivePath(e.path) && re.test(e.path))
        .map((e) => e.path)
        .sort();
      if (matched.length === 0) return textResult('(no matches)');
      return textResult(matched.join('\n'));
    },
  };
}
