import { useCallback, useEffect, useRef, useState } from 'react';
import { readFile, subscribeToFileChanges } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, EmptyState, Spinner } from '../../ui/index.js';
import { MonacoEditor, languageForPath } from '../MonacoEditor.js';
import { EditorTabs } from './EditorTabs.js';
import { fullPath, toRelative } from './format.js';

function contentKey(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

export function MonacoShell(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const diffMode = useAppStore((s) => s.diffMode);
  const splitActive = useAppStore((s) => s.splitActive);
  const contentByPath = useAppStore((s) => s.contentByPath);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const requestTokensRef = useRef(new Map<string, number>());
  const requestedPathsRef = useRef(new Set<string>());

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const activePath = activeTab?.path ?? null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `activePath` is an intentional re-run trigger — the diff view is reset whenever the active file changes. It is not read in the body, but dropping it would leave a stale diff selected.
  useEffect(() => {
    useAppStore.getState().setDiffMode(false);
    useAppStore.getState().setDiffTotals(null);
  }, [activePath]);

  const loadContent = useCallback(
    async (path: string): Promise<void> => {
      if (!cwd) return;
      const key = contentKey(fullPath(cwd, path));
      const token = (requestTokensRef.current.get(key) ?? 0) + 1;
      requestTokensRef.current.set(key, token);
      setFailure(null);
      try {
        const read = await readFile(cwd, path);
        if (requestTokensRef.current.get(key) !== token || useAppStore.getState().cwd !== cwd)
          return;
        const state = useAppStore.getState();
        const existing = state.contentByPath[key];
        state.setContent(fullPath(cwd, path), {
          original: existing?.original ?? read.text,
          current: read.text,
          loadedAt: Date.now(),
        });
        const file = state.openFile;
        if (file && file.path === path) {
          state.setOpenFile({
            path,
            content: read.text,
            dirty: false,
            loadedAt: Date.now(),
          });
        }
      } catch (err) {
        if (requestTokensRef.current.get(key) !== token) return;
        requestedPathsRef.current.delete(key);
        if (useAppStore.getState().activeTabId === contentKey(path)) {
          setFailure({ key, message: err instanceof Error ? err.message : String(err) });
        }
      }
    },
    [cwd],
  );

  useEffect(() => {
    if (activePath === null || !cwd) return;
    const key = contentKey(fullPath(cwd, activePath));
    if (requestedPathsRef.current.has(key)) return;
    requestedPathsRef.current.add(key);
    void loadContent(activePath);
  }, [activePath, cwd, loadContent]);

  useEffect(() => {
    if (!cwd) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void subscribeToFileChanges((ev) => {
      const rel = toRelative(cwd, ev.path);
      const key = contentKey(fullPath(cwd, rel));
      const cached = useAppStore.getState().contentByPath[key];
      if (!cached) return;
      const token = (requestTokensRef.current.get(key) ?? 0) + 1;
      requestTokensRef.current.set(key, token);
      void (async () => {
        try {
          const read = await readFile(cwd, rel);
          if (requestTokensRef.current.get(key) !== token) return;
          const latest = useAppStore.getState().contentByPath[key];
          if (!latest) return;
          useAppStore.getState().setContent(fullPath(cwd, rel), {
            original: latest.original,
            current: read.text,
            loadedAt: latest.loadedAt,
          });
        } catch {
          return;
        }
      })();
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        return;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [cwd]);

  if (!cwd) {
    return (
      <div className="editor-shell">
        <EmptyState
          title="Browse your project"
          description="Open a project folder to inspect files alongside the conversation."
        />
      </div>
    );
  }

  if (!activeTab || activePath === null) {
    return (
      <div className="monaco-shell" data-testid="monaco-shell">
        <EditorTabs />
        <div className="editor-empty">
          <EmptyState
            title="No file open"
            description="Select a file in the tree to inspect it, or ask Helion to make a change."
          />
        </div>
      </div>
    );
  }

  const activeKey = contentKey(fullPath(cwd, activePath));
  const content = contentByPath[activeKey];
  const loadError = failure?.key === activeKey ? failure.message : null;

  return (
    <div className="monaco-shell" data-testid="monaco-shell">
      <EditorTabs />
      {loadError !== null ? (
        <div className="editor-error" data-testid="editor-load-error">
          <div>Helion could not read this file.</div>
          <div>{loadError}</div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void loadContent(activePath);
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}
      <div className="editor-stage">
        {content === undefined ? (
          loadError === null ? (
            <div className="editor-stage-loading" data-testid="editor-loading">
              <Spinner size={16} />
              <span>{'Loading file\u2026'}</span>
            </div>
          ) : null
        ) : (
          <div className={splitActive ? 'monaco-shell-split' : 'monaco-shell-pane'}>
            <div className="monaco-shell-pane">
              <MonacoEditor
                key={activePath}
                value={content.current}
                language={languageForPath(activePath)}
                readOnly
                height="100%"
                {...(diffMode
                  ? { original: content.original, diffMode: true }
                  : { diffMode: false })}
                onDiffComputed={(totals) => {
                  useAppStore.getState().setDiffTotals(totals);
                }}
              />
            </div>
            {splitActive ? (
              <div className="monaco-shell-pane">
                <MonacoEditor
                  key={`${activePath}:split`}
                  value={content.current}
                  language={languageForPath(activePath)}
                  readOnly
                  height="100%"
                  diffMode={false}
                />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
