// CLI-side wiring for Phase 9-E (Smart Context Inclusion).
//
// Provides a `relatedFilesProvider` for the agent that auto-discovers files
// related to the ones already in the conversation (referenced by tool calls),
// resolves them against a lazily-walked repo file list, and returns them so the
// agent-core loop can embed them in the context window before the next call.

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Message } from '@helion/agent-core';
import { ApproxTokenizer, type RelatedFile, RelatedFileResolver } from '@helion/context';
import { isWithin, resolveReal } from '@helion/fs';
import { walkFiles } from '@helion/rag';
import { isSensitivePath } from '@helion/security';

const MAX_RELATED_FILES = 5_000;
const SKIP_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
]);

/** Lazily walk the repo for a relative path list (dir/name.ext). */
function buildFileLister(): (cwd: string) => Promise<string[]> {
  const cache = new Map<string, Promise<string[]>>();
  return (cwd: string): Promise<string[]> => {
    const key = path.resolve(cwd);
    let p = cache.get(key);
    if (!p) {
      p = walkRepo(key);
      cache.set(key, p);
    }
    return p;
  };
}

async function walkRepo(cwd: string): Promise<string[]> {
  const fullPaths = await walkFiles(cwd, {
    excludeDirs: ['.helion'],
    maxFiles: MAX_RELATED_FILES,
  });
  return fullPaths
    .filter((file) => !SKIP_EXTS.has(path.extname(file).toLowerCase()))
    .map((file) => path.relative(cwd, file).replaceAll('\\', '/'));
}

/**
 * Extract seed file paths from conversation history: the `path` argument of
 * read/write/edit/glob tool calls and `tool_result` names.
 */
function seedsFromHistory(history: Message[], cwd: string): string[] {
  const seeds: string[] = [];
  const push = (p: string): void => {
    if (!p || p.startsWith('.')) return;
    const abs = path.isAbsolute(p) ? p : path.join(cwd, p);
    const rel = path.relative(cwd, abs).replaceAll('\\', '/');
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) seeds.push(rel);
  };
  for (const m of history) {
    if (m.role !== 'assistant' || typeof m.content !== 'string') continue;
    const toolCalls = m.tool_calls as Array<{ name?: string; args?: string | unknown }> | undefined;
    if (!toolCalls) continue;
    for (const tc of toolCalls) {
      const args = tc.args;
      if (typeof args === 'string') {
        try {
          const parsed = JSON.parse(args) as { path?: string };
          if (parsed.path) push(parsed.path);
        } catch {
          // ignore malformed args
        }
      } else if (args && typeof args === 'object') {
        const p = (args as { path?: unknown }).path;
        if (typeof p === 'string') push(p);
      }
    }
  }
  return [...new Set(seeds)];
}

export type RelatedFilesRuntime = {
  history: Message[];
  cwd: string;
};

/**
 * Build the agent's `relatedFilesProvider`. The returned provider is async and
 * lazily walks the repo on first call; session memory accumulates seeds across
 * turns so later windows include previously-relevant files.
 */
export function createRelatedFilesProvider(
  runtime: () => RelatedFilesRuntime,
): () => Promise<RelatedFile[]> {
  const resolver = new RelatedFileResolver(new ApproxTokenizer(), {
    maxFiles: 3,
    maxTokens: 2_000,
  });
  const listFiles = buildFileLister();
  const memory = new Set<string>();
  let files: string[] | null = null;

  return async (): Promise<RelatedFile[]> => {
    const { history, cwd } = runtime();
    if (files === null) files = await listFiles(cwd);
    const seeds = seedsFromHistory(history, cwd);
    if (seeds.length === 0) return [];
    for (const s of seeds) memory.add(s);
    return resolver.resolve({
      inContext: seeds,
      files,
      sessionMemory: [...memory],
      readFile: async (p: string) => {
        if (isSensitivePath(p)) return null;
        let abs: string;
        try {
          abs = await resolveReal(p, cwd, { followSymlinks: true });
          const [rootReal, fileReal] = await Promise.all([fsp.realpath(cwd), fsp.realpath(abs)]);
          const realRelative = path.relative(rootReal, fileReal).replaceAll('\\', '/');
          if (
            realRelative.length === 0 ||
            realRelative === '..' ||
            realRelative.startsWith('../') ||
            path.isAbsolute(realRelative) ||
            isSensitivePath(realRelative)
          ) {
            return null;
          }
          const handle = await fsp.open(fileReal, 'r');
          try {
            const st = await handle.stat();
            if (!st.isFile() || st.nlink > 1 || st.size > 100_000) return null;
            const openedReal = await fsp.realpath(fileReal);
            if (!isWithin(openedReal, rootReal)) return null;
            const currentPath = await resolveReal(p, cwd, { followSymlinks: true });
            const currentStat = await fsp.stat(currentPath);
            if (st.dev !== currentStat.dev || st.ino !== currentStat.ino) return null;
            const bytes = await handle.readFile();
            const afterRead = await handle.stat();
            if (
              st.dev !== afterRead.dev ||
              st.ino !== afterRead.ino ||
              st.size !== afterRead.size ||
              st.mtimeMs !== afterRead.mtimeMs ||
              st.ctimeMs !== afterRead.ctimeMs ||
              bytes.byteLength > 100_000
            ) {
              return null;
            }
            return bytes.toString('utf8');
          } finally {
            await handle.close();
          }
        } catch {
          return null;
        }
      },
    });
  };
}
