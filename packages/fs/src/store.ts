import { createHash, randomBytes } from 'node:crypto';
import { constants, type BigIntStats, type Stats, promises as fsp } from 'node:fs';
import path from 'node:path';
import { type EditResult, type FileEdit, applyEdit } from './edit.js';
import type { FileFingerprint } from './grounding.js';
import { type FileEntry, IgnoreMatcher, defaultIgnoreRules } from './ignore.js';
import type { FileMutationJournal } from './journal.js';
import { runMutationBroker } from './mutation-broker.js';
import { PathEscapeError, resolveReal, resolveWithin } from './path-jail.js';
import { FileVersionConflictError } from './version-conflict.js';

export { FileVersionConflictError } from './version-conflict.js';

export type FileStat = {
  path: string;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  dev?: string;
  ino?: string;
  contentHash?: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
};

export type FileStoreOptions = {
  followSymlinks: boolean;
  /** Refuse file mutations until a recovery journal is attached. */
  requireMutationJournal?: boolean;
  /**
   * When set, every mutation records its pre-image through this journal and
   * the mutation is refused when the journal fails. The recoverability the
   * architecture promises is only real when the journal is wired, so product
   * surfaces (chat, run, headless, daemon) attach the session's journal.
   */
  mutationJournal?: FileMutationJournal;
  /** Override the bundled native broker path. Primarily used by product launchers and tests. */
  mutationBrokerPath?: string;
};

export class MissingFileMutationJournalError extends Error {
  constructor() {
    super('file mutation requires an attached recovery journal');
    this.name = 'MissingFileMutationJournalError';
  }
}

export class FileStore {
  /**
   * Mutations on the same normalized target are serialized process-wide. The
   * workspace lease coordinates Helion processes; this lock also protects
   * direct FileStore callers and independent stores in this process.
   */
  private mutationJournal: FileMutationJournal | null;
  private readonly followSymlinks: boolean;
  private readonly requireMutationJournal: boolean;
  private readonly mutationBrokerPath: string | null;

  constructor(
    public readonly root: string,
    public ignore: IgnoreMatcher,
    options: Partial<FileStoreOptions> = {},
  ) {
    this.followSymlinks = options.followSymlinks ?? false;
    this.requireMutationJournal = options.requireMutationJournal ?? false;
    this.mutationJournal = options.mutationJournal ?? null;
    this.mutationBrokerPath = options.mutationBrokerPath ?? bundledMutationBrokerPath();
  }

  /**
   * Attaches (or replaces) the mutation journal after construction. Surfaces
   * that only learn their session id after the tools are built wire the
   * journal here; mutations attempted before an attach run without one.
   */
  setMutationJournal(journal: FileMutationJournal | null): void {
    this.mutationJournal = journal;
  }

  static async create(root: string, extraIgnores: string[] = []): Promise<FileStore> {
    const canonicalRoot = await fsp.realpath(path.resolve(root));
    const matcher = await IgnoreMatcher.fromProject(canonicalRoot);
    matcher.add(defaultIgnoreRules());
    if (extraIgnores.length > 0) matcher.add(extraIgnores);
    return new FileStore(canonicalRoot, matcher);
  }

  async refreshIgnores(extraIgnores: string[] = []): Promise<void> {
    const matcher = await IgnoreMatcher.fromProject(this.root);
    matcher.add(defaultIgnoreRules());
    if (extraIgnores.length > 0) matcher.add(extraIgnores);
    this.ignore = matcher;
  }

  resolve(requested: string): string {
    return resolveWithin(requested, this.root);
  }

  private async resolveInside(requested: string): Promise<string> {
    return resolveReal(requested, this.root, {
      followSymlinks: this.followSymlinks,
    });
  }

  async read(requested: string): Promise<string> {
    return (await this.readWithStat(requested)).content;
  }

  /**
   * One consistent observation of a file: the content and the stat come from
   * the same open handle, so the grounding tracker can record the exact
   * version the model was shown. A separate read-then-stat would bless the
   * write with a *newer* mtime than the content it actually saw.
   */
  async readWithStat(requested: string): Promise<{ content: string; stat: FileStat }> {
    const abs = await this.resolveInside(requested);
    const handle = await openReadOnly(abs, this.root, this.followSymlinks);
    try {
      const stats = await handle.stat({ bigint: true });
      const bytes = await handle.readFile();
      const afterRead = await handle.stat({ bigint: true });
      if (!sameStatIdentity(stats, afterRead)) throw new FileVersionConflictError(requested);
      const content = bytes.toString('utf8');
      return { content, stat: toFileStat(abs, afterRead, contentHash(bytes)) };
    } finally {
      await handle.close();
    }
  }

  async readBytes(requested: string): Promise<Uint8Array> {
    const abs = await this.resolveInside(requested);
    const handle = await openReadOnly(abs, this.root, this.followSymlinks);
    try {
      return new Uint8Array(await handle.readFile());
    } finally {
      await handle.close();
    }
  }

  async exists(requested: string): Promise<boolean> {
    try {
      const abs = await this.resolveInside(requested);
      await fsp.access(abs);
      return true;
    } catch (error) {
      if (isMissingPath(error)) return false;
      throw error;
    }
  }

  async stat(requested: string): Promise<FileStat> {
    const abs = await this.resolveInside(requested);
    const handle = await openReadOnly(abs, this.root, this.followSymlinks);
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile()) return toFileStat(abs, before);
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      if (!sameStatIdentity(before, after)) throw new FileVersionConflictError(requested);
      let pathStats: BigIntStats;
      try {
        pathStats = await fsp.stat(abs, { bigint: true });
      } catch (error) {
        if (isLoopError(error)) throw new PathEscapeError(abs, this.root);
        throw error;
      }
      if (!sameFileIdentity(after, pathStats)) throw new FileVersionConflictError(requested);
      return toFileStat(abs, after, contentHash(bytes));
    } finally {
      await handle.close();
    }
  }

  async write(requested: string, content: string): Promise<void> {
    const abs = await this.resolveInside(requested);
    await withPathMutationLock(abs, async () => {
      let original: string | null = null;
      let expectedFingerprint: FileFingerprint | null = null;
      try {
        const current = await this.readResolvedWithStat(abs);
        original = current.content;
        expectedFingerprint = toFingerprint(current.stat);
      } catch (error) {
        if (!isMissingPath(error)) throw error;
      }
      await this.commitMutation(abs, original, content, expectedFingerprint);
    });
  }

  async remove(requested: string, expectedContent: string): Promise<void> {
    const abs = await this.resolveInside(requested);
    await withPathMutationLock(abs, async () => {
      const current = await this.readResolvedWithStat(abs);
      if (current.content !== expectedContent) throw new FileVersionConflictError(requested);
      const journal = this.mutationJournal;
      if (this.requireMutationJournal && journal === null) {
        throw new MissingFileMutationJournalError();
      }
      const expected = toFingerprint(current.stat);
      await assertExpectedVersion(abs, expected);
      if (journal) {
        await journal.recordPreImage({
          path: this.relativeToRoot(abs),
          prevContent: current.content,
          nextContent: null,
        });
      }
      await assertExpectedVersion(abs, expected);
      if (this.mutationBrokerPath !== null) {
        await runMutationBroker(this.mutationBrokerPath, {
          root: this.root,
          path: this.relativeToRoot(abs),
          operation: 'remove',
          expected,
          content: '',
        });
      } else {
        // Fallback conditional remove: backup-link the target inode,
        // verify, unlink, verify again. An in-place writer racing the
        // unlink changes the backup inode and is restored by name.
        const backup = `${abs}.helion-bak-${process.pid}-${randomBytes(8).toString('hex')}`;
        await fsp.link(abs, backup);
        let backupLinked = true;
        try {
          const before = await fingerprintLax(backup);
          if (before === null || !sameBackupFingerprint(expected, before)) {
            throw new FileVersionConflictError(requested);
          }
          await fsp.unlink(abs);
          const after = await fingerprintLax(backup);
          if (after !== null && sameBackupFingerprint(expected, after)) {
            await fsp.unlink(backup).catch(() => {});
            backupLinked = false;
          } else {
            await fsp.link(backup, abs).catch(() => {});
            throw new FileVersionConflictError(requested);
          }
        } catch (error) {
          if (backupLinked) await fsp.unlink(backup).catch(() => {});
          throw error;
        }
      }
      if (process.platform !== 'win32') {
        const dir = await fsp.open(path.dirname(abs), 'r').catch(() => null);
        if (dir !== null) {
          try {
            await dir.sync();
          } catch {
            // Match atomicWrite: some filesystems do not support directory fsync.
          } finally {
            await dir.close();
          }
        }
      }
    });
  }

  async applyEdit(
    edit: FileEdit,
    options: { expectedFingerprint?: FileFingerprint | null } = {},
  ): Promise<EditResult> {
    const abs = await this.resolveInside(edit.path);
    return withPathMutationLock(abs, async () => {
      let current: { content: string; stat: FileStat } | null = null;
      try {
        current = await this.readResolvedWithStat(abs);
      } catch (error) {
        if (!isMissingPath(error)) throw error;
      }
      if (Object.hasOwn(options, 'expectedFingerprint')) {
        const expected = options.expectedFingerprint ?? null;
        const actual = current ? toFingerprint(current.stat) : null;
        if (
          expected === null
            ? actual !== null
            : actual === null || !sameFingerprint(expected, actual)
        ) {
          throw new FileVersionConflictError(edit.path);
        }
      }
      const fileExists = current !== null;
      const original = current?.content ?? '';
      const expectedFingerprint = current ? toFingerprint(current.stat) : null;
      const result = applyEdit(original, edit, fileExists);
      if (!result.ok) return result;
      await this.commitMutation(
        abs,
        fileExists ? original : null,
        result.newContent,
        expectedFingerprint,
      );
      return result;
    });
  }

  private async readResolvedWithStat(abs: string): Promise<{ content: string; stat: FileStat }> {
    const handle = await openReadOnly(abs, this.root, this.followSymlinks);
    try {
      const stats = await handle.stat({ bigint: true });
      const bytes = await handle.readFile();
      const afterRead = await handle.stat({ bigint: true });
      if (!sameStatIdentity(stats, afterRead)) throw new FileVersionConflictError(abs);
      const content = bytes.toString('utf8');
      return { content, stat: toFileStat(abs, afterRead, contentHash(bytes)) };
    } finally {
      await handle.close();
    }
  }

  /**
   * The single controlled mutation commit. The pre-image goes to the journal
   * first and is awaited; a journal failure leaves the disk untouched.
   */
  private async commitMutation(
    abs: string,
    prevContent: string | null,
    nextContent: string,
    expectedFingerprint?: FileFingerprint | null,
  ): Promise<void> {
    const journal = this.mutationJournal;
    if (this.requireMutationJournal && journal === null) {
      throw new MissingFileMutationJournalError();
    }
    await assertExpectedVersion(abs, expectedFingerprint);
    if (journal) {
      await journal.recordPreImage({
        path: this.relativeToRoot(abs),
        prevContent,
        nextContent,
      });
    }
    if (this.mutationBrokerPath !== null) {
      await runMutationBroker(this.mutationBrokerPath, {
        root: this.root,
        path: this.relativeToRoot(abs),
        operation: 'write',
        expected: expectedFingerprint ?? null,
        content: nextContent,
      });
    } else {
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await atomicWrite(abs, nextContent, expectedFingerprint);
    }
  }

  private relativeToRoot(abs: string): string {
    const rel = path.relative(this.root, abs);
    return rel === '' ? abs : rel.split(path.sep).join('/');
  }

  async list(
    dir: string,
    opts: { ignore?: string[]; includeHidden?: boolean } = {},
  ): Promise<FileEntry[]> {
    const abs = await this.resolveInside(dir);
    const entries: FileEntry[] = [];
    const rootRel = path.relative(this.root, abs).split(path.sep).join('/');
    const startRel = rootRel === '' ? '' : rootRel;
    await this.walk(abs, startRel, entries, 0, 8, opts);
    return entries;
  }

  private async walk(
    absDir: string,
    relDir: string,
    out: FileEntry[],
    depth: number,
    maxDepth: number,
    opts: { ignore?: string[]; includeHidden?: boolean },
  ): Promise<void> {
    if (depth > maxDepth) return;
    let names: string[];
    try {
      names = await fsp.readdir(absDir);
    } catch {
      return;
    }
    names.sort();
    for (const name of names) {
      if (!opts.includeHidden && name.startsWith('.')) continue;
      const abs = path.join(absDir, name);
      const rel = relDir ? `${relDir}/${name}` : name;
      let stats: Stats;
      try {
        stats = await fsp.lstat(abs);
      } catch {
        continue;
      }
      const isSymlink = stats.isSymbolicLink();
      const isDir = isSymlink ? false : stats.isDirectory();
      const isFile = isSymlink ? false : stats.isFile();
      if (isSymlink && !this.followSymlinks) continue;
      if (this.ignore.ignores(abs, this.root, isDir)) continue;
      out.push({ path: rel, isDirectory: isDir, isFile, isSymlink });
      if (isDir) await this.walk(abs, rel, out, depth + 1, maxDepth, opts);
    }
  }
}

function bundledMutationBrokerPath(): string | null {
  const executableName = path.basename(process.execPath).toLowerCase();
  if (!executableName.startsWith('helion')) return null;
  const brokerName = process.platform === 'win32' ? 'helion-sandbox.exe' : 'helion-sandbox';
  return path.join(path.dirname(process.execPath), brokerName);
}

/**
 * POSIX `O_NOFOLLOW` surfaces a swapped-in symlink as raw `ELOOP` from
 * the open itself, before any jailed revalidation runs. That is a
 * traversal refusal, not an unrelated I/O error: normalize it to
 * PathEscapeError at the boundary (the underlying errno stays visible
 * in the message cause chain via the caller's catch inspection).
 */
function isLoopError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ELOOP'
  );
}

async function openReadOnly(abs: string, root = path.dirname(abs), followSymlinks = false) {
  const flags =
    process.platform === 'win32'
      ? 'r'
      : constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let handle: Awaited<ReturnType<typeof fsp.open>>;
  try {
    handle = await fsp.open(abs, flags);
  } catch (error) {
    if (isLoopError(error)) throw new PathEscapeError(abs, root);
    throw error;
  }
  try {
    const stats = await handle.stat({ bigint: true });
    if (stats.isFile() && stats.nlink > 1n) {
      throw new PathEscapeError(abs, root);
    }
    try {
      await resolveReal(abs, root, { allowAbsolute: true, followSymlinks });
      const pathStats = await fsp.stat(abs, { bigint: true });
      if (!sameFileIdentity(stats, pathStats)) throw new FileVersionConflictError(abs);
    } catch (error) {
      if (isLoopError(error)) throw new PathEscapeError(abs, root);
      if (isMissingPath(error)) throw new FileVersionConflictError(abs);
      throw error;
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function sameFileIdentity(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.isFile() === b.isFile();
}

function toFileStat(abs: string, s: Stats | BigIntStats, digest?: string): FileStat {
  return {
    path: abs,
    size: Number(s.size),
    mtimeMs: Number(s.mtimeMs),
    ctimeMs: Number(s.ctimeMs),
    ...(typeof s.dev === 'bigint' ? { dev: s.dev.toString() } : {}),
    ...(typeof s.ino === 'bigint' ? { ino: s.ino.toString() } : {}),
    ...(digest !== undefined ? { contentHash: digest } : {}),
    isFile: s.isFile(),
    isDirectory: s.isDirectory(),
    isSymlink: s.isSymbolicLink(),
  };
}

function isMissingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function toFingerprint(stat: FileStat): FileFingerprint {
  return {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    ctimeMs: stat.ctimeMs,
    ...(stat.dev !== undefined ? { dev: stat.dev } : {}),
    ...(stat.ino !== undefined ? { ino: stat.ino } : {}),
    ...(stat.contentHash !== undefined ? { contentHash: stat.contentHash } : {}),
  };
}

/**
 * Backup-name comparison: creating the backup hard link itself updates the
 * inode ctime, so ctime cannot be part of the backup fingerprint. Size,
 * mtime, identity, and the content hash still detect in-place writers.
 */
function sameBackupFingerprint(expected: FileFingerprint, actual: FileFingerprint): boolean {
  return (
    expected.mtimeMs === actual.mtimeMs &&
    expected.size === actual.size &&
    (expected.dev === undefined || actual.dev === undefined || expected.dev === actual.dev) &&
    (expected.ino === undefined || actual.ino === undefined || expected.ino === actual.ino) &&
    (expected.contentHash === undefined || expected.contentHash === actual.contentHash)
  );
}

function sameFingerprint(expected: FileFingerprint, actual: FileFingerprint): boolean {
  return (
    expected.mtimeMs === actual.mtimeMs &&
    expected.size === actual.size &&
    expected.ctimeMs === actual.ctimeMs &&
    (expected.dev === undefined || actual.dev === undefined || expected.dev === actual.dev) &&
    (expected.ino === undefined || actual.ino === undefined || expected.ino === actual.ino) &&
    (expected.contentHash === undefined || expected.contentHash === actual.contentHash)
  );
}

async function atomicWrite(
  abs: string,
  content: string,
  expectedFingerprint?: FileFingerprint | null,
): Promise<void> {
  // Preserve the target's mode (and ownership where the platform allows):
  // the replacement file is created fresh by the rename, and without this a
  // rewritten script would lose its executable bit.
  let prev: BigIntStats | null;
  try {
    prev = await fsp.stat(abs, { bigint: true });
  } catch (error) {
    if (!isMissingPath(error)) throw error;
    prev = null;
  }
  if (expectedFingerprint !== undefined) {
    const actual = prev ? await fingerprintOnDisk(abs) : null;
    if (
      expectedFingerprint === null
        ? actual !== null
        : actual === null || !sameFingerprint(expectedFingerprint, actual)
    ) {
      throw new FileVersionConflictError(abs);
    }
  }
  const mode = prev !== null ? Number(prev.mode & 0o777n) : 0o600;
  const tmp = `${abs}.helion-tmp-${process.pid}-${randomBytes(8).toString('hex')}`;
  const handle = await fsp.open(tmp, 'wx', mode);
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } catch (err) {
    await handle.close().catch(() => {});
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
  await handle.close();
  if (expectedFingerprint === null) {
    try {
      // link() publishes the fully-written temp file only if the target is
      // still absent. rename() would replace a file created after the last
      // fingerprint check, losing another process's data.
      await fsp.link(tmp, abs);
    } catch (error) {
      await fsp.unlink(tmp).catch(() => {});
      if (
        error instanceof Error &&
        ['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')
      ) {
        throw new FileVersionConflictError(abs);
      }
      throw error;
    }
    await fsp.unlink(tmp).catch(() => {});
    await syncParentDirectory(abs);
    return;
  }
  // Conditional existing-file publish without the native broker: link a
  // backup name for the current target inode in the same directory and
  // fingerprint it before and after the rename. An in-place external
  // writer changes that inode, so a post-rename mismatch restores their
  // content over ours and reports a conflict instead of losing it. (A
  // rename-replacing writer in the final window remains a documented
  // residual of this fallback; the compiled product uses the broker.)
  const expectedVersion = expectedFingerprint;
  if (expectedVersion === undefined || expectedVersion === null) {
    await fsp.unlink(tmp).catch(() => {});
    throw new FileVersionConflictError(abs);
  }
  const backup = `${abs}.helion-bak-${process.pid}-${randomBytes(8).toString('hex')}`;
  let backupLinked = false;
  try {
    await fsp.link(abs, backup);
    backupLinked = true;
    const before = await fingerprintLax(backup);
    if (before === null || !sameBackupFingerprint(expectedVersion, before)) {
      throw new FileVersionConflictError(abs);
    }
    try {
      await fsp.rename(tmp, abs);
    } catch (err) {
      // Windows AV/indexers briefly lock new files: retry once on EPERM.
      if ((err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
      await sleep(50);
      await fsp.rename(tmp, abs);
    }
    const after = await fingerprintLax(backup);
    if (after === null || !sameBackupFingerprint(expectedVersion, after)) {
      await fsp.rename(backup, abs);
      backupLinked = false;
      throw new FileVersionConflictError(abs);
    }
    await fsp.unlink(backup).catch(() => {});
    backupLinked = false;
  } catch (err) {
    if (backupLinked) await fsp.unlink(backup).catch(() => {});
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
  if (prev !== null) {
    // The mode the tmp file received passes through umask; restore the exact
    // bits. Ownership needs privilege on POSIX — best-effort, never fatal.
    await fsp.chmod(abs, Number(prev.mode & 0o777n)).catch(() => {});
    if (process.platform !== 'win32') {
      await fsp.chown(abs, Number(prev.uid), Number(prev.gid)).catch(() => {});
    }
  }
  if (process.platform !== 'win32') {
    await syncParentDirectory(abs);
  }
}

async function syncParentDirectory(abs: string): Promise<void> {
  // Sync the directory entry so the create/rename itself survives a crash.
  const dir = await fsp.open(path.dirname(abs), 'r').catch(() => null);
  if (dir === null) return;
  try {
    await dir.sync();
  } catch {
    // Directory fsync is unsupported on some filesystems.
  } finally {
    await dir.close();
  }
}

async function assertExpectedVersion(
  abs: string,
  expectedFingerprint: FileFingerprint | null | undefined,
): Promise<void> {
  if (expectedFingerprint === undefined) return;
  let current: BigIntStats | null;
  try {
    current = await fsp.stat(abs, { bigint: true });
  } catch (error) {
    if (!isMissingPath(error)) throw error;
    current = null;
  }
  const actual = current ? await fingerprintOnDisk(abs) : null;
  if (
    expectedFingerprint === null
      ? actual !== null
      : actual === null || !sameFingerprint(expectedFingerprint, actual)
  ) {
    throw new FileVersionConflictError(abs);
  }
}

/**
 * Fingerprint a path known to be a hard-link backup of a workspace file.
 * Unlike `fingerprintOnDisk`, a link count above one is expected here (it
 * is the backup name itself), so containment/nlink rejection is skipped;
 * identity stability across the read is still required.
 */
async function fingerprintLax(abs: string): Promise<FileFingerprint | null> {
  let handle: Awaited<ReturnType<typeof fsp.open>> | undefined;
  try {
    handle = await fsp.open(abs, 'r');
    const before = await handle.stat({ bigint: true });
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    if (!sameStatIdentity(before, after)) throw new FileVersionConflictError(abs);
    return toFingerprint(toFileStat(abs, after, contentHash(bytes)));
  } catch (error) {
    if (isMissingPath(error)) return null;
    throw error;
  } finally {
    await handle?.close();
  }
}

async function fingerprintOnDisk(abs: string): Promise<FileFingerprint | null> {
  let handle: Awaited<ReturnType<typeof fsp.open>> | undefined;
  try {
    handle = await openReadOnly(abs);
    const before = await handle.stat({ bigint: true });
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    if (!sameStatIdentity(before, after)) throw new FileVersionConflictError(abs);
    const pathStat = await fsp.stat(abs, { bigint: true });
    if (pathStat.dev !== after.dev || pathStat.ino !== after.ino) {
      throw new FileVersionConflictError(abs);
    }
    return toFingerprint(toFileStat(abs, after, contentHash(bytes)));
  } catch (error) {
    if (isLoopError(error)) throw new PathEscapeError(abs, path.dirname(abs));
    if (isMissingPath(error)) return null;
    throw error;
  } finally {
    await handle?.close();
  }
}

function contentHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function sameStatIdentity(a: BigIntStats, b: BigIntStats): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const mutationTails = new Map<string, Promise<void>>();

async function withPathMutationLock<T>(abs: string, mutate: () => Promise<T>): Promise<T> {
  const key = process.platform === 'win32' ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  const previous = mutationTails.get(key) ?? Promise.resolve();
  let release = (): void => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  mutationTails.set(key, tail);
  await previous;
  try {
    return await mutate();
  } finally {
    release();
    if (mutationTails.get(key) === tail) mutationTails.delete(key);
  }
}
