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
  /**
   * When set, invoked (best-effort) after a successful write with the path,
   * the previous content (`null` when the file did not exist), and the new
   * content. Used by embeddings to journal file snapshots for undo/audit.
   * A throwing hook never fails the write.
   */
  onWrite?: FileWriteHook;
};

/** Best-effort post-write notification (shared by the write and edit tools). */
export type FileWriteHook = (info: {
  path: string;
  prevContent: string | null;
  newContent: string;
}) => void | Promise<void>;

export function createWriteTool(fs: FileStore, options: WriteToolOptions = {}): Tool {
  const { grounding, onWrite } = options;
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
      const prevContent = await fs.read(path).catch(() => null);
      await fs.write(path, content);
      await recordWrite(grounding, fs, path);
      if (onWrite) {
        try {
          await onWrite({ path, prevContent, newContent: content });
        } catch {
          // best-effort: journal failures never fail the write
        }
      }
      return textResult(`wrote ${path} (${content.length} bytes)`);
    },
  };
}
