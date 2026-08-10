import path from 'node:path';

/** Path of a known/open document in the current session. */
export type TrackedFile = {
  /** Absolute resolved path. */
  path: string;
  /** `mtimeMs` recorded at the last `read` or the agent's own write. */
  mtimeMs: number | null;
  /** Whether the agent has read (or written) this file in this session. */
  read: boolean;
  /** One-line provenance for the model. */
  source?: string;
};

/** Difference between what the agent believes and what is on disk. */
export type GroundingDiff =
  | { kind: 'not_read'; path: string }
  | { kind: 'stale'; path: string; seenMtimeMs: number | null; diskMtimeMs: number }
  | { kind: 'ok'; path: string };

/**
 * The "forced grounding" gate for a single session: the set of files read
 * before write, plus the `mtimeMs` each read observed. The model is physically
 * prevented from editing a file it has not read, and is forced to re-read when
 * the file changed on disk (an external IDE edit) since the last read.
 *
 * Paths are stored as absolute, slash-normalized keys. Case is folded on
 * Windows only; on Linux/macOS paths are compared byte-for-byte.
 */
export class GroundingTracker {
  private readonly files = new Map<string, TrackedFile>();

  constructor(public readonly root: string) {}

  /** Resolve + normalize a (possibly relative) path into an absolute key. */
  private key(requested: string): string {
    const abs = path.resolve(this.root, requested);
    return normalizeKey(abs);
  }

  /** Absolute resolved path for diagnostics output. */
  resolvePath(requested: string): string {
    return path.resolve(this.root, requested);
  }

  /** Record that the agent read a file at the given mtime. */
  recordRead(requested: string, mtimeMs: number | null, source?: string): void {
    const key = this.key(requested);
    const file: TrackedFile = {
      path: this.resolvePath(requested),
      mtimeMs,
      read: true,
    };
    if (source !== undefined) file.source = source;
    const prev = this.files.get(key);
    if (prev?.read === true && prev.mtimeMs !== null && mtimeMs !== null) {
      // Agent re-read; keep the most recent observation.
      file.mtimeMs = mtimeMs;
    }
    this.files.set(key, file);
  }

  /** Record a write the agent performed. Writes also ground the session. */
  recordWrite(requested: string, mtimeMs: number | null): void {
    const key = this.key(requested);
    const prev = this.files.get(key);
    this.files.set(key, {
      path: this.resolvePath(requested),
      mtimeMs,
      read: true,
      ...(prev && prev.source !== undefined ? { source: prev.source } : {}),
    });
  }

  invalidate(requested: string): void {
    this.files.delete(this.key(requested));
  }

  hasRead(requested: string): boolean {
    return this.files.get(this.key(requested))?.read === true;
  }

  tracked(requested: string): TrackedFile | undefined {
    return this.files.get(this.key(requested));
  }

  /**
   * The read-before-write gate. `diskMtimeMs` is the current on-disk mtime (or
   * `null` when the file does not exist yet). Returns:
   * - `not_read` — the agent has neither read nor written the file: must read first.
   * - `stale` — read earlier, but the disk moved under it → must re-read.
   * - `ok` — safe to edit.
   */
  statusFor(requested: string, diskMtimeMs: number | null): GroundingDiff {
    const tracked = this.files.get(this.key(requested));
    if (!tracked || !tracked.read) return { kind: 'not_read', path: requested };
    if (diskMtimeMs !== null && tracked.mtimeMs !== null && diskMtimeMs !== tracked.mtimeMs) {
      return {
        kind: 'stale',
        path: requested,
        seenMtimeMs: tracked.mtimeMs,
        diskMtimeMs,
      };
    }
    return { kind: 'ok', path: requested };
  }

  /** The exact message the model sees when the gate blocks a write/edit. */
  reason(diff: GroundingDiff): string {
    switch (diff.kind) {
      case 'not_read':
        return 'Error: You must call read on this file before editing it to understand its current state.';
      case 'stale':
        return (
          `Error: The file changed on disk (mtime ${diff.diskMtimeMs} differs from the last ` +
          `observed ${diff.seenMtimeMs}). re-read the file before editing it.`
        );
      case 'ok':
        return '';
    }
  }
}

function normalizeKey(abs: string): string {
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

export type { TrackedFile as TrackedFileType };
