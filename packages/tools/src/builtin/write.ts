import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { type GroundingTracker, recordWrite, requiresRead } from '../grounding.js';

export const WriteToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path to the file (relative to project root)' },
    content: { type: 'string', description: 'The full file content to write' },
  },
  required: ['path', 'content'],
  additionalProperties: false,
};

export type WriteToolOptions = {
  /** When set, existin-file writes require a prior read (read-before-write). */
  grounding?: GroundingTracker;
};

export function createWriteTool(fs: FileStore, options: WriteToolOptions = {}): Tool {
  const { grounding } = options;
  return {
    name: 'write',
    description:
      'Create a new file, or overwrite an existing file with the given content. Always relative ' +
      'to project root. Overwriting an existing file requires having read it first.',
    parameters: WriteToolParameters,
    tags: ['write', 'destructive'],
    execute: async (args) => {
      const { path, content } = args as { path: string; content: string };
      const diff = await requiresRead(grounding, fs, path);
      if (diff && grounding) {
        return errorResult(grounding.reason(diff));
      }
      await fs.write(path, content);
      await recordWrite(grounding, fs, path);
      return textResult(`wrote ${path} (${content.length} bytes)`);
    },
  };
}
