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

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', '.helion', '.turbo', 'target']);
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
  const out: string[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        await walk(path.join(dir, e.name), childRel);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (SKIP_EXTS.has(ext)) continue;
        out.push(childRel);
      }
    }
  }
  await walk(cwd, '');
  return out;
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
        const abs = path.resolve(cwd, p);
        try {
          const st = await fsp.stat(abs);
          if (!st.isFile() || st.size > 100_000) return null;
          return await fsp.readFile(abs, 'utf8');
        } catch {
          return null;
        }
      },
    });
  };
}
