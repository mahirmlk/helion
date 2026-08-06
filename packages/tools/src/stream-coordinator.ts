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
  lastAppliedEdit: FileEdit | null;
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
        lastAppliedEdit: null,
        lastPreview: { id, ready: false },
      };
      this.active.set(id, stream);
    }
    stream.parser.feed(argumentsBuffer);
    const args = stream.parser.snapshotArgs();
    if (args) {
      const edit = toFileEdit(args);
      if (edit && !sameEdit(edit, stream.lastAppliedEdit)) {
        // Block changed (a revision, or a late arg like `replace_all`): revert
        // the stale speculative result before re-applying so edits never stack.
        if (stream.applied && stream.lastAppliedEdit) {
          this.vfs.revert(stream.lastAppliedEdit.path);
        }
        const result = await this.vfs.apply(edit);
        if (result.ok) {
          stream.applied = true;
          stream.lastAppliedEdit = edit;
          const preview: GhostPreview = {
            id,
            path: edit.path,
            ready: true,
            preview: result.newContent,
          };
          stream.lastPreview = preview;
          this.emit(preview);
        } else {
          stream.applied = false;
          stream.lastAppliedEdit = null;
        }
      }
    } else if (stream.applied && stream.lastAppliedEdit) {
      // Block became incomplete mid-stream (revision in progress): roll back the
      // overlay so the eventual re-apply starts from base, not from a stale diff.
      this.vfs.revert(stream.lastAppliedEdit.path);
      stream.applied = false;
      stream.lastAppliedEdit = null;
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
    // The final parsed arguments are authoritative. Build the edit directly from
    // them (no parser round-trip) and re-apply if it differs from the last
    // speculative block — a late `replace_all` or a mid-stream revision must not
    // commit a stale edit.
    const edit = toFileEdit(info.arguments as EditArgs);
    if (edit && !sameEdit(edit, stream.lastAppliedEdit)) {
      if (stream.applied && stream.lastAppliedEdit) {
        this.vfs.revert(stream.lastAppliedEdit.path);
      }
      const result = await this.vfs.apply(edit);
      if (result.ok) {
        stream.lastAppliedEdit = edit;
        stream.lastPreview = {
          id: info.id,
          path: edit.path,
          ready: true,
          preview: result.newContent,
        };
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

type EditArgs = {
  kind?: 'replace' | 'create';
  path: string;
  old?: string;
  new?: string;
  content?: string;
  replace_all?: boolean;
};

function toFileEdit(args: EditArgs): FileEdit | null {
  const kind =
    args.kind ??
    (typeof args.content === 'string'
      ? 'create'
      : typeof args.old === 'string' && typeof args.new === 'string'
        ? 'replace'
        : undefined);
  if (kind === 'create' && typeof args.content === 'string') {
    return { kind: 'create', path: args.path, content: args.content };
  }
  if (kind === 'replace' && typeof args.old === 'string' && typeof args.new === 'string') {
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

function sameEdit(a: FileEdit | null, b: FileEdit | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.path !== b.path) return false;
  switch (a.kind) {
    case 'create':
      return b.kind === 'create' && a.content === b.content;
    case 'overwrite':
      return b.kind === 'overwrite' && a.content === b.content;
    case 'replace':
      return (
        b.kind === 'replace' &&
        a.old === b.old &&
        a.new === b.new &&
        Boolean(a.replace_all) === Boolean(b.replace_all)
      );
  }
}

export { SpeculativeVfs };
