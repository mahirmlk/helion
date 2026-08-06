// Speculative Virtual File System.
//
// An in-memory overlay in front of a `FileStore` used for zero-latency
// streaming edits: as edit arguments stream in, blocks are applied here (ghost
// previews) before the model has finished the call. The real filesystem is
// untouched until `commit()` applies the deltas via `FileStore.applyEdit`
// (which journals them). `rollback()` / `discard()` drop the overlay with no
// side effects, so a mid-stream revision or an aborted call leaves the
// filesystem pristine.

import type { EditResult, FileEdit } from './edit.js';
import { applyEdit as pureApplyEdit } from './edit.js';
import type { FileStore } from './store.js';

export type VfsChange = {
  path: string;
  original: string | null;
  current: string | null;
};

export class SpeculativeVfs {
  private readonly overlay = new Map<string, { base: string | null; current: string }>();
  private readonly readCache = new Map<string, string>();

  constructor(private readonly fs: FileStore) {}

  /**
   * Returns the current (speculative) content of `path`, falling back to the
   * underlying FileStore. Returns null if the file does not exist.
   */
  async read(path: string): Promise<string | null> {
    const abs = this.fs.resolve(path);
    const o = this.overlay.get(abs);
    if (o) return o.current;
    const cached = this.readCache.get(abs);
    if (cached !== undefined) return cached;
    try {
      const content = await this.fs.read(path);
      this.readCache.set(abs, content);
      return content;
    } catch {
      this.readCache.set(abs, '');
      return null;
    }
  }

  /**
   * Applies a file edit against the speculative state. Never touches disk.
   * Returns the pure edit result (with the speculative `newContent`).
   */
  async apply(edit: FileEdit): Promise<EditResult> {
    const abs = this.fs.resolve(edit.path);
    const existing = await this.read(edit.path);
    const fileExists = existing !== null;
    const original = existing ?? '';
    const result = pureApplyEdit(original, edit, fileExists);
    if (!result.ok) return result;
    this.overlay.set(abs, { base: existing, current: result.newContent });
    return result;
  }

  /** All files mutated since the overlay was created (or last committed). */
  changes(): VfsChange[] {
    const out: VfsChange[] = [];
    for (const [abs, o] of this.overlay) {
      out.push({ path: abs, original: o.base, current: o.current });
    }
    return out;
  }

  /** Whether the overlay has any pending (uncommitted) mutations. */
  get dirty(): boolean {
    return this.overlay.size > 0;
  }

  /**
   * Commits every pending speculative change to the real filesystem through
   * `FileStore` (journaled). Returns per-path edit results. On any failure the
   * remaining changes are still attempted; callers can inspect results.
   */
  async commit(): Promise<EditResult[]> {
    const results: EditResult[] = [];
    for (const [abs, o] of this.overlay) {
      const rel = this.fs.root === abs ? '.' : abs.slice(this.fs.root.length + 1);
      if (o.base === null || o.base.length === 0) {
        results.push(await this.fs.applyEdit({ kind: 'create', path: rel, content: o.current }));
      } else if (o.current !== o.base) {
        results.push(await this.fs.applyEdit({ kind: 'overwrite', path: rel, content: o.current }));
      }
    }
    this.overlay.clear();
    this.readCache.clear();
    return results;
  }

  /** Discards all speculative changes. The real filesystem is untouched. */
  discard(): void {
    this.overlay.clear();
    this.readCache.clear();
  }

  /**
   * Restores `path` to its pre-apply (base) state, discarding the speculative
   * overlay for it. Used when a streamed block is revised mid-flight so the
   * next `apply` starts from base instead of stacking on a stale diff.
   */
  revert(path: string): void {
    const abs = this.fs.resolve(path);
    this.overlay.delete(abs);
  }
}
