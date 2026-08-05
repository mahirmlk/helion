import type { JSONSchema, Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';

export const EditToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    old: {
      type: 'string',
      description: 'The exact text to find (must match uniquely unless replace_all is true)',
    },
    new: { type: 'string', description: 'The replacement text' },
    replace_all: { type: 'boolean', default: false },
  },
  required: ['path', 'old', 'new'],
  additionalProperties: false,
};

export function createEditTool(fs: FileStore): Tool {
  return {
    name: 'edit',
    description:
      'Apply a search-and-replace edit to a file. The "old" text must appear exactly once unless replace_all is true.',
    parameters: EditToolParameters,
    tags: ['write'],
    execute: async (args) => {
      const {
        path,
        old,
        new: replacement,
        replace_all,
      } = args as {
        path: string;
        old: string;
        new: string;
        replace_all?: boolean;
      };
      const result = await fs.applyEdit({
        kind: 'replace',
        path,
        old,
        new: replacement,
        ...(replace_all ? { replace_all: true } : {}),
      });
      if (!result.ok) {
        return `error: ${result.error} — ${result.details}`;
      }
      return `edited ${result.path} (${result.occurrences} match${result.occurrences === 1 ? '' : 'es'})`;
    },
  };
}
