import { useCallback, useEffect, useState } from 'react';
import { type DirEntry, listDir } from '../state/ipc.js';

export type FileTreeProps = {
  root: string;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
};

type NodeState = 'collapsed' | 'expanded' | 'loading';

type TreeNodeProps = {
  root: string;
  parentPath: string;
  name: string;
  depth: number;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
};

function TreeNode(props: TreeNodeProps): React.ReactElement {
  const { root, parentPath, name, depth, onSelect, selectedPath } = props;
  const rel = parentPath ? `${parentPath}/${name}` : name;
  const [state, setState] = useState<NodeState>('collapsed');
  const [children, setChildren] = useState<DirEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state !== 'loading') return;
    let cancelled = false;
    (async () => {
      try {
        const entries = await listDir(root, rel);
        if (!cancelled) {
          setChildren(entries);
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
  }, [state, root, rel]);

  const isSelected = selectedPath === rel;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setState((current) => (current === 'expanded' ? 'collapsed' : 'loading'));
        }}
        className="tree-item"
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          padding: '2px 6px 2px 6px',
          paddingLeft: depth * 12 + 6,
          background: 'transparent',
          border: '1px solid transparent',
          color: isSelected ? 'var(--text-accent)' : 'var(--text-secondary)',
          cursor: 'pointer',
          fontFamily: 'ui-monospace, monospace',
          fontSize: 12,
        }}
      >
        {state === 'expanded' ? '\u25BE' : '\u25B8'} {name}
        {state === 'loading' ? (
          <span style={{ marginLeft: 6, color: 'var(--text-tertiary)' }}>loading…</span>
        ) : null}
      </button>
      {state === 'expanded' ? (
        error ? (
          <div style={{ paddingLeft: depth * 12 + 24, color: 'var(--accent-rose)', fontSize: 11 }}>
            {error}
          </div>
        ) : (
          <div>
            {children.map((c) =>
              c.kind === 'Directory' ? (
                <TreeNode
                  key={c.path}
                  root={root}
                  parentPath={rel}
                  name={c.name}
                  depth={depth + 1}
                  onSelect={onSelect}
                  selectedPath={selectedPath}
                />
              ) : (
                <FileLeaf
                  key={c.path}
                  rel={`${rel}/${c.name}`}
                  name={c.name}
                  depth={depth + 1}
                  onSelect={onSelect}
                  selectedPath={selectedPath}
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
  rel: string;
  name: string;
  depth: number;
  onSelect?: ((relativePath: string) => void) | undefined;
  selectedPath?: string | undefined;
}): React.ReactElement {
  const isSelected = props.selectedPath === props.rel;
  return (
    <button
      type="button"
      onClick={() => props.onSelect?.(props.rel)}
      className={`tree-item ${isSelected ? 'tree-item-selected' : ''}`}
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: '2px 6px 2px 6px',
        paddingLeft: props.depth * 12 + 18,
        background: 'transparent',
        border: '1px solid transparent',
        color: isSelected ? 'var(--text-accent)' : 'var(--text-secondary)',
        cursor: 'pointer',
        fontFamily: 'ui-monospace, monospace',
        fontSize: 12,
      }}
    >
      {props.name}
    </button>
  );
}

export function FileTree(props: FileTreeProps): React.ReactElement {
  const { root, onSelect, selectedPath } = props;
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const e = await listDir(root, undefined);
      setEntries(e);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [root]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div
      data-testid="file-tree"
      className="file-tree"
      style={{ width: 220, fontSize: 12, overflow: 'auto' }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '6px 8px',
          borderBottom: '1px solid var(--border-subtle)',
          color: 'var(--text-secondary)',
          fontSize: 10,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
        }}
      >
        <span style={{ flex: 1 }}>Files</span>
        <button
          type="button"
          onClick={() => void refresh()}
          className="ghost-button"
          aria-label="Refresh files"
          style={{
            background: 'transparent',
            border: '1px solid var(--border-active)',
            color: 'var(--text-secondary)',
            borderRadius: 3,
            padding: '2px 6px',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          Refresh
        </button>
      </div>
      {error ? <div style={{ padding: 8, color: '#ef4444', fontSize: 11 }}>{error}</div> : null}
      {entries.map((e) =>
        e.kind === 'Directory' ? (
          <TreeNode
            key={e.path}
            root={root}
            parentPath=""
            name={e.name}
            depth={0}
            onSelect={onSelect}
            selectedPath={selectedPath}
          />
        ) : (
          <FileLeaf
            key={e.path}
            rel={e.name}
            name={e.name}
            depth={0}
            onSelect={onSelect}
            selectedPath={selectedPath}
          />
        ),
      )}
    </div>
  );
}
