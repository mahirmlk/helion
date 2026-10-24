import { useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';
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
  const running = useAppStore((s) => s.running);
  const projects = useAppStore((s) => s.projects);
  const startSession = useAppStore((s) => s.startSession);
  const [query, setQuery] = useState('');
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const toast = useOptionalToast();

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) void startSession(path);
  };

  const requestOpen = (path: string): void => {
    if (running && path !== cwd) {
      setPendingOpen(path);
      return;
    }
    void startSession(path);
  };

  const confirmPendingSwitch = (): void => {
    const path = pendingOpen;
    setPendingOpen(null);
    if (path !== null) void startSession(path, undefined, true);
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
          <Button onClick={() => void openProject()}>Open project</Button>
        </header>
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
                    onOpen={requestOpen}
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
        <p>Switching projects will leave this run in the background.</p>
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

  const entries: MenuEntry[] = [
    { id: 'open', label: 'Open', onSelect: () => onOpen(project.path) },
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
    </li>
  );
}
