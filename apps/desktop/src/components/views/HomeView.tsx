import type React from 'react';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { groupSessions } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  Badge,
  Button,
  EmptyState,
  IconChat,
  IconFolder,
  IconLogoMark,
  IconSettings,
} from '../../ui/index.js';
import { Composer } from '../chat/Composer.js';
import { basename, formatModified } from '../files/format.js';

/** Persisted last-turn outcome label (SHIP §7.1); null when unrecorded. */
export function outcomeLabel(session: {
  lastOutcome?: string | null;
  lastChecks?: string | null;
}): string | null {
  switch (session.lastOutcome) {
    case 'completed':
      return session.lastChecks === 'passed'
        ? 'Completed · checks passed'
        : session.lastChecks === 'failed'
          ? 'Completed · checks failed'
          : session.lastChecks === 'blocked'
            ? 'Completed · checks blocked'
            : 'Completed';
    case 'plan':
      return 'Plan proposed';
    case 'aborted':
      return 'Stopped';
    case 'limit':
      return 'Limit reached';
    case 'error':
      return 'Error';
    default:
      return null;
  }
}

function outcomeVariant(session: { lastOutcome?: string | null; lastChecks?: string | null }):
  | 'success'
  | 'warning'
  | 'error'
  | 'neutral' {
  if (session.lastOutcome === 'completed' && session.lastChecks !== 'failed') return 'success';
  if (session.lastOutcome === 'completed') return 'warning';
  if (session.lastOutcome === 'error') return 'error';
  if (session.lastOutcome === 'limit') return 'warning';
  return 'neutral';
}

function greetingFor(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function HomeView(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const startSession = useAppStore((s) => s.startSession);
  const navigate = useAppStore((s) => s.navigate);
  const openOverlay = useAppStore((s) => s.openOverlay);
  const error = useAppStore((s) => s.error);
  const running = useAppStore((s) => s.running);
  const setDraft = useAppStore((s) => s.setDraft);

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) await startSession(path);
  };

  if (cwd.length === 0) {
    const recentProjects = projects.slice(0, 5);
    return (
      <main className="home launch">
        <div className="home-inner">
          <div className="launch-logo">
            <IconLogoMark size={80} />
          </div>
          <h1>Welcome to Helion</h1>
          <p>Open a project to start working with your code.</p>
          <div className="launch-actions">
            <Button onClick={() => void openProject()}>
              <IconFolder size={18} />
              Open project
            </Button>
            <Button variant="secondary" onClick={() => openOverlay('onboarding')}>
              <IconSettings size={18} />
              Guided setup
            </Button>
          </div>
          {error && (
            <div role="alert" className="context-inline-error">
              {error}
            </div>
          )}
          {recentProjects.length > 0 ? (
            <section className="home-recent" aria-label="Recent projects">
              <h2 className="home-recent-title">Recent projects</h2>
              <ul className="home-recent-list">
                {recentProjects.map((project) => (
                  <li key={project.path} className="home-recent-row">
                    <button
                      type="button"
                      className="home-recent-open"
                      title={project.path}
                      onClick={() => void startSession(project.path)}
                    >
                      <IconFolder size={16} />
                      <span className="home-recent-session">{project.name}</span>
                      <span className="project-path">{project.path}</span>
                      <Badge>{formatModified(project.lastOpenedAt) ?? ''}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </main>
    );
  }

  const recent = groupSessions(sessions, overrides, Date.now())
    .flatMap((group) => group.sessions)
    .slice(0, 5);

  return (
    <main className="home">
      <div className="home-inner">
        <div className="home-emblem">
          <IconLogoMark size={48} />
        </div>
        <h1 className="home-greeting">{greetingFor(new Date().getHours())}</h1>
        <p className="home-question">What are we building?</p>
        {error && (
          <div role="alert" className="context-inline-error">
            {error}
          </div>
        )}
        <div className="home-composer">
          <Composer autoFocus />
        </div>
        <div className="home-actions" aria-label="Quick actions">
          <Button
            disabled={running}
            variant="secondary"
            size="sm"
            onClick={() => void openProject()}
          >
            Open project
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={
              recent[0]
                ? () => navigate({ name: 'chat', sessionId: recent[0]!.id })
                : () => void startSession(cwd)
            }
          >
            {recent[0] ? 'Continue session' : `New session on ${basename(cwd)}`}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={changedFiles.length === 0}
            onClick={() => navigate({ name: 'files' })}
          >
            Review changes
          </Button>
        </div>
        <div className="home-actions" aria-label="Sample prompts">
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setDraft(
                'Suggest a small, focused edit to improve readability in this project. Explain the change before editing.',
              )
            }
          >
            Try a sample edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setDraft(
                'Explore this project and propose a step by step plan for improving test coverage.',
              )
            }
          >
            Review a plan
          </Button>
        </div>
        {recent.length === 0 ? (
          <EmptyState
            className="home-empty"
            icon={<IconChat size={24} />}
            title="Ready when you are."
            description="Start a new session or continue recent work."
            action={<Button onClick={() => void startSession(cwd)}>New session</Button>}
          />
        ) : (
          <section className="home-recent" aria-label="Recent work">
            <h2 className="home-recent-title">Recent work</h2>
            <ul className="home-recent-list">
              {recent.map((session) => (
                <li key={session.id} className="home-recent-row">
                  <button
                    type="button"
                    className="home-recent-open"
                    onClick={() => navigate({ name: 'chat', sessionId: session.id })}
                  >
                    <span className="home-recent-session">
                      {overrides[session.id]?.title ?? session.title}
                    </span>
                    {(() => {
                      const label = outcomeLabel(session);
                      return label ? (
                        <Badge variant={outcomeVariant(session)}>{label}</Badge>
                      ) : null;
                    })()}
                    <Badge>{new Date(session.updatedAt).toLocaleDateString()}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
