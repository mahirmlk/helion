import { type RagIndex, buildIndexFromDir, formatRetrievedSnippets } from '@helion/rag';
import { buildRepoMap, formatRepoMap, rankSymbols } from '@helion/repo-map';

const ragDisabled = (): boolean => process.env.HELION_RAG === '0';
const repoMapDisabled = (): boolean => process.env.HELION_REPO_MAP === '0';

/**
 * The maximum number of files the retrieval index may contain.
 *
 * Without a cap, indexing a large repository reads every file in it. The
 * index also skips `.gitignore`d paths and files that hold secrets.
 */
const MAX_INDEXED_FILES = 5_000;

const indexCache = new Map<string, Promise<RagIndex | null>>();
const repoMapCache = new Map<string, Promise<string | null>>();

function ragIndexFor(cwd: string): Promise<RagIndex | null> {
  const cached = indexCache.get(cwd);
  if (cached) return cached;
  const build = (async (): Promise<RagIndex | null> => {
    try {
      return await buildIndexFromDir(cwd, { maxFiles: MAX_INDEXED_FILES });
    } catch {
      return null;
    }
  })();
  indexCache.set(cwd, build);
  return build;
}

/**
 * Local, offline code retrieval (BM25 over the workspace). The index builds
 * lazily on first use and is cached per cwd; failures degrade to `null` so
 * retrieval never breaks a turn. Disable with `HELION_RAG=0`.
 */
export async function retrieveSnippets(
  cwd: string,
  query: string,
  topK = 4,
): Promise<string | null> {
  if (ragDisabled() || query.trim().length === 0) return null;
  const index = await ragIndexFor(cwd);
  if (!index) return null;
  try {
    const hits = index.retrieve(query, topK);
    const out = formatRetrievedSnippets(hits, topK);
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/**
 * Ranked symbol overview of the project, built once per cwd and cached.
 * Disable with `HELION_REPO_MAP=0`.
 */
export function repoMapFor(cwd: string): Promise<string | null> {
  const cached = repoMapCache.get(cwd);
  if (cached) return cached;
  const build = (async (): Promise<string | null> => {
    if (repoMapDisabled()) return null;
    try {
      const symbols = await buildRepoMap({ root: cwd, maxEntries: 200 });
      if (symbols.length === 0) return null;
      return formatRepoMap(rankSymbols(symbols));
    } catch {
      return null;
    }
  })();
  repoMapCache.set(cwd, build);
  return build;
}
