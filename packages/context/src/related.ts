// Smart context inclusion (FEATURES.md #6).
//
// Before the agent asks, `RelatedFileResolver` auto-discovers files related to
// the ones already in context — via naming pairs (`foo.ts` -> `foo.test.ts`,
// `Component.tsx` -> `Component.css`), explicit references (imports/requires),
// and session-memory hits — and returns the top few capped at a token budget so
// the context window stays bounded.
//
// The resolver is pure: it operates on a `RepoSnapshot` provided by the caller,
// so it is trivially testable and has no filesystem or network access.

import type { Tokenizer } from './tokenizer.js';

export type RepoSnapshot = {
  /** Absolute-ish paths currently in the context window (the seeds). */
  inContext: string[];
  /** Every path in the repository, as `dir/name.ext`. */
  files: string[];
  /** Optional content lookup so we can rank by size and skip binary/big files. */
  readFile?: (path: string) => Promise<string | null>;
  /** Optional repo-map adjacency list: `path` -> related paths. */
  repoMap?: Map<string, string[]>;
  /** Optional paths previously opened/edited in this project (session memory). */
  sessionMemory?: string[];
  /** Optional tokenizer used to cap the budget. */
  tokenizer?: Tokenizer;
  /** Optional maximum number of related files to return. */
  maxFiles?: number;
  /** Optional token cap for the returned file contents. */
  maxTokens?: number;
};

export type RelatedFile = {
  path: string;
  /** How the file was discovered. */
  source: 'naming-pair' | 'repo-map' | 'reference' | 'session-memory';
  content: string | null;
};

export const MAX_FILES = 3;
export const MAX_TOKENS = 2_000;

/** Test-file variants that pair with a source file. */
const TEST_SUFFIXES = ['test', 'spec', 'stories'];
const EXT_GROUP: Record<string, string[]> = {
  ts: ['ts', 'tsx', 'js', 'jsx', 'css', 'module.css', 'scss'],
  tsx: ['ts', 'tsx', 'js', 'jsx', 'css', 'module.css', 'scss'],
  js: ['js', 'ts', 'jsx', 'tsx', 'css', 'scss'],
  jsx: ['js', 'ts', 'jsx', 'tsx', 'css', 'scss'],
  css: ['ts', 'tsx', 'js', 'jsx', 'css', 'scss', 'module.css'],
  scss: ['ts', 'tsx', 'js', 'jsx', 'css', 'scss', 'module.css'],
};

/** Split `a/b/c.ts` into directory and basename. */
function splitPath(p: string): { dir: string; base: string } {
  const i = p.lastIndexOf('/');
  if (i === -1) return { dir: '', base: p };
  return { dir: p.slice(0, i), base: p.slice(i + 1) };
}

function stripExt(base: string): { stem: string; ext: string } {
  const i = base.lastIndexOf('.');
  if (i <= 0) return { stem: base, ext: '' };
  return { stem: base.slice(0, i), ext: base.slice(i + 1) };
}

/**
 * Generate sibling basenames for a given basename: same-stem test files,
 * style siblings, and extension-group alternates. Returns exact candidate
 * paths (dir + basename) that exist in the repo.
 */
export function namingPairs(path: string, files: string[]): string[] {
  const { dir, base } = splitPath(path);
  const { stem, ext } = stripExt(base);
  const fileSet = new Set(files);
  const dirPrefix = dir ? `${dir}/` : '';
  const candidates: string[] = [];

  // Same-stem test / spec / stories siblings.
  for (const suffix of TEST_SUFFIXES) {
    for (const targetExt of EXT_GROUP[ext] ?? [ext]) {
      const cand = `${dirPrefix}${stem}.${suffix}.${targetExt}`;
      if (cand !== path && fileSet.has(cand)) candidates.push(cand);
    }
  }

  // Reverse: if this file IS a test file, pair it with its source.
  const testMatch = /^(.*)\.(test|spec|stories)\.([a-z]+)$/.exec(base);
  if (testMatch) {
    const sourceStem = testMatch[1]!;
    for (const targetExt of EXT_GROUP[testMatch[3]!] ?? [testMatch[3]!]) {
      const cand = `${dirPrefix}${sourceStem}.${targetExt}`;
      if (cand !== path && fileSet.has(cand)) candidates.push(cand);
    }
  }

  // Style siblings (Component.tsx -> Component.css / Component.module.css).
  if (ext !== 'css' && ext !== 'scss') {
    for (const styleExt of ['css', 'scss', 'module.css']) {
      const cand = `${dirPrefix}${stem}.${styleExt}`;
      if (cand !== path && fileSet.has(cand)) candidates.push(cand);
    }
  }

  return [...new Set(candidates)];
}

/**
 * Parse the file for import/require/from references to other repo files.
 * Returns the referenced paths (matched against the file set).
 */
export function references(source: string, path: string, files: string[]): string[] {
  const fileSet = new Set(files);
  const found: string[] = [];
  const importRe = /(?:from\s+|import\s*\(|require\(|require\.resolve\()\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null = importRe.exec(source);
  while (m !== null) {
    const spec = m[1]!;
    // Resolve relative specifiers against the referencing file's directory.
    let resolved = spec;
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const { dir } = splitPath(path);
      const segments = [...dir.split('/').filter(Boolean)];
      for (const part of spec.split('/')) {
        if (part === '.' || part === '') continue;
        if (part === '..') segments.pop();
        else segments.push(part);
      }
      resolved = segments.join('/');
    }
    for (const cand of [resolved, `${resolved}.ts`, `${resolved}.tsx`, `${resolved}/index.ts`]) {
      if (cand !== path && fileSet.has(cand)) {
        found.push(cand);
        break;
      }
    }
    m = importRe.exec(source);
  }
  return [...new Set(found)];
}

/**
 * Auto-discover related files for the paths already in context. Caps results at
 * `maxFiles` and the total content at `maxTokens`.
 */
export class RelatedFileResolver {
  readonly maxFiles: number;
  readonly maxTokens: number;

  constructor(
    private readonly tokenizer: Tokenizer | null,
    opts: { maxFiles?: number; maxTokens?: number } = {},
  ) {
    this.maxFiles = opts.maxFiles ?? MAX_FILES;
    this.maxTokens = opts.maxTokens ?? MAX_TOKENS;
  }

  /**
   * Resolve related files for a repo snapshot. Returns files sorted by source
   * priority (session-memory > reference > naming-pair > repo-map) and capped.
   */
  async resolve(snapshot: RepoSnapshot): Promise<RelatedFile[]> {
    const files = snapshot.files;
    const fileSet = new Set(files);
    const inContext = new Set(snapshot.inContext.filter((p) => fileSet.has(p)));
    if (inContext.size === 0) return [];

    const scored = new Map<string, { source: RelatedFile['source']; order: number }>();
    let order = 0;
    const add = (p: string, source: RelatedFile['source']): void => {
      if (!fileSet.has(p) || inContext.has(p)) return;
      const existing = scored.get(p);
      if (!existing) {
        scored.set(p, { source, order: order++ });
        return;
      }
      // Prefer the higher-priority source (lower numeric priority wins).
      const priority: Record<RelatedFile['source'], number> = {
        'session-memory': 0,
        reference: 1,
        'naming-pair': 2,
        'repo-map': 3,
      };
      if (priority[source] < priority[existing.source]) {
        existing.source = source;
        existing.order = order++;
      }
    };

    // 1. Session-memory hits: paths previously opened/edited in this project.
    for (const p of snapshot.inContext) {
      for (const cand of snapshot.sessionMemory ?? []) {
        if (cand !== p && fileSet.has(cand)) add(cand, 'session-memory');
      }
    }

    // 2. Direct references from in-context files.
    for (const p of snapshot.inContext) {
      if (!snapshot.readFile) continue;
      const content = await snapshot.readFile(p);
      if (content) {
        for (const cand of references(content, p, files)) add(cand, 'reference');
      }
    }

    // 3. Naming pairs.
    for (const p of snapshot.inContext) {
      for (const cand of namingPairs(p, files)) add(cand, 'naming-pair');
    }

    // 4. Repo-map edges.
    if (snapshot.repoMap) {
      for (const p of snapshot.inContext) {
        for (const cand of snapshot.repoMap.get(p) ?? []) add(cand, 'repo-map');
      }
    }

    const ranked = [...scored.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([p, { source }]) => ({ path: p, source }));

    const out: RelatedFile[] = [];
    let tokens = 0;
    for (const r of ranked) {
      if (out.length >= this.maxFiles) break;
      let content: string | null = null;
      if (snapshot.readFile) {
        content = await snapshot.readFile(r.path);
        if (content && this.tokenizer) {
          const t = this.tokenizer.count(content);
          if (tokens + t > this.maxTokens) continue;
          tokens += t;
        }
      }
      out.push({ path: r.path, source: r.source, content });
    }
    return out;
  }
}
