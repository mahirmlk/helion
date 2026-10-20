import { useEffect, useState } from 'react';
import { readFile, statFile } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, EmptyState } from '../../ui/index.js';
import { MonacoEditor, languageForPath } from '../MonacoEditor.js';
import { basename, fullPath } from './format.js';
import './files.css';

export type FileChangeStatus = 'M' | 'D';

export type ChangeRow = {
  path: string;
  status: FileChangeStatus;
};

type DiffSelection = {
  path: string;
  original: string;
  modified: string;
  hasBaseline: boolean;
};

export function DiffView(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const contentByPath = useAppStore((s) => s.contentByPath);
  const runEndedAt = useAppStore((s) => s.runEndedAt);

  const [rows, setRows] = useState<ChangeRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffSelection | null>(null);
  const [diffError, setDiffError] = useState<{ path: string; message: string } | null>(null);
  const [reviewed, setReviewed] = useState<string[]>([]);
  const [totals, setTotals] = useState<{ added: number; removed: number } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `runEndedAt` and `reloadToken` are intentional re-run triggers — the effect re-stats the changed files when a run ends or the user asks for a reload. They are not read in the body, but dropping them would stop the refresh.
  useEffect(() => {
    if (!cwd) return;
    let cancelled = false;
    void (async () => {
      const derived: ChangeRow[] = [];
      for (const path of changedFiles) {
        let status: FileChangeStatus = 'M';
        try {
          await statFile(cwd, path);
        } catch {
          status = 'D';
        }
        derived.push({ path, status });
      }
      if (!cancelled) {
        setRows(derived);
        setSelected((current) =>
          current !== null && derived.some((r) => r.path === current) ? current : null,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [changedFiles, cwd, runEndedAt, reloadToken]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `selected` is an intentional re-run trigger — the cached diff totals belong to the previously selected file and must be dropped when the selection changes.
  useEffect(() => {
    setTotals(null);
  }, [selected]);

  if (!cwd) {
    return (
      <div className="diff-view" data-testid="diff-view">
        <EmptyState
          title="No workspace yet"
          description="Open a project folder to review changes Helion makes."
        />
      </div>
    );
  }

  if (changedFiles.length === 0) {
    return (
      <div className="diff-view" data-testid="diff-view">
        <EmptyState
          title="No changes yet"
          description="Files the agent writes during a run are listed here for review."
        />
      </div>
    );
  }

  const openDiff = async (path: string): Promise<void> => {
    setSelected(path);
    setDiff(null);
    setDiffError(null);
    try {
      const read = await readFile(cwd, path);
      const baseline = contentByPath[fullPath(cwd, path).replace(/\\/g, '/').toLowerCase()];
      setDiff({
        path,
        original: baseline?.original ?? read.text,
        modified: read.text,
        hasBaseline: baseline !== undefined,
      });
    } catch (err) {
      setDiffError({
        path,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const selectedRow = rows.find((r) => r.path === selected) ?? null;

  return (
    <div className="diff-view" data-testid="diff-view">
      <div className="diff-view-header">
        Changes {'\u00b7'} {rows.length} {rows.length === 1 ? 'file' : 'files'}
      </div>
      <div className="diff-view-list" data-testid="diff-changes-list">
        {rows.map((row) => (
          <button
            key={row.path}
            type="button"
            className={row.path === selected ? 'diff-row diff-row-selected' : 'diff-row'}
            data-testid="diff-row"
            onClick={() => {
              void openDiff(row.path);
            }}
          >
            <span
              className={
                row.status === 'D' ? 'diff-row-status diff-row-status-deleted' : 'diff-row-status'
              }
              title={row.status === 'D' ? 'Deleted' : 'Modified'}
            >
              {row.status}
            </span>
            <span className="diff-row-path">{basename(row.path)}</span>
            {reviewed.includes(row.path) ? (
              <span className="diff-row-reviewed" aria-label="Reviewed">
                {'\u2713'}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="diff-stage">
        {selectedRow === null ? (
          <div className="diff-stage-note">Select a file to see its diff.</div>
        ) : diffError !== null && diffError.path === selectedRow.path ? (
          <div className="diff-stage-error" role="alert" data-testid="diff-error">
            <div className="diff-stage-note">
              {selectedRow.status === 'D'
                ? 'File missing — this file was deleted, so there is no content to show.'
                : 'File missing — Helion could not read this file.'}
            </div>
            <div className="diff-stage-note">{diffError.message}</div>
          </div>
        ) : diff === null || diff.path !== selectedRow.path ? (
          <div className="diff-stage-note">{'\u25cb'} Loading diff…</div>
        ) : diff.hasBaseline ? (
          <MonacoEditor
            value={diff.modified}
            original={diff.original}
            diffMode
            language={languageForPath(diff.path)}
            readOnly
            height="100%"
            onDiffComputed={setTotals}
          />
        ) : (
          <div>
            <div className="diff-stage-note">
              No baseline was captured for this file, so Helion cannot compute a diff. Open a file
              before the agent edits it to capture one.
            </div>
            <MonacoEditor
              value={diff.modified}
              diffMode={false}
              language={languageForPath(diff.path)}
              readOnly
              height="100%"
            />
          </div>
        )}
      </div>
      <div className="diff-view-footer" data-testid="diff-footer">
        <span className="diff-view-footer-count">
          {rows.length} {rows.length === 1 ? 'file' : 'files'} changed
          {totals !== null ? (
            <>
              {' \u00b7 '}
              <span className="diff-view-added">+{totals.added}</span>{' '}
              <span className="diff-view-removed">&minus;{totals.removed}</span>
            </>
          ) : null}
        </span>
        <Button
          size="sm"
          variant="secondary"
          data-testid="review-button"
          onClick={() => {
            setReviewed(rows.map((r) => r.path));
          }}
        >
          Review
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled
          title="Revert requires backend support (not yet available)"
          data-testid="revert-button"
        >
          Revert
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="refresh-diffs-button"
          onClick={() => {
            setReloadToken((t) => t + 1);
          }}
        >
          Refresh
        </Button>
      </div>
    </div>
  );
}
