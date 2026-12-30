import { useCallback, useEffect, useState } from 'react';
import type React from 'react';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { deleteSession, getGitBranch, listSessions } from '../../state/ipc.js';
import { type SessionEntry, groupSessions } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  ContextMenu,
  Dialog,
  IconClose,
  IconEdit,
  IconPin,
  IconPlus,
  IconSearch,
  Input,
  type MenuEntry,
  Skeleton,
} from '../../ui/index.js';
import { setSessionArchived } from '../sessions/sessionOverrides.js';
import { ProjectFolder } from '../views/ProjectFolder.js';
import { RenameDialog } from './RenameDialog.js';
import '../sessions/sessions.css';

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export function ContextSidebar(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const setSessions = useAppStore((s) => s.setSessions);
  const refreshSessions = useAppStore((s) => s.refreshSessions);
  const startSession = useAppStore((s) => s.startSession);
  const navigate = useAppStore((s) => s.navigate);
  const route = useAppStore((s) => s.route);
  const renameSession = useAppStore((s) => s.renameSession);
  const togglePin = useAppStore((s) => s.togglePin);
  const archiveSession = useAppStore((s) => s.archiveSession);
  const openOverlay = useAppStore((s) => s.openOverlay);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [renaming, setRenaming] = useState<SessionEntry | null>(null);
  const [deleting, setDeleting] = useState<SessionEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [onlyCurrent, setOnlyCurrent] = useState(false);
  const [branch, setBranch] = useState<string | null>(null);
  const busy = useAppStore((s) => s.running || s.startingSession);
  const currentId = useAppStore((s) => s.id);

  useEffect(() => {
    let cancelled = false;
    if (cwd.length === 0) {
      setBranch(null);
      return;
    }
    void getGitBranch(cwd)
      .then((value) => {
        if (!cancelled) setBranch(value);
      })
      .catch(() => {
        if (!cancelled) setBranch(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  const loadSessions = useCallback(async () => {
    if (!cwd) {
      setSessions([]);
      setLoadError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await listSessions(cwd);
      setSessions(
        list.map((m) => ({
          id: m.id,
          title: m.title,
          model: m.model,
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        })),
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [cwd, setSessions]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  // The column filter scopes to this list only (HELION_SHIP §6): it never
  // widens into global/command search.
  const needle = filter.trim().toLowerCase();
  const visibleSessions = sessions.filter((s) => {
    if (onlyCurrent && s.id !== currentId) return false;
    if (needle.length === 0) return true;
    const title = (overrides[s.id]?.title ?? s.title).toLowerCase();
    return title.includes(needle) || s.model.toLowerCase().includes(needle);
  });
  const groups = groupSessions(visibleSessions, overrides, Date.now());
  const archived = visibleSessions.filter((s) => overrides[s.id]?.archived === true);

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) await startSession(path);
  };

  const beginRename = (session: SessionEntry): void => setRenaming(session);

  const confirmDelete = async (): Promise<void> => {
    const target = deleting;
    if (target === null || !cwd) return;
    setDeleteBusy(true);
    try {
      const removed = await deleteSession(cwd, target.id);
      if (!removed) {
        // The session was not there to delete. Saying it was deleted
        // would be a lie the user can check.
        setActionError(`session not found: ${target.id}`);
        setDeleting(null);
        await refreshSessions();
        return;
      }
      setDeleting(null);
      setActionError(null);
      if (route.name === 'chat' && route.sessionId === target.id) {
        navigate({ name: 'home' });
      }
      await refreshSessions();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const rowMenuEntries = (session: SessionEntry, pinned: boolean): MenuEntry[] => {
    const isArchived = overrides[session.id]?.archived === true;
    return [
      { id: 'rename', label: 'Rename', onSelect: () => beginRename(session) },
      { id: 'pin', label: pinned ? 'Unpin' : 'Pin', onSelect: () => togglePin(session.id) },
      isArchived
        ? {
            id: 'unarchive',
            label: 'Unarchive',
            onSelect: () => setSessionArchived(session.id, false),
          }
        : { id: 'archive', label: 'Archive', onSelect: () => archiveSession(session.id) },
      { kind: 'separator' },
      {
        id: 'delete',
        label: 'Delete',
        danger: true,
        onSelect: () => setDeleting(session),
      },
    ];
  };

  return (
    <aside className="context-sidebar">
      <div className="context-project">
        <div className="context-project-name" title={cwd || undefined}>
          <ProjectFolder size={25} />
          {cwd ? basename(cwd) : 'No project'}
        </div>
        {branch !== null ? <div className="context-project-branch">{branch}</div> : null}
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void openProject()}>
          {cwd ? 'Switch project' : 'Open project'}
        </Button>
      </div>
      <div className="context-section-label context-sessions-label">Sessions</div>
      <Button
        variant="secondary"
        size="sm"
        className="context-new-session"
        aria-label="+ New session"
        onClick={() => openOverlay('newSession')}
      >
        <IconPlus />
        New session
      </Button>
      <div className="context-query">
        <IconSearch />
        <Input
          className="context-filter"
          aria-label="Filter sessions"
          placeholder="Filter sessions…"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      <button
        type="button"
        className="context-current-toggle"
        aria-pressed={onlyCurrent}
        onClick={() => setOnlyCurrent((value) => !value)}
      >
        Current session only
      </button>
      <div className="context-session-groups">
        {actionError !== null ? (
          <div className="context-inline-error" role="alert">
            <span>{actionError}</span>
            <Button variant="secondary" size="sm" onClick={() => setActionError(null)}>
              Dismiss
            </Button>
          </div>
        ) : null}
        {loadError !== null ? (
          <div className="context-inline-error" role="alert">
            <span>Sessions could not be loaded.</span>
            <span>{loadError}</span>
            <Button variant="secondary" size="sm" onClick={() => void loadSessions()}>
              Retry
            </Button>
          </div>
        ) : null}
        {!cwd ? (
          <div className="context-empty">Open a project to see sessions.</div>
        ) : loading && groups.length === 0 && archived.length === 0 ? (
          <div className="context-loading" aria-label="Loading sessions">
            <Skeleton width="80%" />
            <Skeleton width="65%" />
            <Skeleton width="72%" />
          </div>
        ) : loadError === null && groups.length === 0 && archived.length === 0 ? (
          <div className="context-empty">
            {needle.length > 0
              ? `No sessions match "${filter.trim()}".`
              : onlyCurrent
                ? currentId === null
                  ? 'No active session.'
                  : 'Current session is not in the list.'
                : 'No sessions yet.'}
          </div>
        ) : (
          <>
            {groups.map((group) => (
              <div key={group.id} className="context-group">
                <div className="context-group-label">{group.label}</div>
                {group.sessions.map((session) => {
                  const pinned = overrides[session.id]?.pinned === true;
                  const active = route.name === 'chat' && route.sessionId === session.id;
                  const title = overrides[session.id]?.title ?? session.title;
                  return (
                    <ContextMenu
                      key={session.id}
                      aria-label="Session actions"
                      entries={rowMenuEntries(session, pinned)}
                    >
                      <div
                        className={
                          active ? 'context-session context-session-active' : 'context-session'
                        }
                      >
                        <button
                          type="button"
                          className="context-session-main"
                          title={`${session.model} · ${new Date(session.updatedAt).toLocaleString()}`}
                          onClick={() => navigate({ name: 'chat', sessionId: session.id })}
                        >
                          <span className="context-session-title">
                            {active ? (
                              <span className="context-session-dot" aria-hidden="true" />
                            ) : null}
                            {title}
                          </span>
                          <span className="context-session-meta">
                            {new Date(session.updatedAt).toLocaleDateString()}
                          </span>
                        </button>
                        <span className="context-session-actions">
                          <button
                            type="button"
                            className="context-action"
                            aria-label={pinned ? 'Unpin session' : 'Pin session'}
                            onClick={() => togglePin(session.id)}
                          >
                            <IconPin size={16} />
                          </button>
                          <button
                            type="button"
                            className="context-action"
                            aria-label="Rename session"
                            onClick={() => beginRename(session)}
                          >
                            <IconEdit size={16} />
                          </button>
                          <button
                            type="button"
                            className="context-action"
                            aria-label="Archive session"
                            onClick={() => archiveSession(session.id)}
                          >
                            <IconClose size={16} />
                          </button>
                        </span>
                      </div>
                    </ContextMenu>
                  );
                })}
              </div>
            ))}
            {archived.length > 0 ? (
              <div className="context-group context-archived-group">
                <div className="context-group-label">Archived</div>
                {archived.map((session) => {
                  const title = overrides[session.id]?.title ?? session.title;
                  return (
                    <div key={session.id} className="context-session context-session-archived">
                      <button
                        type="button"
                        className="context-session-main"
                        onClick={() => navigate({ name: 'chat', sessionId: session.id })}
                      >
                        <span className="context-session-title">{title}</span>
                        <span className="context-session-meta">
                          {new Date(session.updatedAt).toLocaleDateString()}
                        </span>
                      </button>
                      <span className="context-session-actions">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSessionArchived(session.id, false)}
                        >
                          Unarchive
                        </Button>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </>
        )}
      </div>
      <RenameDialog
        open={renaming !== null}
        title="Rename session"
        initialValue={renaming ? (overrides[renaming.id]?.title ?? renaming.title) : ''}
        onConfirm={(value) => {
          if (renaming) renameSession(renaming.id, value);
        }}
        onClose={() => setRenaming(null)}
      />
      <Dialog
        open={deleting !== null}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        title="Delete session"
        onConfirm={() => void confirmDelete()}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleteBusy} onClick={() => void confirmDelete()}>
              Delete
            </Button>
          </>
        }
      >
        <p className="new-session-note">
          {deleting !== null
            ? `Delete "${overrides[deleting.id]?.title ?? deleting.title}"? This cannot be undone.`
            : ''}
        </p>
      </Dialog>
    </aside>
  );
}
