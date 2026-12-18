import path from 'node:path';

/**
 * The observable state of one file version. All three fields move together
 * when a file is replaced: `mtimeMs` alone cannot distinguish two writes
 * inside one timestamp tick, `size` misses same-length rewrites, and
 * `ctimeMs` changes when a file is recreated (which the atomic write's
 * rename always does). A grounding check is only trusted when every
 * component matches.
 */
export type FileFingerprint = {
  mtimeMs: number;
  size: number;
  ctimeMs: number;
  dev?: string;
  ino?: string;
  contentHash?: string;
};

/** Path of a known/open document in the current session. */
export type TrackedFile = {
  /** Absolute resolved path. */
  path: string;
  /**
   * The fingerprint observed at the last `read` or the agent's own write.
   * `null` when the file did not exist yet, or its state could not be
   * established — an incomplete observation never grounds a write.
   */
  fingerprint: FileFingerprint | null;
  /** Whether the agent has read (or written) this file in this session. */
  read: boolean;
  /** One-line provenance for the model. */
  source?: string;
};

/** Difference between what the agent believes and what is on disk. */
export type GroundingDiff =
  | { kind: 'not_read'; path: string }
  | { kind: 'stale'; path: string; seen: FileFingerprint | null; disk: FileFingerprint | null }
  | { kind: 'stat_failed'; path: string }
  | { kind: 'ok'; path: string };

/**
 * The "forced grounding" gate for a single session: the set of files read
 * before write, plus the state each read observed. The model is physically
 * prevented from editing a file it has not read, and is forced to re-read
 * when the file changed on disk (an external IDE edit) since the last read.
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

  /**
   * Record that the agent read a file in the given state. `null` records an
   * observation that could not be established (the file did not exist, or
   * stat failed) — such a read never grounds a later write.
   */
  recordRead(requested: string, fingerprint: FileFingerprint | null, source?: string): void {
    const key = this.key(requested);
    const file: TrackedFile = {
      path: this.resolvePath(requested),
      fingerprint,
      read: true,
    };
    if (source !== undefined) file.source = source;
    this.files.set(key, file);
  }

  /**
   * Record a write the agent performed. The write's own post-state grounds
   * the next edit of the same file; `null` (state unknown after the write)
   * forces a re-read first.
   */
  recordWrite(requested: string, fingerprint: FileFingerprint | null): void {
    const key = this.key(requested);
    const prev = this.files.get(key);
    this.files.set(key, {
      path: this.resolvePath(requested),
      fingerprint,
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
   * The read-before-write gate. `disk` is the file's current fingerprint, or
   * `null` when the file does not exist on disk. Returns:
   * - `not_read` — the agent has neither read nor written the file: must read first.
   * - `stale` — read earlier, but the disk moved under it → must re-read. Also
   *   returned when the tracked observation is incomplete (the model never saw
   *   bytes that can be trusted as current) or the file disappeared.
   * - `ok` — safe to edit.
   */
  statusFor(requested: string, disk: FileFingerprint | null): GroundingDiff {
    const tracked = this.files.get(this.key(requested));
    if (!tracked || !tracked.read) return { kind: 'not_read', path: requested };
    if (disk === null) {
      // The file is gone. Editing a path whose bytes we last saw but that no
      // longer exist must not silently pass: force a re-read (which will see
      // the absence and decide fresh).
      return { kind: 'stale', path: requested, seen: tracked.fingerprint, disk: null };
    }
    const seen = tracked.fingerprint;
    if (seen === null || !sameVersion(seen, disk)) {
      return { kind: 'stale', path: requested, seen, disk };
    }
    return { kind: 'ok', path: requested };
  }

  /** The exact message the model sees when the gate blocks a write/edit. */
  reason(diff: GroundingDiff): string {
    switch (diff.kind) {
      case 'not_read':
        return 'Error: You must call read on this file before editing it to understand its current state.';
      case 'stale':
        return 'Error: The file changed on disk since you last observed it (or your observation of it was incomplete). re-read the file before editing it.';
      case 'stat_failed':
        return (
          'Error: The file exists but its current state could not be verified (stat failed). ' +
          're-read the file before editing it.'
        );
      case 'ok':
        return '';
    }
  }
}

function sameVersion(a: FileFingerprint, b: FileFingerprint): boolean {
  return (
    a.mtimeMs === b.mtimeMs &&
    a.size === b.size &&
    a.ctimeMs === b.ctimeMs &&
    (a.dev === undefined || b.dev === undefined || a.dev === b.dev) &&
    (a.ino === undefined || b.ino === undefined || a.ino === b.ino) &&
    (a.contentHash === undefined || a.contentHash === b.contentHash)
  );
}

function normalizeKey(abs: string): string {
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

export type { TrackedFile as TrackedFileType };
