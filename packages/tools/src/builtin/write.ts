import type { JSONSchema, Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';

export const WriteToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path to the file (relative to project root)' },
    content: { type: 'string', description: 'The full file content to write' },
  },
  required: ['path', 'content'],
  additionalProperties: false,
};

export function createWriteTool(fs: FileStore): Tool {
  return {
    name: 'write',
    description:
      'Create or overwrite a file with the given content. Always relative to project root.',
    parameters: WriteToolParameters,
    tags: ['write', 'destructive'],
    execute: async (args) => {
      const { path, content } = args as { path: string; content: string };
      await fs.write(path, content);
      return `wrote ${path} (${content.length} bytes)`;
    },
  };
}
