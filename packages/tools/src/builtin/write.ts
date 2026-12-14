import type { JSONSchema, Tool, ToolContext } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import {
  type GroundingTracker,
  assertNotAborted,
  authorizeEffect,
  recordWrite,
  requiresRead,
} from '../grounding.js';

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
  /** When set, existing-file writes require a prior read (read-before-write). */
  grounding?: GroundingTracker;
  /**
   * When set, invoked after a successful write with the path, the previous
   * content (`null` when the file did not exist), and the new content. The
   * durable pre-image journal lives in the FileStore now; this hook is for
   * post-write observers (speculative caches, tests). A throwing hook never
   * fails the write.
   */
  onWrite?: FileWriteHook;
};

/** Post-write notification (shared by the write and edit tools). */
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
    authorizeEffectAtExecution: true,
    execute: async (args, ctx: ToolContext | undefined) => {
      assertNotAborted(ctx);
      const { path, content } = args as { path: string; content: string };
      const authorized = await authorizeEffect(
        ctx,
        (action) => action.kind === 'file_write' && action.tool === 'write' && action.path === path,
        args,
      );
      if (!authorized)
        return errorResult(
          'authorization expired or was revoked before the write',
          'E_PERMISSION_REVOKED',
        );
      const diff = await requiresRead(grounding, fs, path);
      if (diff && grounding) {
        return errorResult(grounding.reason(diff), 'E_STALE_GROUNDING');
      }
      const expectedFingerprint = grounding?.tracked(path)?.fingerprint ?? null;
      const prevContent = await fs.read(path).catch(() => null);
      assertNotAborted(ctx);
      // The controlled mutation path: same jail, guards, grounding, and
      // journal as the edit tool — `write` is not a second way to move bytes.
      const result = await fs.applyEdit(
        prevContent !== null
          ? { kind: 'overwrite', path, content }
          : { kind: 'create', path, content },
        grounding ? { expectedFingerprint } : {},
      );
      if (!result.ok) {
        return errorResult(`error: ${result.error} — ${result.details}`, 'E_FILE_MUTATION');
      }
      await recordWrite(grounding, fs, path);
      if (onWrite) {
        try {
          await onWrite({ path, prevContent, newContent: content });
        } catch {
          // post-write observers never fail the write itself
        }
      }
      return textResult(`wrote ${path} (${content.length} bytes)`);
    },
  };
}
