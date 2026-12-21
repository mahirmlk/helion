import { useEffect, useState } from 'react';
import { listDir } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, EmptyState, IconFiles, Input, Select } from '../../ui/index.js';
import { FileTree } from './FileTree.js';
import { openCodeFile } from './open.js';
import './files.css';

const SEARCH_LIMIT = 100;
const SEARCH_DEBOUNCE_MS = 200;
const ALWAYS_IGNORED = ['node_modules', '.git'];

function isIgnored(rel: string, name: string, ignored: ReadonlySet<string>): boolean {
  if (ignored.has(name)) return true;
  for (const path of ignored) {
    if (rel === path || rel.startsWith(`${path}/`)) return true;
  }
  return false;
}

export async function searchFiles(
  root: string,
  query: string,
  budget: { remaining: number },
  relative?: string,
  ignored: ReadonlySet<string> = new Set(ALWAYS_IGNORED),
): Promise<string[]> {
  const entries = await listDir(root, relative);
  const matches: string[] = [];
  for (const entry of entries) {
    if (budget.remaining <= 0) return matches;
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.kind === 'Directory') {
      if (isIgnored(rel, entry.name, ignored)) continue;
      const nested = await searchFiles(root, query, budget, rel, ignored);
      matches.push(...nested);
    } else if (entry.name.toLowerCase().includes(query.toLowerCase())) {
      matches.push(rel);
      budget.remaining -= 1;
    }
  }
  return matches;
}

export function FilesView(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const sort = useAppStore((s) => s.sort);
  const setSort = useAppStore((s) => s.setSort);
  const requestTreeRefresh = useAppStore((s) => s.requestTreeRefresh);
  const treeRefreshToken = useAppStore((s) => s.treeRefreshToken);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const activePath = useAppStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.path);
  const navigate = useAppStore((s) => s.navigate);
  const ignoredPaths = useAppStore((s) => s.ignoredPaths);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [collapseToken, setCollapseToken] = useState(0);
  const [results, setResults] = useState<string[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `treeRefreshToken` is an intentional re-run trigger — it re-runs the search when the file tree is refreshed. It is not read in the body, but dropping it would stop the refresh.
  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (trimmed.length === 0 || !cwd) {
      setResults(null);
      setSearchTruncated(false);
      setSearchError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const ignored = new Set([...ALWAYS_IGNORED, ...ignoredPaths]);
    (async () => {
      try {
        const budget = { remaining: SEARCH_LIMIT };
        const found = await searchFiles(cwd, trimmed, budget, undefined, ignored);
        if (cancelled) return;
        setResults(found);
        setSearchTruncated(budget.remaining <= 0);
        setSearchError(null);
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setSearchError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, cwd, treeRefreshToken, ignoredPaths]);

  if (!cwd) {
    return (
      <div className="files-view" data-testid="files-view">
        <EmptyState
          icon={<IconFiles size={24} />}
          title="No workspace yet"
          description="Open a project folder to give Helion a place to work."
          action={<Button onClick={() => navigate({ name: 'projects' })}>Browse projects</Button>}
        />
      </div>
    );
  }

  return (
    <div className="files-view" data-testid="files-view">
      <div className="files-header">
        <span className="files-title">Files</span>
        <Input
          type="search"
          placeholder="Search files..."
          aria-label="Search files"
          className="files-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="files-toolbar">
        <Button
          size="sm"
          variant="ghost"
          aria-label="Collapse all folders"
          onClick={() => setCollapseToken((t) => t + 1)}
        >
          Collapse
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Refresh files"
          onClick={() => {
            requestTreeRefresh();
          }}
        >
          Refresh
        </Button>
        <Select
          aria-label="Sort files"
          className="files-sort"
          value={sort}
          onChange={(e) => {
            const value = e.target.value;
            if (value === 'name' || value === 'modified') setSort(value);
          }}
          options={[
            { value: 'name', label: 'Sort: Name' },
            { value: 'modified', label: 'Sort: Modified' },
          ]}
        />
      </div>
      {searching ? <div className="files-note">{'\u25cb'} Searching files…</div> : null}
      {searchError !== null ? (
        <div className="files-note files-note-error">{searchError}</div>
      ) : null}
      {results !== null && !searching && searchError === null ? (
        results.length > 0 ? (
          <div className="files-results" data-testid="files-search-results">
            {results.map((rel) => (
              <button
                key={rel}
                type="button"
                className="files-result"
                title={rel}
                onClick={() => openCodeFile(rel)}
              >
                <span className="files-result-path" data-testid="files-result-path">
                  {rel}
                </span>
                {changedFiles.includes(rel) ? (
                  <span
                    className="tree-status-dot"
                    role="status"
                    aria-label="Changed by agent"
                    title="Changed by agent"
                  />
                ) : null}
              </button>
            ))}
            {searchTruncated ? (
              <div className="files-note">
                More than {SEARCH_LIMIT} matches — refine the search.
              </div>
            ) : null}
          </div>
        ) : (
          <div className="files-note">No files match “{debouncedQuery.trim()}”.</div>
        )
      ) : (
        <FileTree
          root={cwd}
          onSelect={openCodeFile}
          {...(activePath !== undefined ? { selectedPath: activePath } : {})}
          sort={sort}
          refreshToken={treeRefreshToken}
          collapseToken={collapseToken}
          changedPaths={changedFiles}
          ignoredPaths={ignoredPaths}
          showMeta
        />
      )}
    </div>
  );
}
