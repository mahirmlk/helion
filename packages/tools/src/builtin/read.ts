import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { type GroundingTracker, assertNotAborted, authorizeEffect } from '../grounding.js';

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
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
      const { path, start_line, end_line } = args as {
        path: string;
        start_line?: number;
        end_line?: number;
      };
      const authorized = await authorizeEffect(
        ctx,
        (action) => action.kind === 'file_read' && action.tool === 'read' && action.path === path,
        args,
      );
      if (!authorized)
        return errorResult(
          'authorization expired or was revoked before the read',
          'E_PERMISSION_REVOKED',
        );
      // One handle yields both the content and its stat, so the grounding
      // tracker records exactly the version the model was shown — a stat
      // taken after the read could bless the file's *newer* state.
      const { content, stat } = await fs.readWithStat(path);
      grounding?.recordRead(path, stat);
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
