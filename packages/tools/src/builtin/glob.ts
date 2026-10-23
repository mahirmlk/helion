import type { JSONSchema, Tool } from '@helion/agent-core';
import { textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { assertNotAborted } from '../grounding.js';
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
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
      const { pattern, path } = args as { pattern: string; path?: string };
      const entries = await fs.list(path ?? '.');
      const re = globToRegex(pattern);
      const matched = entries
        .filter((e) => e.isFile && re.test(e.path))
        .map((e) => e.path)
        .sort();
      if (matched.length === 0) return textResult('(no matches)');
      return textResult(matched.join('\n'));
    },
  };
}
