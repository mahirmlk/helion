import { useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { type ProjectReviewSnapshot, getProjectReview } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import type { SidebarProject } from '../../state/types.js';
import {
  Badge,
  Button,
  ContextMenu,
  Dialog,
  EmptyState,
  IconButton,
  IconFolder,
  IconMoreHorizontal,
  Input,
  Menu,
  type MenuEntry,
} from '../../ui/index.js';
import { basename, formatModified } from '../files/format.js';
import { useOptionalToast } from '../overlays/toastBridge.js';
import './projects.css';

export function ProjectsView(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const starting = useAppStore((s) => s.startingSession);
  const projects = useAppStore((s) => s.projects);
  const [openError, setOpenError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const toast = useOptionalToast();

  const open = async (path: string, force = false): Promise<void> => {
    const state = useAppStore.getState();
    if (state.startingSession) return;
    setOpenError(null);
    if (path === state.cwd && state.id && state.error === null) {
      state.navigate({ name: 'chat', sessionId: state.id });
      return;
    }
    if (state.running && !force) {
      setPendingOpen(path);
      return;
    }
    await state.startSession(path, undefined, force);
    setOpenError(useAppStore.getState().error);
  };

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) void open(path);
  };

  const confirmPendingSwitch = (): void => {
    const path = pendingOpen;
    setPendingOpen(null);
    if (path !== null) void open(path, true);
  };

  const copyPath = (path: string): void => {
    const written = navigator.clipboard?.writeText(path);
    if (written === undefined) return;
    void written.then(
      () => toast?.({ variant: 'success', title: 'Path copied' }),
      () => undefined,
    );
  };

  const trimmed = query.trim().toLowerCase();
  const visible =
    trimmed.length === 0
      ? projects
      : projects.filter(
          (p) => p.name.toLowerCase().includes(trimmed) || p.path.toLowerCase().includes(trimmed),
        );

  return (
    <main className="projects-view">
      <div className="projects-inner">
        <header className="projects-header">
          <div>
            <h1 className="projects-title">Projects</h1>
            <p className="projects-subtitle">
              {projects.length === 0
                ? 'Open a folder to give Helion a place to work.'
                : `${projects.length} ${projects.length === 1 ? 'project' : 'projects'} on this machine`}
            </p>
          </div>
          <Button loading={starting} onClick={() => void openProject()}>
            <IconFolder size={16} />
            Open project
          </Button>
        </header>
        {openError !== null ? (
          <p className="projects-error" role="alert">
            {openError}
          </p>
        ) : null}
        {projects.length === 0 ? (
          <EmptyState
            icon={<IconFolder size={24} />}
            title="No projects yet"
            description="Projects you open with Helion are listed here."
          />
        ) : (
          <>
            <Input
              className="projects-search"
              placeholder="Search projects..."
              aria-label="Search projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {visible.length === 0 ? (
              <p className="projects-no-match">{`No projects match "${query.trim()}".`}</p>
            ) : (
              <ul className="projects-list" aria-label="Projects">
                {visible.map((project) => (
                  <ProjectRow
                    key={project.path}
                    project={project}
                    active={project.path === cwd}
                    onOpen={open}
                    onCopyPath={copyPath}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <Dialog
        open={pendingOpen !== null}
        onClose={() => setPendingOpen(null)}
        title="Switch project?"
        onConfirm={confirmPendingSwitch}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingOpen(null)}>
              Stay
            </Button>
            <Button onClick={confirmPendingSwitch}>Switch anyway</Button>
          </>
        }
      >
        <p>Helion is working in {cwd ? basename(cwd) : 'the current project'}.</p>
        <p>Switching projects will stop this run.</p>
      </Dialog>
    </main>
  );
}

function ProjectRow({
  project,
  active,
  onOpen,
  onCopyPath,
}: {
  project: SidebarProject;
  active: boolean;
  onOpen(path: string): void;
  onCopyPath(path: string): void;
}): React.ReactElement {
  const removeProject = useAppStore((s) => s.removeProject);
  const menu = useMenuAnchor();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [review, setReview] = useState<ProjectReviewSnapshot | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const toggleReview = (): void => {
    const next = !reviewOpen;
    setReviewOpen(next);
    if (next && review === null && reviewError === null) {
      getProjectReview(project.path).then(
        (snapshot) => setReview(snapshot),
        (err: unknown) => setReviewError(err instanceof Error ? err.message : 'review unavailable'),
      );
    }
  };

  const entries: MenuEntry[] = [
    { id: 'open', label: 'Open', onSelect: () => onOpen(project.path) },
    { id: 'review', label: 'Review configuration', onSelect: toggleReview },
    { id: 'copy-path', label: 'Copy path', onSelect: () => onCopyPath(project.path) },
    { kind: 'separator' },
    {
      id: 'remove',
      label: 'Remove from list',
      danger: true,
      onSelect: () => removeProject(project.path),
    },
  ];

  const opened = formatModified(project.lastOpenedAt);
  const sessionLabel =
    project.sessionCount === 1 ? '1 session' : `${project.sessionCount} sessions`;

  return (
    <li className={active ? 'projects-row projects-row-active' : 'projects-row'}>
      <ContextMenu aria-label="Project actions" entries={entries}>
        <button
          type="button"
          className="projects-row-main"
          onClick={() => onOpen(project.path)}
          title={project.path}
        >
          <span className="projects-row-icon" aria-hidden="true">
            <IconFolder size={18} />
          </span>
          <span className="projects-row-body">
            <span className="projects-row-name">{project.name}</span>
            <span className="projects-row-path">{project.path}</span>
          </span>
          <span className="projects-row-meta">
            {active ? <Badge variant="accent">Current</Badge> : null}
            <span className="projects-row-when">
              {opened === null ? sessionLabel : `${sessionLabel} \u00b7 ${opened}`}
            </span>
          </span>
        </button>
      </ContextMenu>
      <span className="projects-row-actions">
        <IconButton label={`Actions for ${project.name}`} onClick={menu.openFrom}>
          <IconMoreHorizontal size={16} />
        </IconButton>
      </span>
      <Menu
        open={menu.isOpen}
        onClose={menu.close}
        entries={entries}
        aria-label={`Actions for ${project.name}`}
        style={menu.fixedStyle}
      />
      {reviewOpen ? <ProjectReviewPane review={review} error={reviewError} /> : null}
    </li>
  );
}

function ProjectReviewPane({
  review,
  error,
}: {
  review: ProjectReviewSnapshot | null;
  error: string | null;
}): React.ReactElement {
  if (error !== null) {
    return (
      <div className="projects-review" role="status">
        Review unavailable: {error}
      </div>
    );
  }
  if (review === null) {
    return (
      <div className="projects-review" role="status">
        Loading review…
      </div>
    );
  }
  const trustBadge =
    review.trust.state === 'trusted' ? (
      <Badge variant="success">Trusted</Badge>
    ) : review.trust.state === 'untrusted' ? (
      <Badge variant="warning">Untrusted</Badge>
    ) : (
      <Badge>Not configured</Badge>
    );
  return (
    <div className="projects-review" aria-label="Project review">
      <section className="projects-review-section">
        <h3>Rules</h3>
        <ul>
          {review.rules.sources.map((source) => (
            <li key={source.path}>
              <code>{source.path}</code>{' '}
              {source.present ? <Badge variant="success">Present</Badge> : <Badge>Absent</Badge>}
            </li>
          ))}
        </ul>
        {review.rules.active ? (
          <p>
            Active: <code>{review.rules.active.source}</code>{' '}
            {review.rules.active.trusted ? (
              <Badge variant="success">Trusted</Badge>
            ) : (
              <Badge variant="warning">Untrusted</Badge>
            )}{' '}
            <code>{review.rules.active.digestShort}…</code>
            {review.rules.active.truncated ? ' (truncated)' : ''}
          </p>
        ) : (
          <p>No active rule file.</p>
        )}
      </section>
      <section className="projects-review-section">
        <h3>Hooks</h3>
        <p>
          User:{' '}
          {review.hooks.user.present ? review.hooks.user.events.join(', ') || 'configured' : 'none'}
        </p>
        <p>
          Project:{' '}
          {review.hooks.project.present
            ? review.hooks.project.allowed
              ? review.hooks.project.events.join(', ') || 'configured'
              : 'present but blocked (set HELION_ALLOW_PROJECT_HOOKS=1 to allow)'
            : 'none'}
        </p>
      </section>
      <section className="projects-review-section">
        <h3>Endpoint</h3>
        <p>
          {review.endpoint.providerId} · {review.endpoint.model} ·{' '}
          {review.endpoint.host ?? 'provider default host'} ({review.endpoint.source}
          {review.endpoint.sourcePath ? `, ${review.endpoint.sourcePath}` : ''})
        </p>
      </section>
      <section className="projects-review-section">
        <h3>Permissions</h3>
        <ul>
          {review.permissions.sources.map((source, index) => (
            <li key={`${source.kind}-${index}`}>
              {source.kind}: {source.file ?? 'none'}{' '}
              {source.applied ? <Badge variant="success">Applied</Badge> : <Badge>Skipped</Badge>}
            </li>
          ))}
        </ul>
      </section>
      <section className="projects-review-section">
        <h3>Trust</h3>
        <p>
          {trustBadge}{' '}
          {review.trust.fingerprintShort ? <code>{review.trust.fingerprintShort}…</code> : null}
        </p>
      </section>
    </div>
  );
}
