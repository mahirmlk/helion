import type { JSONSchema, Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';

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
    execute: async (args) => {
      const { pattern, path } = args as { pattern: string; path?: string };
      const entries = await fs.list(path ?? '.');
      const re = globToRegex(pattern);
      const matched = entries
        .filter((e) => e.isFile && re.test(e.path))
        .map((e) => e.path)
        .sort();
      if (matched.length === 0) return '(no matches)';
      return matched.join('\n');
    },
  };
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^$|[\]\\{}()]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLESTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLESTAR::/g, '.*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}
