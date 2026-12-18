// Parallel repo-map builder.
//
// The legacy repo-map in packages/repo-map walks and parses files sequentially
// and caps at 500 files. This module:
//   - walks the tree with `fdir` (fast, ignore-aware)
//   - extracts symbols with a bounded concurrency pool
//   - keeps a metadata-and-content-digest cache so unchanged files are skipped
//   - supports ranking + rendering for context injection
//
// This TypeScript implementation is the supported product path (`scan_repo`).

import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSensitivePath } from '@helion/security';
import { fdir } from 'fdir';

export type SymbolKind =
  | 'function'
  | 'class'
  | 'method'
  | 'const'
  | 'type'
  | 'interface'
  | 'enum'
  | 'variable'
  | 'import'
  | 'export';

export type SymbolInfo = {
  name: string;
  kind: SymbolKind;
  file: string;
  line: number;
  signature: string;
};

export type RankedSymbol = SymbolInfo & { score: number };

export type RepoMapOptions = {
  root: string;
  maxEntries?: number;
  includeGlobs?: string[];
  excludeDirs?: string[];
  concurrency?: number;
  useCache?: boolean;
  cacheDir?: string;
};

const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_CONCURRENCY = 32;

const DEFAULT_EXCLUDE_DIRS = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  'target',
  '.venv',
  'vendor',
  '.terraform',
  '.helion',
];

const SUPPORTED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.php',
]);

const SYMBOL_PATTERNS: Array<{ kind: SymbolKind; regex: RegExp }> = [
  { kind: 'class', regex: /^(?:export\s+)?(?:abstract\s+)?class\s+([A-Z][A-Za-z0-9_]*)/ },
  { kind: 'interface', regex: /^(?:export\s+)?interface\s+([A-Z][A-Za-z0-9_]*)/ },
  { kind: 'type', regex: /^(?:export\s+)?type\s+([A-Z][A-Za-z0-9_]*)/ },
  { kind: 'enum', regex: /^(?:export\s+)?(?:const\s+)?enum\s+([A-Z][A-Za-z0-9_]*)/ },
  { kind: 'function', regex: /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*[<(]/ },
  {
    kind: 'function',
    regex:
      /^(?:export\s+)?(?:async\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s+)?(?:function|\()/,
  },
  {
    kind: 'function',
    regex:
      /^(?:export\s+)?(?:async\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s+)?\([^)]*\)\s*=>\s*/,
  },
  {
    kind: 'const',
    regex: /^(?:export\s+)?const\s+([A-Z][A-Za-z0-9_]*|DEFAULT_[A-Z_]+)\s*(?::\s*[^=]+)?=\s*/,
  },
  {
    kind: 'method',
    regex:
      /^\s+(?:public\s+|private\s+|protected\s+|static\s+|async\s+|abstract\s+)*([A-Za-z_$][\w$]*)\s*[<(]/,
  },
];

export async function walkFiles(
  root: string,
  opts: { excludeDirs?: string[] } = {},
): Promise<string[]> {
  const exclude = new Set(opts.excludeDirs ?? DEFAULT_EXCLUDE_DIRS);
  const api = new fdir()
    .withFullPaths()
    .withDirs()
    .exclude((dirName: string) => exclude.has(dirName))
    .filter((filePath: string) => SUPPORTED_EXTENSIONS.has(path.extname(filePath)));
  return (await api.crawl(root).withPromise()) as string[];
}

async function readGitignore(root: string): Promise<string[]> {
  try {
    return (await fsp.readFile(path.join(root, '.gitignore'), 'utf8'))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('!'));
  } catch {
    return [];
  }
}

function isGitIgnored(patterns: string[], relPath: string): boolean {
  const base = relPath.split('/').pop() ?? relPath;
  for (const raw of patterns) {
    const anchored = raw.startsWith('/');
    const pattern = raw.replace(/^\//, '').replace(/\/$/, '');
    if (pattern.length === 0) continue;
    if (anchored) {
      if (relPath === pattern || relPath.startsWith(`${pattern}/`)) return true;
      continue;
    }
    if (base === pattern || relPath.startsWith(`${pattern}/`) || relPath.includes(`/${pattern}/`)) {
      return true;
    }
  }
  return false;
}

export async function extractSymbolsFromFile(file: string): Promise<SymbolInfo[]> {
  try {
    return extractSymbols(file, await fsp.readFile(file, 'utf8'));
  } catch {
    return [];
  }
}

function extractSymbols(file: string, content: string): SymbolInfo[] {
  const symbols: SymbolInfo[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    for (const { kind, regex } of SYMBOL_PATTERNS) {
      const m = line.match(regex);
      if (m?.[1]) {
        symbols.push({
          name: m[1],
          kind,
          file,
          line: i + 1,
          signature: line.trim().slice(0, 120),
        });
        break;
      }
    }
  }
  return symbols;
}

type CacheEntry = {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
  contentHash: string;
  symbols: SymbolInfo[];
};

type CacheFile = {
  version: number;
  root: string;
  files: Record<string, CacheEntry>;
};

const CACHE_VERSION = 3;

/** Files modified within this window still get a content-digest check. */
const RECENT_WRITE_MS = 2_000;

function defaultCacheDir(root: string): string {
  const base = path.join(os.tmpdir(), 'helion-repomap');
  return path.join(base, stableHash(root));
}

function stableHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function loadCache(cachePath: string, root: string): Promise<Map<string, CacheEntry>> {
  try {
    const raw = await fsp.readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as CacheFile;
    if (parsed.version !== CACHE_VERSION || parsed.root !== root) return new Map();
    return new Map(Object.entries(parsed.files));
  } catch {
    return new Map();
  }
}

async function saveCache(
  cachePath: string,
  root: string,
  files: Map<string, CacheEntry>,
): Promise<void> {
  const data: CacheFile = { version: CACHE_VERSION, root, files: Object.fromEntries(files) };
  const tmp = `${cachePath}.tmp-${process.pid}`;
  await fsp.mkdir(path.dirname(cachePath), { recursive: true });
  await fsp.writeFile(tmp, JSON.stringify(data), 'utf8');
  await fsp.rename(tmp, cachePath).catch(() => {});
}

export async function buildRepoMap(opts: RepoMapOptions): Promise<SymbolInfo[]> {
  const root = opts.root;
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const concurrency = opts.concurrency ?? DEFAULT_CONCURRENCY;
  const useCache = opts.useCache ?? true;

  const cacheDir = opts.cacheDir ?? defaultCacheDir(root);
  const cachePath = path.join(cacheDir, 'cache.json');
  const cache = useCache ? await loadCache(cachePath, root) : new Map<string, CacheEntry>();

  const [walkedFiles, gitignore] = await Promise.all([
    walkFiles(root, opts.excludeDirs ? { excludeDirs: opts.excludeDirs } : {}),
    readGitignore(root),
  ]);
  const files = walkedFiles.filter((file) => {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    return !isSensitivePath(relative) && !isGitIgnored(gitignore, relative);
  });
  const currentFiles = new Set(files);
  let cacheDirty = false;
  for (const cachedFile of cache.keys()) {
    if (!currentFiles.has(cachedFile)) {
      cache.delete(cachedFile);
      cacheDirty = true;
    }
  }

  // Metadata avoids reparsing ordinary changes; a content digest catches
  // same-size edits made within the filesystem timestamp resolution.
  const classified = await mapLimit(files, concurrency, async (file) => {
    try {
      const stat = await fsp.stat(file);
      const entry = cache.get(file);
      if (
        !entry ||
        entry.mtimeMs !== stat.mtimeMs ||
        entry.ctimeMs !== stat.ctimeMs ||
        entry.size !== stat.size
      ) {
        return { stale: {} } as const;
      }
      // Metadata match is conclusive except for files modified within the
      // filesystem timestamp-resolution window, where a same-size edit can
      // keep the old mtime. Those recent files still get the digest check;
      // older unchanged files skip the read+hash entirely — that is what
      // makes the warm path faster than cold.
      if (Date.now() - stat.mtimeMs > RECENT_WRITE_MS) {
        return { fresh: entry.symbols } as const;
      }
      const content = await fsp.readFile(file, 'utf8');
      const contentHash = createHash('sha256').update(content).digest('hex');
      if (entry.contentHash === contentHash) {
        return { fresh: entry.symbols } as const;
      }
      return {
        stale: { content, contentHash, size: Buffer.byteLength(content, 'utf8') },
      } as const;
    } catch {
      return {} as const;
    }
  });
  const stale: Array<{
    file: string;
    content?: string;
    contentHash?: string;
    size?: number;
  }> = [];
  const freshSymbols: SymbolInfo[] = [];
  for (let i = 0; i < files.length; i++) {
    const result = classified[i];
    if (result?.fresh) freshSymbols.push(...result.fresh);
    else if (result?.stale) stale.push({ file: files[i]!, ...result.stale });
  }

  const parsed = await mapLimit(
    stale,
    concurrency,
    async ({ file, content: cachedContent, contentHash: cachedHash, size: cachedSize }) => {
      let content: string;
      try {
        content = cachedContent ?? (await fsp.readFile(file, 'utf8'));
      } catch {
        return [];
      }
      const contentHash = cachedHash ?? createHash('sha256').update(content).digest('hex');
      const symbols = extractSymbols(file, content);
      try {
        const latestStat = await fsp.stat(file);
        cacheDirty = true;
        cache.set(file, {
          mtimeMs: latestStat.mtimeMs,
          ctimeMs: latestStat.ctimeMs,
          size: cachedSize ?? Buffer.byteLength(content, 'utf8'),
          contentHash,
          symbols,
        });
      } catch {
        /* leave uncached */
      }
      return symbols;
    },
  );

  const allSymbols = [...freshSymbols, ...parsed.flat()];
  if (useCache && cacheDirty) await saveCache(cachePath, root, cache);

  // Preserve the legacy behavior of capping the number of source files scanned.
  const fileOrder = [...new Set(allSymbols.map((s) => s.file))];
  const capped = fileOrder.slice(0, maxEntries);
  const cappedSet = new Set(capped);
  return allSymbols.filter((s) => cappedSet.has(s.file));
}

export function rankSymbols(
  symbols: SymbolInfo[],
  relevance: { recentFiles?: Set<string>; recencyBoost?: Map<string, number> } = {},
  maxEntries: number = DEFAULT_MAX_ENTRIES,
): RankedSymbol[] {
  const counts = new Map<string, number>();
  for (const s of symbols) {
    const key = `${s.kind}:${s.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const recentFiles = relevance.recentFiles ?? new Set<string>();
  const recencyBoost = relevance.recencyBoost ?? new Map<string, number>();

  const scored: RankedSymbol[] = symbols.map((s) => {
    const key = `${s.kind}:${s.name}`;
    const referenceCount = counts.get(key) ?? 0;
    let score = referenceCount * 2;
    if (recentFiles.has(s.file)) score += 10;
    score += recencyBoost.get(s.file) ?? 0;
    if (s.kind === 'class' || s.kind === 'interface') score += 1;
    return { ...s, score };
  });

  const byFile = new Map<string, RankedSymbol[]>();
  for (const s of scored) {
    const list = byFile.get(s.file) ?? [];
    list.push(s);
    byFile.set(s.file, list);
  }

  const fileScores = new Map<string, number>();
  for (const [file, list] of byFile) {
    const top = list.sort((a, b) => b.score - a.score).slice(0, 3);
    const sum = top.reduce((acc, s) => acc + s.score, 0);
    fileScores.set(file, sum);
  }

  const files = Array.from(fileScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([f]) => f);

  const picked: RankedSymbol[] = [];
  for (const f of files) {
    const list = (byFile.get(f) ?? []).sort((a, b) => b.score - a.score).slice(0, 3);
    picked.push(...list);
    if (picked.length >= maxEntries) break;
  }
  return picked.slice(0, maxEntries);
}

export function formatRepoMap(symbols: RankedSymbol[]): string {
  if (symbols.length === 0) return '';
  const byFile = new Map<string, RankedSymbol[]>();
  for (const s of symbols) {
    const list = byFile.get(s.file) ?? [];
    list.push(s);
    byFile.set(s.file, list);
  }
  const lines: string[] = [];
  for (const [file, list] of byFile) {
    lines.push(`${file}:`);
    for (const s of list) {
      const sig = s.signature.length > 80 ? `${s.signature.slice(0, 77)}...` : s.signature;
      lines.push(`  ${s.kind} ${s.name} (L${s.line})  ${sig}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      const item = items[i];
      if (item === undefined) continue;
      results[i] = await fn(item);
    }
  });
  await Promise.all(workers);
  return results;
}
