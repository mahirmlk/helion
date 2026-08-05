// StreamingEditCoordinator
//
// Connects the incremental argument parser (`StreamingEditParser`) with a
// `SpeculativeVfs` so a host can render ghost diffs while the model is still
// streaming an `edit` / `write` call, then commit once on `tool_call_end`.
//
// Usage from an agent host:
//   const coordinator = new StreamingEditCoordinator(vfs);
//   // on each tool_call_delta for edit/write:
//   coordinator.onDelta({ id, name, argumentsBuffer });
//   // on tool_call_end for edit/write:
//   const events = await coordinator.onEnd({ id, name, arguments });
//   // when the turn is aborted mid-stream:
//   coordinator.reset();

import type { FileEdit } from '@helion/fs';
import { SpeculativeVfs } from '@helion/fs';
import { StreamingEditParser } from './stream-edit.js';

export type StreamEditDelta = { id: string; name: string; argumentsBuffer: string };

export type GhostPreview = {
  id: string;
  path?: string;
  ready: boolean;
  preview?: string;
};

type ActiveStream = {
  parser: StreamingEditParser;
  applied: boolean;
  lastPreview: GhostPreview;
};

export class StreamingEditCoordinator {
  private readonly active = new Map<string, ActiveStream>();
  private readonly listeners = new Set<(preview: GhostPreview) => void>();

  constructor(private readonly vfs: SpeculativeVfs) {}

  /** Registers a listener for ghost-preview updates. */
  onPreview(listener: (preview: GhostPreview) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(preview: GhostPreview): void {
    for (const listener of this.listeners) listener(preview);
  }

  /**
   * Feeds a streaming argument delta for an `edit`/`write` call. When a
   * complete search/replace (or create) block is detected it is applied to the
   * speculative VFS and a ghost preview is emitted.
   */
  async onDelta({ id, name, argumentsBuffer }: StreamEditDelta): Promise<void> {
    if (!isEditableTool(name)) return;
    let stream = this.active.get(id);
    if (!stream) {
      stream = {
        parser: new StreamingEditParser(),
        applied: false,
        lastPreview: { id, ready: false },
      };
      this.active.set(id, stream);
    }
    stream.parser.feed(argumentsBuffer);
    const args = stream.parser.snapshotArgs();
    if (args && !stream.applied) {
      const edit = toFileEdit(args);
      if (edit) {
        const result = await this.vfs.apply(edit);
        if (result.ok) {
          stream.applied = true;
          const preview: GhostPreview = {
            id,
            path: args.path,
            ready: true,
            preview: result.newContent,
          };
          stream.lastPreview = preview;
          this.emit(preview);
        }
      }
    } else if (!args && stream.applied) {
      // The block changed mid-stream (revision) — roll back and re-apply on the
      // next complete snapshot. The VFS diff keeps the ghost honest.
      stream.applied = false;
    }
  }

  /**
   * Finalizes a completed edit/write call. Returns the file edit to commit
   * (if any) plus the final ghost preview. The caller decides whether to commit
   * (via `vfs.commit()`) or discard.
   */
  async onEnd(info: {
    id: string;
    name: string;
    arguments: unknown;
  }): Promise<GhostPreview | null> {
    if (!isEditableTool(info.name)) return null;
    const stream = this.active.get(info.id);
    if (!stream) return null;
    this.active.delete(info.id);
    // The final parsed arguments are authoritative; if the host hasn't applied
    // the final block yet, apply it now so the committed diff is exact.
    if (!stream.applied) {
      const parser = new StreamingEditParser();
      parser.feed(JSON.stringify(info.arguments));
      const args = parser.snapshotArgs();
      if (args) {
        const edit = toFileEdit(args);
        if (edit) {
          const result = await this.vfs.apply(edit);
          if (result.ok) {
            stream.lastPreview = {
              id: info.id,
              path: args.path,
              ready: true,
              preview: result.newContent,
            };
          }
        }
      }
    }
    return stream.lastPreview;
  }

  /** Drops all in-flight streams (e.g. turn aborted mid-stream). */
  reset(): void {
    this.active.clear();
  }
}

function isEditableTool(name: string): boolean {
  return name === 'edit' || name === 'write';
}

function toFileEdit(args: {
  kind: 'replace' | 'create';
  path: string;
  old?: string;
  new?: string;
  content?: string;
  replace_all?: boolean;
}): FileEdit | null {
  if (args.kind === 'create' && typeof args.content === 'string') {
    return { kind: 'create', path: args.path, content: args.content };
  }
  if (args.kind === 'replace' && typeof args.old === 'string' && typeof args.new === 'string') {
    return {
      kind: 'replace',
      path: args.path,
      old: args.old,
      new: args.new,
      ...(args.replace_all ? { replace_all: true } : {}),
    };
  }
  return null;
}

export { SpeculativeVfs };
