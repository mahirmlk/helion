import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import {
  Button,
  Dialog,
  EmptyState,
  IconCopy,
  IconExternalLink,
  IconFiles,
  IconTrash,
  IconButton,
  Input,
} from '../../ui/index.js';
import type { Artifact } from '../../state/slices/artifacts.js';
import { useAppStore } from '../../state/store.js';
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
    (artifact.path !== undefined && artifact.path.toLowerCase().includes(lowered))
  );
}

export function ArtifactsView(): React.ReactElement {
  const artifacts = useAppStore((s) => s.artifacts);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const sessionId = useAppStore((s) => s.id);
  const syncFileArtifacts = useAppStore((s) => s.syncFileArtifacts);
  const removeArtifact = useAppStore((s) => s.removeArtifact);
  const openTab = useAppStore((s) => s.openTab);
  const setOpenFile = useAppStore((s) => s.setOpenFile);
  const navigate = useAppStore((s) => s.navigate);
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<Artifact | null>(null);

  useEffect(() => {
    syncFileArtifacts(changedFiles, sessionId, Date.now());
  }, [changedFiles, sessionId, syncFileArtifacts]);

  const visible = useMemo(
    () => artifacts.filter((a) => artifactMatches(a, query)),
    [artifacts, query],
  );

  const openArtifact = (artifact: Artifact): void => {
    if (artifact.path === undefined) return;
    openTab(artifact.path);
    setOpenFile({ path: artifact.path, content: '', dirty: false, loadedAt: Date.now() });
    navigate({ name: 'files' });
  };

  const copyArtifact = (artifact: Artifact): void => {
    if (artifact.path === undefined) return;
    void navigator.clipboard?.writeText(artifact.path).catch(() => undefined);
  };

  return (
    <main className="artifacts-view">
      <div className="artifacts-toolbar">
        <h2 className="artifacts-title">Artifacts</h2>
        <Input
          className="artifacts-search"
          type="search"
          placeholder={'Search artifacts\u2026'}
          aria-label="Search artifacts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {artifacts.length === 0 ? (
        <EmptyState
          className="artifacts-empty"
          title="Artifacts will appear here"
          description="when Helion creates files, images or reports."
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
              <div className="artifact-session">
                {artifact.sessionId !== undefined ? `Session ${artifact.sessionId.slice(0, 8)}` : 'This session'}
              </div>
              <div className="artifact-actions">
                <IconButton
                  label="Open artifact"
                  disabled={artifact.path === undefined}
                  onClick={() => openArtifact(artifact)}
                >
                  <IconExternalLink size={16} />
                </IconButton>
                <IconButton
                  label="Reveal in folder (not yet available)"
                  disabled
                >
                  <IconFiles size={16} />
                </IconButton>
                <IconButton
                  label="Copy path"
                  disabled={artifact.path === undefined}
                  onClick={() => copyArtifact(artifact)}
                >
                  <IconCopy size={16} />
                </IconButton>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={artifact.sessionId === undefined}
                  onClick={() => {
                    if (artifact.sessionId !== undefined) {
                      navigate({ name: 'chat', sessionId: artifact.sessionId });
                    }
                  }}
                >
                  Jump to session
                </Button>
                <IconButton
                  label="Export artifact (not yet available)"
                  disabled
                >
                  <IconExternalLink size={16} />
                </IconButton>
                <IconButton
                  label="Delete artifact"
                  onClick={() => setDeleting(artifact)}
                >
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
        title="Delete artifact"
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
              Delete
            </Button>
          </>
        }
      >
        <p className="artifacts-delete-note">
          {deleting !== null ? `Delete "${deleting.title}"? This cannot be undone.` : ''}
        </p>
      </Dialog>
    </main>
  );
}
