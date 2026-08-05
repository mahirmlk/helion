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
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          background: '#0b0d12',
          color: '#6b7280',
          fontSize: 13,
        }}
      >
        Open a project to browse files.
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        height: '100%',
        background: '#0b0d12',
        color: '#e5e7eb',
        borderLeft: '1px solid #374151',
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
          style={{
            padding: '6px 10px',
            borderBottom: '1px solid #374151',
            fontSize: 12,
            color: '#9ca3af',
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
              <button
                type="button"
                onClick={() => {
                  setOriginal(openFile.content);
                  setDiffMode((m) => !m);
                }}
                style={{
                  background: diffMode ? '#3b82f6' : 'transparent',
                  color: diffMode ? '#0b0d12' : '#9ca3af',
                  border: '1px solid #374151',
                  borderRadius: 3,
                  padding: '2px 6px',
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
                  color: '#9ca3af',
                  border: '1px solid #374151',
                  borderRadius: 3,
                  padding: '2px 6px',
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
          <div style={{ padding: 8, color: '#ef4444', fontSize: 12 }}>{loadError}</div>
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
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#6b7280',
                fontSize: 12,
              }}
            >
              Select a file on the left.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
