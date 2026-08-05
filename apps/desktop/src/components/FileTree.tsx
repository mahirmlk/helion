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
    if (state !== 'expanded') return;
    let cancelled = false;
    (async () => {
      try {
        const entries = await listDir(root, rel);
        if (!cancelled) {
          setChildren(entries);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state, root, rel]);

  const isSelected = selectedPath === rel;

  if (state === 'loading') {
    return (
      <div style={{ paddingLeft: depth * 12 + 16, color: '#9ca3af', fontSize: 12 }}>loading...</div>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (state === 'collapsed') setState('expanded');
          else if (state === 'expanded') {
            onSelect?.(rel);
            setState('collapsed');
          } else {
            onSelect?.(rel);
          }
        }}
        onDoubleClick={() => setState(state === 'collapsed' ? 'expanded' : 'collapsed')}
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          padding: '2px 6px 2px 6px',
          paddingLeft: depth * 12 + 6,
          background: isSelected ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
          border: 'none',
          color: isSelected ? '#3b82f6' : '#e5e7eb',
          cursor: 'pointer',
          fontFamily: 'ui-monospace, monospace',
          fontSize: 12,
        }}
      >
        {state === 'expanded' ? '\u25BE' : '\u25B8'} {name}
      </button>
      {state === 'expanded' ? (
        error ? (
          <div style={{ paddingLeft: depth * 12 + 24, color: '#ef4444', fontSize: 11 }}>
            {error}
          </div>
        ) : (
          <div>
            {children.map((c) => (
              <TreeNode
                key={c.path}
                root={root}
                parentPath={rel}
                name={c.name}
                depth={depth + 1}
                onSelect={onSelect}
                selectedPath={selectedPath}
              />
            ))}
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
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: '2px 6px 2px 6px',
        paddingLeft: props.depth * 12 + 18,
        background: isSelected ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
        border: 'none',
        color: isSelected ? '#3b82f6' : '#cbd5e1',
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
    <div data-testid="file-tree" style={{ width: 220, fontSize: 12, overflow: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '6px 8px',
          borderBottom: '1px solid #374151',
          color: '#9ca3af',
          fontSize: 10,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
        }}
      >
        <span style={{ flex: 1 }}>Files</span>
        <button
          type="button"
          onClick={() => void refresh()}
          style={{
            background: 'transparent',
            border: '1px solid #374151',
            color: '#9ca3af',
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
