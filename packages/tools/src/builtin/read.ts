import type { JSONSchema, Tool } from '@helion/agent-core';
import { textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { type GroundingTracker, recordRead } from '../grounding.js';

export const ReadToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path to the file, relative to project root' },
    start_line: { type: 'integer', minimum: 0, description: '1-indexed start line (inclusive)' },
    end_line: { type: 'integer', minimum: 0, description: '1-indexed end line (inclusive)' },
  },
  required: ['path'],
  additionalProperties: false,
};

export type ReadToolOptions = {
  /** When set, successful reads are recorded so writes on the file are gated. */
  grounding?: GroundingTracker;
};

export function createReadTool(fs: FileStore, options: ReadToolOptions = {}): Tool {
  const { grounding } = options;
  return {
    name: 'read',
    description:
      'Read a file. Returns numbered lines. Use start_line and end_line for large files. ' +
      'Must be called before editing a file.',
    parameters: ReadToolParameters,
    tags: ['read-only'],
    execute: async (args) => {
      const { path, start_line, end_line } = args as {
        path: string;
        start_line?: number;
        end_line?: number;
      };
      const content = await fs.read(path);
      await recordRead(grounding, fs, path);
      const lines = content.split(/\r?\n/);
      if (start_line === undefined && end_line === undefined) {
        return textResult(
          lines.map((l, i) => `${String(i + 1).padStart(5, ' ')}  ${l}`).join('\n'),
        );
      }
      const s = Math.max(1, start_line ?? 1);
      const e = Math.min(lines.length, end_line ?? lines.length);
      const slice = lines.slice(s - 1, e);
      const width = String(e).length;
      return textResult(
        slice.map((l, i) => `${String(s + i).padStart(width, ' ')}  ${l}`).join('\n'),
      );
    },
  };
}
