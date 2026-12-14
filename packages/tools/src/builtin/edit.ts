import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { EditResult, FileStore } from '@helion/fs';
import {
  type GroundingTracker,
  assertNotAborted,
  authorizeEffect,
  recordWrite,
  requiresRead,
} from '../grounding.js';
import type { FileWriteHook } from './write.js';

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

/**
 * Returns post-edit diagnostics for `path`, given the freshly written content.
 * Return '' (or null) when there is nothing to surface. Invoked by the edit
 * tool after a successful write so the model immediately sees new errors.
 */
export type EditDiagnosticsProvider = (path: string, newContent: string) => Promise<string>;

export type EditToolOptions = {
  /** When set, edits require a prior read with the same mtime (read-before-write). */
  grounding?: GroundingTracker;
  /** When set, a successful edit is followed by a diagnostics check; the
   * returned text ('' when clean) is appended to the tool result. */
  diagnostics?: EditDiagnosticsProvider;
  /**
   * When set, invoked (best-effort) after a successful edit with the path,
   * the previous content (`null` when the file did not exist), and the new
   * content. A throwing hook never fails the edit.
   */
  onWrite?: FileWriteHook;
};

export function formatEditResult(result: EditResult): string {
  if (result.ok) {
    let out = `edited ${result.path} (${result.occurrences} match${result.occurrences === 1 ? '' : 'es'})`;
    if (result.reconciledBy) {
      out += `\n${
        result.reconciledBy === 'whitespace'
          ? 'Warning: Whitespace/indentation mismatch detected and auto-corrected.'
          : 'Warning: Indentation mismatch detected and auto-corrected.'
      }`;
    }
    return out;
  }
  let out = `error: ${result.error} — ${result.details}`;
  if (result.context && result.context.lines.length > 0) {
    out += `\nHere are lines ${result.context.startLine}-${result.context.endLine} of the file:\n`;
    out += result.context.lines.join('\n');
  }
  return out;
}

export function createEditTool(fs: FileStore, options: EditToolOptions = {}): Tool {
  const { grounding, diagnostics, onWrite } = options;
  return {
    name: 'edit',
    description:
      'Apply a search-and-replace edit to a file. The "old" text must appear exactly once unless ' +
      'replace_all is true. Matching is validated in tiers: exact, whitespace-normalized, then ' +
      'indentation-normalized; on failure the surrounding lines are returned. ' +
      'The file must be read (or written) in this session before it can be edited.',
    parameters: EditToolParameters,
    tags: ['write'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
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
      const authorized = await authorizeEffect(
        ctx,
        (action) => action.kind === 'file_write' && action.tool === 'edit' && action.path === path,
        args,
      );
      if (!authorized)
        return errorResult(
          'authorization expired or was revoked before the edit',
          'E_PERMISSION_REVOKED',
        );
      const diff = await requiresRead(grounding, fs, path);
      if (diff && grounding) return errorResult(grounding.reason(diff), 'E_STALE_GROUNDING');
      const expectedFingerprint = grounding?.tracked(path)?.fingerprint ?? null;
      const prevContent = await fs.read(path).catch(() => null);
      assertNotAborted(ctx);
      const result = await fs.applyEdit(
        {
          kind: 'replace',
          path,
          old,
          new: replacement,
          ...(replace_all ? { replace_all: true } : {}),
        },
        grounding ? { expectedFingerprint } : {},
      );
      const out = formatEditResult(result);
      if (!result.ok) return errorResult(out, 'E_FILE_MUTATION');
      if (onWrite) {
        try {
          await onWrite({ path, prevContent, newContent: result.newContent });
        } catch {
          // best-effort: journal failures never fail the edit
        }
      }
      // Only a successful edit grounds later writes: recording a failed edit
      // would let a subsequent write skip the read-before-write gate on bytes
      // the model never actually saw.
      await recordWrite(grounding, fs, path);
      if (!diagnostics) return textResult(out);
      try {
        const extra = await diagnostics(path, result.newContent);
        return extra ? textResult(`${out}\n[diagnostics]\n${extra}`) : textResult(out);
      } catch (err) {
        return textResult(
          `${out}\n[diagnostics unavailable] ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}
