import {
  type RagIndex,
  type RetrievalMode,
  buildIndexFromDir,
  formatRetrievedSnippets,
  retrieveByMode,
} from '@helion/rag';
import { buildRepoMap, formatRepoMap, rankSymbols } from '@helion/repo-map';

const ragDisabled = (): boolean => process.env.HELION_RAG === '0';
const repoMapDisabled = (): boolean => process.env.HELION_REPO_MAP === '0';

/**
 * The retrieval mode. Lexical BM25 is the default: it needs no embedding
 * model. `hybrid` and `semantic` need a dense component attached to the
 * index; when it is missing they degrade to lexical with a visible warning
 * rather than silently returning worse results.
 */
function retrievalMode(): RetrievalMode {
  const raw = process.env.HELION_RETRIEVAL?.trim().toLowerCase();
  return raw === 'hybrid' || raw === 'semantic' ? raw : 'lexical';
}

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
 * Drops the cached index so the next query rebuilds it from the tree as it
 * is now. Called when the session mutates a file: an index that never
 * notices writes keeps serving snippets of code that no longer exists.
 */
export function invalidateRetrievalIndex(cwd?: string): void {
  if (cwd === undefined) indexCache.clear();
  else indexCache.delete(cwd);
}

/**
 * Local, offline code retrieval over the workspace. The index builds lazily
 * on first use and is cached per cwd until invalidated by a mutation;
 * failures degrade to `null` so retrieval never breaks a turn. Disable with
 * `HELION_RAG=0`; switch modes with `HELION_RETRIEVAL=lexical|hybrid|semantic`.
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
    const result = retrieveByMode({ index, query, mode: retrievalMode(), topK });
    if (result.degraded) {
      process.stderr.write(
        `helion: retrieval mode "${retrievalMode()}" requested but no embedding model is configured; using lexical search\n`,
      );
    }
    const hits = result.chunks.map((c) => ({
      ...c,
      score: c.score ?? 0,
    }));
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
