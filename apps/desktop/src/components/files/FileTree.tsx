import { useCallback, useEffect, useRef, useState } from 'react';
import { type DirEntry, listDir } from '../../state/ipc.js';
import { IconChevronDown, IconChevronRight } from '../../ui/icons.js';
import { formatModified } from './format.js';

export type FileTreeProps = {
  root: string;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
  sort?: 'name' | 'modified' | undefined;
  refreshToken?: number | undefined;
  collapseToken?: number | undefined;
  changedPaths?: string[] | undefined;
  showMeta?: boolean | undefined;
  /** Workspace-relative exclusions hidden from the tree (Files only). */
  ignoredPaths?: string[] | undefined;
};

/** Stable empty default: a fresh `[]` per render would retrigger effects keyed on it. */
const EMPTY_PATHS: string[] = [];

/** True when `rel` is at or under an ignored entry (separator-normalized). */
export function isIgnoredPath(rel: string, ignoredPaths: readonly string[]): boolean {
  const norm = rel.replace(/\\/g, '/');
  return ignoredPaths.some((raw) => {
    const p = raw.replace(/\\/g, '/').replace(/\/+$/, '');
    return p.length > 0 && (norm === p || norm.startsWith(`${p}/`));
  });
}

export type NodeState = 'collapsed' | 'expanded' | 'loading';

export function sortEntries(entries: DirEntry[], sort: 'name' | 'modified'): DirEntry[] {
  const sorted = entries.slice();
  const dirFirst = (a: DirEntry, b: DirEntry): number => {
    const aDir = a.kind === 'Directory' ? 0 : 1;
    const bDir = b.kind === 'Directory' ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;
    return 0;
  };
  sorted.sort((a, b) => {
    const byKind = dirFirst(a, b);
    if (byKind !== 0) return byKind;
    if (sort === 'modified') return b.modifiedMs - a.modifiedMs;
    return a.name.localeCompare(b.name);
  });
  return sorted;
}

type TreeNodeProps = {
  root: string;
  parentPath: string;
  entry: DirEntry;
  depth: number;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
  sort: 'name' | 'modified';
  refreshToken: number;
  collapseToken: number;
  changedPaths: string[];
  showMeta: boolean;
  ignoredPaths: string[];
};

function TreeNode(props: TreeNodeProps): React.ReactElement {
  const {
    root,
    parentPath,
    entry,
    depth,
    onSelect,
    selectedPath,
    sort,
    refreshToken,
    collapseToken,
    changedPaths,
    showMeta,
    ignoredPaths,
  } = props;
  const name = entry.name;
  const rel = parentPath ? `${parentPath}/${name}` : name;
  const [state, setState] = useState<NodeState>('collapsed');
  const [children, setChildren] = useState<DirEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const previousCollapseToken = useRef(collapseToken);

  useEffect(() => {
    if (previousCollapseToken.current === collapseToken) return;
    previousCollapseToken.current = collapseToken;
    setState('collapsed');
  }, [collapseToken]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshToken` is an intentional re-run trigger — it re-lists the directory when the tree is refreshed. It is not read in the body, but dropping it would stop the refresh.
  useEffect(() => {
    if (state !== 'loading' && state !== 'expanded') return;
    let cancelled = false;
    (async () => {
      try {
        const entries = await listDir(root, rel);
        if (!cancelled) {
          setChildren(
            sortEntries(
              entries.filter(
                (entry) => !isIgnoredPath(rel ? `${rel}/${entry.name}` : entry.name, ignoredPaths),
              ),
              sort,
            ),
          );
          setError(null);
          setState('expanded');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setState('expanded');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state, root, rel, sort, refreshToken, ignoredPaths]);

  const isSelected = selectedPath === rel;
  const changed = changedPaths.includes(rel);

  return (
    <div>
      <button
        type="button"
        aria-expanded={state === 'expanded'}
        onClick={() => {
          setState((current) => (current === 'expanded' ? 'collapsed' : 'loading'));
        }}
        className={isSelected ? 'tree-item tree-item-selected' : 'tree-item'}
        style={{ paddingLeft: depth * 12 + 6 }}
      >
        <span className="tree-item-chevron" aria-hidden="true">
          {state === 'expanded' ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        </span>
        <span className="tree-item-name">{name}</span>
        {changed ? (
          <span
            className="tree-status-dot"
            role="status"
            aria-label="Changed by agent"
            title="Changed by agent"
          />
        ) : null}
        {state === 'loading' ? <span className="tree-loading">{'loading\u2026'}</span> : null}
      </button>
      {state === 'expanded' ? (
        error ? (
          <div className="tree-error" style={{ paddingLeft: depth * 12 + 24 }}>
            {error}
          </div>
        ) : (
          <div>
            {children.map((child) =>
              child.kind === 'Directory' ? (
                <TreeNode
                  key={child.path}
                  root={root}
                  parentPath={rel}
                  entry={child}
                  depth={depth + 1}
                  onSelect={onSelect}
                  selectedPath={selectedPath}
                  sort={sort}
                  refreshToken={refreshToken}
                  collapseToken={collapseToken}
                  changedPaths={changedPaths}
                  showMeta={showMeta}
                  ignoredPaths={ignoredPaths}
                />
              ) : (
                <FileLeaf
                  key={child.path}
                  entry={child}
                  rel={`${rel}/${child.name}`}
                  depth={depth + 1}
                  onSelect={onSelect}
                  selectedPath={selectedPath}
                  changedPaths={changedPaths}
                  showMeta={showMeta}
                />
              ),
            )}
          </div>
        )
      ) : null}
    </div>
  );
}

function FileLeaf(props: {
  entry: DirEntry;
  rel: string;
  depth: number;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
  changedPaths: string[];
  showMeta: boolean;
}): React.ReactElement {
  const isSelected = props.selectedPath === props.rel;
  const changed = props.changedPaths.includes(props.rel);
  const modified = props.showMeta ? formatModified(props.entry.modifiedMs) : null;
  return (
    <button
      type="button"
      onClick={() => props.onSelect?.(props.rel)}
      className={isSelected ? 'tree-item tree-item-selected' : 'tree-item'}
      style={{ paddingLeft: props.depth * 12 + 18 }}
      title={props.rel}
    >
      <span className="tree-item-name">{props.entry.name}</span>
      {changed ? (
        <span
          className="tree-status-dot"
          role="status"
          aria-label="Changed by agent"
          title="Changed by agent"
        />
      ) : null}
      {modified !== null ? <span className="tree-item-meta">{modified}</span> : null}
    </button>
  );
}

export function FileTree(props: FileTreeProps): React.ReactElement {
  const {
    root,
    onSelect,
    selectedPath,
    sort = 'name',
    refreshToken = 0,
    collapseToken = 0,
    changedPaths = EMPTY_PATHS,
    showMeta = false,
    ignoredPaths = EMPTY_PATHS,
  } = props;
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const e = await listDir(root, undefined);
      setEntries(
        sortEntries(
          e.filter((entry) => !isIgnoredPath(entry.name, ignoredPaths)),
          sort,
        ),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [root, sort, ignoredPaths]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshToken` is an intentional re-run trigger — it re-lists the root directory when the tree is refreshed. It is not read in the body, but dropping it would stop the refresh.
  useEffect(() => {
    void refresh();
  }, [refresh, refreshToken]);

  return (
    <div data-testid="file-tree" className="file-tree">
      {error ? <div className="tree-error">{error}</div> : null}
      {entries.map((e) =>
        e.kind === 'Directory' ? (
          <TreeNode
            key={e.path}
            root={root}
            parentPath=""
            entry={e}
            depth={0}
            onSelect={onSelect}
            selectedPath={selectedPath}
            sort={sort}
            refreshToken={refreshToken}
            collapseToken={collapseToken}
            changedPaths={changedPaths}
            showMeta={showMeta}
            ignoredPaths={ignoredPaths}
          />
        ) : (
          <FileLeaf
            key={e.path}
            entry={e}
            rel={e.name}
            depth={0}
            onSelect={onSelect}
            selectedPath={selectedPath}
            changedPaths={changedPaths}
            showMeta={showMeta}
          />
        ),
      )}
    </div>
  );
}
