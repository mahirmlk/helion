import { type Stats, promises as fsp } from 'node:fs';
import path from 'node:path';
import { type EditResult, type FileEdit, applyEdit } from './edit.js';
import { type FileEntry, IgnoreMatcher, defaultIgnoreRules } from './ignore.js';
import { resolveReal, resolveWithin } from './path-jail.js';

export type FileStat = {
  path: string;
  size: number;
  mtimeMs: number;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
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
  constructor(
    public readonly root: string,
    public ignore: IgnoreMatcher,
    public readonly options: { followSymlinks: boolean } = { followSymlinks: false },
  ) {}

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
      followSymlinks: this.options.followSymlinks,
    });
  }

  async read(requested: string): Promise<string> {
    const abs = await this.resolveInside(requested);
    return fsp.readFile(abs, 'utf8');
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
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await atomicWrite(abs, content);
  }

  async applyEdit(edit: FileEdit): Promise<EditResult> {
    const abs = await this.resolveInside(edit.path);
    const fileExists = await this.pathExists(abs);
    const original = fileExists ? await fsp.readFile(abs, 'utf8') : '';
    const result = applyEdit(original, edit, fileExists);
    if (!result.ok) return result;
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await atomicWrite(abs, result.newContent);
    return result;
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
      if (isSymlink && !this.options.followSymlinks) continue;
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
    isFile: s.isFile(),
    isDirectory: s.isDirectory(),
    isSymlink: s.isSymbolicLink(),
  };
}

async function atomicWrite(abs: string, content: string): Promise<void> {
  const tmp = `${abs}.helion-tmp-${process.pid}-${Date.now().toString(36)}`;
  const handle = await fsp.open(tmp, 'w');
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
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
