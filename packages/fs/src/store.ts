import { type Stats, promises as fsp } from 'node:fs';
import path from 'node:path';
import { type EditResult, type FileEdit, applyEdit } from './edit.js';
import { type FileEntry, IgnoreMatcher, defaultIgnoreRules } from './ignore.js';
import type { FileMutationJournal } from './journal.js';
import { resolveReal, resolveWithin } from './path-jail.js';

export type FileStat = {
  path: string;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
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

export class FileStore {
  /**
   * Concurrency note: this store performs no per-file locking — concurrent
   * writes to the same path are last-writer-wins at the `rename` step (each
   * write itself is atomic, so readers never see a torn file). Same-file
   * parallelism is prevented one layer up by the agent scheduler
   * (`executionBatches` keeps conflicting paths in separate sequential
   * batches, comparing normalized paths). Direct `FileStore` users with their
   * own concurrency must serialize same-path writes themselves.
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
    const matcher = await IgnoreMatcher.fromProject(root);
    matcher.add(defaultIgnoreRules());
    if (extraIgnores.length > 0) matcher.add(extraIgnores);
    return new FileStore(path.resolve(root), matcher);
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
    const abs = await this.resolveInside(requested);
    return fsp.readFile(abs, 'utf8');
  }

  /**
   * One consistent observation of a file: the content and the stat come from
   * the same open handle, so the grounding tracker can record the exact
   * version the model was shown. A separate read-then-stat would bless the
   * write with a *newer* mtime than the content it actually saw.
   */
  async readWithStat(requested: string): Promise<{ content: string; stat: FileStat }> {
    const abs = await this.resolveInside(requested);
    const handle = await fsp.open(abs, 'r');
    try {
      const stats = await handle.stat();
      const content = await handle.readFile('utf8');
      return { content, stat: toFileStat(abs, stats) };
    } finally {
      await handle.close();
    }
  }

  async readBytes(requested: string): Promise<Uint8Array> {
    const abs = await this.resolveInside(requested);
    return new Uint8Array(await fsp.readFile(abs));
  }

  async exists(requested: string): Promise<boolean> {
    try {
      const abs = await this.resolveInside(requested);
      await fsp.access(abs);
      return true;
    } catch {
      return false;
    }
  }

  async stat(requested: string): Promise<FileStat> {
    const abs = await this.resolveInside(requested);
    const stats = await fsp.lstat(abs);
    return toFileStat(abs, stats);
  }

  async write(requested: string, content: string): Promise<void> {
    const abs = await this.resolveInside(requested);
    const fileExists = await this.pathExists(abs);
    const original = fileExists ? await fsp.readFile(abs, 'utf8') : null;
    await this.commitMutation(abs, original, content);
  }

  async applyEdit(edit: FileEdit): Promise<EditResult> {
    const abs = await this.resolveInside(edit.path);
    const fileExists = await this.pathExists(abs);
    const original = fileExists ? await fsp.readFile(abs, 'utf8') : '';
    const result = applyEdit(original, edit, fileExists);
    if (!result.ok) return result;
    await this.commitMutation(abs, fileExists ? original : null, result.newContent);
    return result;
  }

  /**
   * The single controlled mutation commit. The pre-image goes to the journal
   * first and is awaited; a journal failure leaves the disk untouched.
   */
  private async commitMutation(
    abs: string,
    prevContent: string | null,
    nextContent: string,
  ): Promise<void> {
    const journal = this.mutationJournal;
    if (journal) {
      await journal.recordPreImage({
        path: this.relativeToRoot(abs),
        prevContent,
        nextContent,
      });
    }
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await atomicWrite(abs, nextContent);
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

  private async pathExists(abs: string): Promise<boolean> {
    try {
      await fsp.access(abs);
      return true;
    } catch {
      return false;
    }
  }
}

function toFileStat(abs: string, s: Stats): FileStat {
  return {
    path: abs,
    size: s.size,
    mtimeMs: s.mtimeMs,
    ctimeMs: s.ctimeMs,
    isFile: s.isFile(),
    isDirectory: s.isDirectory(),
    isSymlink: s.isSymbolicLink(),
  };
}

async function atomicWrite(abs: string, content: string): Promise<void> {
  // Preserve the target's mode (and ownership where the platform allows):
  // the replacement file is created fresh by the rename, and without this a
  // rewritten script would lose its executable bit.
  const prev = await fsp.stat(abs).catch(() => null);
  const mode = prev !== null ? prev.mode & 0o777 : undefined;
  const tmp = `${abs}.helion-tmp-${process.pid}-${Date.now().toString(36)}`;
  const handle = await fsp.open(tmp, 'w', mode);
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fsp.rename(tmp, abs);
  } catch (err) {
    // Windows AV/indexers briefly lock new files: retry once on EPERM before
    // giving up, and never leave the orphan tmp behind on any failure.
    if ((err as NodeJS.ErrnoException).code === 'EPERM') {
      await sleep(50);
      try {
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
    await fsp.chmod(abs, prev.mode & 0o777).catch(() => {});
    if (process.platform !== 'win32') {
      await fsp.chown(abs, prev.uid, prev.gid).catch(() => {});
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
