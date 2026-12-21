import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import type { Artifact } from '../../state/slices/artifacts.js';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  Dialog,
  EmptyState,
  IconArtifact,
  IconButton,
  IconCopy,
  IconExternalLink,
  IconTrash,
  Input,
} from '../../ui/index.js';
import { openCodeFile } from '../files/open.js';
import { useOptionalToast } from '../overlays/toastBridge.js';
import './artifacts.css';

function formatArtifactTime(at: number): string {
  return new Date(at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function artifactMatches(artifact: Artifact, query: string): boolean {
  const lowered = query.trim().toLowerCase();
  if (lowered.length === 0) return true;
  return (
    artifact.title.toLowerCase().includes(lowered) ||
    artifact.path?.toLowerCase().includes(lowered) === true
  );
}

export function ArtifactsView(): React.ReactElement {
  const artifacts = useAppStore((s) => s.artifacts);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const changeRecords = useAppStore((s) => s.changeRecords);
  const sessionId = useAppStore((s) => s.id);
  const syncFileArtifacts = useAppStore((s) => s.syncFileArtifacts);
  const removeArtifact = useAppStore((s) => s.removeArtifact);
  const toast = useOptionalToast();
  const navigate = useAppStore((s) => s.navigate);
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<Artifact | null>(null);

  useEffect(() => {
    const confirmedPaths = changeRecords.map((record) => record.path);
    syncFileArtifacts([...confirmedPaths, ...changedFiles], sessionId, Date.now());
  }, [changedFiles, changeRecords, sessionId, syncFileArtifacts]);

  const current = useMemo(
    () => artifacts.filter((a) => a.sessionId === undefined || a.sessionId === sessionId),
    [artifacts, sessionId],
  );
  const visible = current.filter((a) => artifactMatches(a, query));

  const copyArtifact = async (path: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(path);
      toast?.({ variant: 'success', title: 'Path copied' });
    } catch {
      toast?.({ variant: 'error', title: 'Could not copy path' });
    }
  };

  return (
    <main className="artifacts-view">
      <div className="artifacts-toolbar">
        <div>
          <h2 className="artifacts-title">Artifacts</h2>
          {current.length > 0 ? <span className="artifact-session">This session</span> : null}
        </div>
        {current.length > 0 ? (
          <Input
            className="artifacts-search"
            type="search"
            placeholder={'Search artifacts\u2026'}
            aria-label="Search artifacts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        ) : null}
      </div>
      {current.length === 0 ? (
        <EmptyState
          className="artifacts-empty"
          icon={<IconArtifact size={24} />}
          title="No artifacts in this session"
          description="Files Helion creates or edits in this conversation will appear here."
          action={
            <Button
              onClick={() => navigate({ name: 'chat', sessionId: useAppStore.getState().id ?? '' })}
            >
              Go to chat
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          className="artifacts-empty"
          title="No matching artifacts"
          description={`Nothing matches "${query.trim()}".`}
          action={
            <Button variant="secondary" onClick={() => setQuery('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <ul className="artifacts-grid" aria-label="Artifacts">
          {visible.map((artifact) => (
            <li key={artifact.id} className="artifact-card" data-kind={artifact.kind}>
              <div className="artifact-card-head">
                <span className="artifact-kind">{artifact.kind}</span>
                <span className="artifact-time">{formatArtifactTime(artifact.createdAt)}</span>
              </div>
              <div className="artifact-title" title={artifact.path ?? artifact.title}>
                {artifact.title}
              </div>
              <div className="artifact-session" title={artifact.path}>
                {artifact.path ?? 'This session'}
              </div>
              <div className="artifact-actions">
                {artifact.path ? (
                  <>
                    <IconButton
                      label="Open artifact"
                      onClick={() => {
                        if (artifact.path) openCodeFile(artifact.path);
                      }}
                    >
                      <IconExternalLink size={16} />
                    </IconButton>
                    <IconButton
                      label="Copy path"
                      onClick={() => {
                        if (artifact.path) void copyArtifact(artifact.path);
                      }}
                    >
                      <IconCopy size={16} />
                    </IconButton>
                  </>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate({ name: 'chat', sessionId: sessionId ?? '' })}
                >
                  Jump to session
                </Button>
                <IconButton label="Remove from list" onClick={() => setDeleting(artifact)}>
                  <IconTrash size={16} />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Remove from list"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting !== null) {
                  removeArtifact(deleting.id);
                  setDeleting(null);
                }
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="artifacts-delete-note">
          {deleting !== null
            ? `Remove "${deleting.title}" from the list? The file on disk is unchanged.`
            : ''}
        </p>
      </Dialog>
    </main>
  );
}
