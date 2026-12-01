import { createHash, randomBytes } from 'node:crypto';
import { constants, type BigIntStats, type Stats, promises as fsp } from 'node:fs';
import path from 'node:path';
import { type EditResult, type FileEdit, applyEdit } from './edit.js';
import type { FileFingerprint } from './grounding.js';
import { type FileEntry, IgnoreMatcher, defaultIgnoreRules } from './ignore.js';
import type { FileMutationJournal } from './journal.js';
import { resolveReal, resolveWithin } from './path-jail.js';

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
  /**
   * When set, every mutation records its pre-image through this journal and
   * the mutation is refused when the journal fails. The recoverability the
   * architecture promises is only real when the journal is wired, so product
   * surfaces (chat, run, headless, daemon) attach the session's journal.
   */
  mutationJournal?: FileMutationJournal;
};

export class FileVersionConflictError extends Error {
  constructor(public readonly path: string) {
    super(`File changed since it was read: ${path}`);
    this.name = 'FileVersionConflictError';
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

  constructor(
    public readonly root: string,
    public ignore: IgnoreMatcher,
    options: Partial<FileStoreOptions> = {},
  ) {
    this.followSymlinks = options.followSymlinks ?? false;
    this.mutationJournal = options.mutationJournal ?? null;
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
    const handle = await openReadOnly(abs);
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
    const handle = await openReadOnly(abs);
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
    const metadata = await fsp.stat(abs, { bigint: true });
    if (metadata.isDirectory()) return toFileStat(abs, metadata);
    return (await this.readResolvedWithStat(abs)).stat;
  }

  async write(requested: string, content: string): Promise<void> {
    const abs = await this.resolveInside(requested);
    await withPathMutationLock(abs, async () => {
      let original: string | null = null;
      try {
        original = (await this.readResolvedWithStat(abs)).content;
      } catch (error) {
        if (!isMissingPath(error)) throw error;
      }
      await this.commitMutation(abs, original, content);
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
      const result = applyEdit(original, edit, fileExists);
      if (!result.ok) return result;
      await this.commitMutation(
        abs,
        fileExists ? original : null,
        result.newContent,
        options.expectedFingerprint,
      );
      return result;
    });
  }

  private async readResolvedWithStat(abs: string): Promise<{ content: string; stat: FileStat }> {
    const handle = await openReadOnly(abs);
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
    await assertExpectedVersion(abs, expectedFingerprint);
    if (journal) {
      await journal.recordPreImage({
        path: this.relativeToRoot(abs),
        prevContent,
        nextContent,
      });
    }
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await atomicWrite(abs, nextContent, expectedFingerprint);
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

function openReadOnly(abs: string) {
  const flags =
    process.platform === 'win32' ? 'r' : constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  return fsp.open(abs, flags);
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
  try {
    await assertExpectedVersion(abs, expectedFingerprint);
    await fsp.rename(tmp, abs);
  } catch (err) {
    // Windows AV/indexers briefly lock new files: retry once on EPERM before
    // giving up, and never leave the orphan tmp behind on any failure.
    if ((err as NodeJS.ErrnoException).code === 'EPERM') {
      await sleep(50);
      try {
        await assertExpectedVersion(abs, expectedFingerprint);
        await fsp.rename(tmp, abs);
        return;
      } catch (retryErr) {
        await fsp.unlink(tmp).catch(() => {});
        throw retryErr;
      }
    }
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
    // Sync the parent directory so the rename itself survives a crash.
    const dir = await fsp.open(path.dirname(abs), 'r').catch(() => null);
    if (dir !== null) {
      try {
        await dir.sync();
      } catch {
        // Directory fsync is unsupported on some filesystems; the rename is
        // still ordered after the file's own sync either way.
      } finally {
        await dir.close();
      }
    }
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
