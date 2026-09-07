import { useEffect, useState } from 'react';
import { readFile } from '../state/ipc.js';
import { useAppStore } from '../state/store.js';
import { FileTree } from './FileTree.js';
import { MonacoEditor, languageForPath } from './MonacoEditor.js';

export function EditorPane(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const openFile = useAppStore((s) => s.openFile);
  const setOpenFile = useAppStore((s) => s.setOpenFile);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState(false);
  const [original, setOriginal] = useState<string | null>(null);

  useEffect(() => {
    const path = openFile?.path;
    if (!path || !cwd) return;
    setLoadError(null);
    let cancelled = false;
    (async () => {
      try {
        const read = await readFile(cwd, path);
        if (cancelled) return;
        const file = useAppStore.getState().openFile;
        if (file && file.path === path) {
          useAppStore.getState().setOpenFile({ ...file, content: read.text, dirty: false });
        }
        setOriginal((prev) => (prev === null ? read.text : prev));
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openFile?.path, cwd]);

  if (!cwd) {
    return (
      <div
        className="empty-state pane"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          background: 'transparent',
          color: 'var(--text-secondary)',
          fontSize: 13,
        }}
      >
        <div className="empty-state-card">
          <h2 className="empty-state-title">Browse your project</h2>
          <p className="empty-state-copy">
            Open a project folder to inspect files alongside the conversation.
          </p>
        </div>
      </div>
    );
  }

  return (
    <section
      className="editor-shell"
      style={{
        display: 'flex',
        height: '100%',
        background: 'transparent',
        color: 'var(--text-primary)',
        borderLeft: 'none',
        overflow: 'hidden',
      }}
    >
      <FileTree
        root={cwd}
        onSelect={(rel) => {
          setOpenFile({ path: rel, content: '', dirty: false, loadedAt: Date.now() });
          setOriginal(null);
          setDiffMode(false);
          setLoadError(null);
        }}
        {...(openFile?.path !== undefined ? { selectedPath: openFile.path } : {})}
      />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div
          className="editor-toolbar"
          style={{
            padding: '0 10px',
            borderBottom: 'none',
            fontSize: 12,
            color: 'var(--text-secondary)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span
            style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {openFile ? openFile.path : 'no file selected'}
          </span>
          {openFile ? (
            <>
              <span className="editor-badge">{languageForPath(openFile.path)}</span>
              <span className="editor-badge editor-badge-muted">Read only</span>
              <button
                type="button"
                onClick={() => {
                  setOriginal(openFile.content);
                  setDiffMode((m) => !m);
                }}
                style={{
                  background: diffMode ? 'var(--accent-blue)' : 'transparent',
                  color: diffMode ? '#07111f' : 'var(--text-secondary)',
                  border: '1px solid var(--border-active)',
                  borderRadius: 5,
                  padding: '4px 8px',
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                {diffMode ? 'Exit diff' : 'Diff'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOriginal(null);
                  setDiffMode(false);
                }}
                style={{
                  background: 'transparent',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--border-active)',
                  borderRadius: 5,
                  padding: '4px 8px',
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </>
          ) : null}
        </div>
        {loadError ? (
          <div style={{ padding: 10, color: 'var(--accent-rose)', fontSize: 12 }}>{loadError}</div>
        ) : null}
        <div style={{ flex: 1, minHeight: 0 }}>
          {openFile ? (
            <MonacoEditor
              value={openFile.content}
              language={languageForPath(openFile.path)}
              readOnly
              height="100%"
              {...(diffMode && original !== null
                ? { original, diffMode: true }
                : { diffMode: false })}
            />
          ) : (
            <div
              className="empty-state"
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-tertiary)',
                fontSize: 12,
              }}
            >
              Select a file on the left.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
