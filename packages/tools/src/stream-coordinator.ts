// StreamingEditCoordinator
//
// Connects the incremental argument parser (`StreamingEditParser`) with a
// `SpeculativeVfs` so a host can render ghost diffs while the model is still
// streaming an `edit` / `write` call. The overlay is discarded; the real tool
// call remains the only writer to the filesystem.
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
  name: string;
  path?: string;
  ready: boolean;
  preview?: string;
};

type ActiveStream = {
  parser: StreamingEditParser;
  argumentsBuffer: string;
  applied: boolean;
  lastAppliedEdit: FileEdit | null;
  lastPreview: GhostPreview;
};

export class StreamingEditCoordinator {
  private readonly active = new Map<string, ActiveStream>();
  private readonly discarded = new Set<string>();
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
   * speculative VFS and a ghost preview is emitted. It contains only the
   * proposed content, never the unchanged surrounding file text.
   */
  async onDelta({ id, name, argumentsBuffer }: StreamEditDelta): Promise<GhostPreview | null> {
    if (!isEditableTool(name)) return null;
    let stream = this.active.get(id);
    if (!stream) {
      stream = {
        parser: new StreamingEditParser(),
        argumentsBuffer: '',
        applied: false,
        lastAppliedEdit: null,
        lastPreview: { id, name, ready: false },
      };
      this.active.set(id, stream);
    }
    const isCumulative = argumentsBuffer.startsWith(stream.argumentsBuffer);
    const isReplacement =
      !isCumulative &&
      argumentsBuffer.trimStart().startsWith('{') &&
      stream.argumentsBuffer.length > 0;
    const delta = isCumulative
      ? argumentsBuffer.slice(stream.argumentsBuffer.length)
      : argumentsBuffer;
    if (isReplacement) {
      if (stream.applied && stream.lastAppliedEdit) this.vfs.revert(stream.lastAppliedEdit.path);
      stream.parser = new StreamingEditParser();
      stream.applied = false;
      stream.lastAppliedEdit = null;
    }
    stream.parser.feed(delta);
    stream.argumentsBuffer =
      isCumulative || isReplacement ? argumentsBuffer : stream.argumentsBuffer + argumentsBuffer;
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
            name,
            path: edit.path,
            ready: true,
            preview: previewEdit(edit),
          };
          stream.lastPreview = preview;
          this.emit(preview);
          return preview;
        }
        stream.applied = false;
        stream.lastAppliedEdit = null;
      }
    } else if (stream.applied && stream.lastAppliedEdit) {
      // Block became incomplete mid-stream (revision in progress): roll back the
      // overlay so the eventual re-apply starts from base, not from a stale diff.
      this.vfs.revert(stream.lastAppliedEdit.path);
      stream.applied = false;
      stream.lastAppliedEdit = null;
    }
    return null;
  }

  /**
   * Finalizes a completed edit/write call. The final arguments are authoritative
   * for the preview. The overlay is discarded and never committed.
   */
  async onEnd(info: {
    id: string;
    name: string;
    arguments: unknown;
  }): Promise<GhostPreview | null> {
    if (!isEditableTool(info.name)) return null;
    if (this.discarded.delete(info.id)) return null;
    let stream = this.active.get(info.id);
    if (!stream) {
      stream = {
        parser: new StreamingEditParser(),
        argumentsBuffer: '',
        applied: false,
        lastAppliedEdit: null,
        lastPreview: { id: info.id, name: info.name, ready: false },
      };
    }
    this.active.delete(info.id);
    // The final parsed arguments are authoritative. Build the edit directly from
    // them (no parser round-trip) and re-apply if it differs from the last
    // speculative block — a late `replace_all` or a mid-stream revision must not
    // commit a stale edit.
    const edit = toFileEdit(info.arguments);
    const changed = edit !== null && !sameEdit(edit, stream.lastAppliedEdit);
    if (edit && changed) {
      if (stream.applied && stream.lastAppliedEdit) {
        this.vfs.revert(stream.lastAppliedEdit.path);
      }
      const result = await this.vfs.apply(edit);
      if (result.ok) {
        stream.lastAppliedEdit = edit;
        stream.lastPreview = {
          id: info.id,
          name: info.name,
          path: edit.path,
          ready: true,
          preview: previewEdit(edit),
        };
      }
    }
    const preview = changed && stream.lastPreview.ready ? stream.lastPreview : null;
    if (stream.lastAppliedEdit) this.vfs.revert(stream.lastAppliedEdit.path);
    return preview;
  }

  /** Drops all in-flight streams (e.g. turn aborted mid-stream). */
  reset(): void {
    for (const [id, stream] of this.active) {
      this.discarded.add(id);
      if (stream.lastAppliedEdit) this.vfs.revert(stream.lastAppliedEdit.path);
    }
    this.active.clear();
  }
}

function isEditableTool(name: string): boolean {
  return name === 'edit' || name === 'write';
}

function toFileEdit(value: unknown): FileEdit | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const args = value as Record<string, unknown>;
  if (typeof args.path !== 'string') return null;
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
      ...(args.replace_all === true ? { replace_all: true } : {}),
    };
  }
  return null;
}

function previewEdit(edit: FileEdit): string {
  switch (edit.kind) {
    case 'create':
      return edit.content;
    case 'overwrite':
      return `+ ${edit.content}`;
    case 'replace':
      return `- ${edit.old}\n+ ${edit.new}`;
  }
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
