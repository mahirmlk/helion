import type React from 'react';
import { useState } from 'react';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { COMPOSER_MAX_LENGTH } from '../../state/slices/composer.js';
import { groupSessions } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  Badge,
  Button,
  IconChat,
  IconDiff,
  IconLogoMark,
  IconPin,
  IconSend,
  IconSettings,
  SegmentedControl,
} from '../../ui/index.js';
import { Composer } from '../chat/Composer.js';
import { PromptShelf } from '../chat/PromptShelf.js';
import { basename, formatModified } from '../files/format.js';
import { ProjectFolder } from './ProjectFolder.js';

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

export function greetingFor(hour: number): string {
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

  const draft = useAppStore((s) => s.draft);
  const starting = useAppStore((s) => s.startingSession);
  const [mode, setMode] = useState<'build' | 'plan'>('build');
  const launch = (path: string) => startSession(path, undefined, false, { plan: mode === 'plan' });
  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) await launch(path);
  };

  if (cwd.length === 0) {
    const recentProjects = [...projects]
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.lastOpenedAt - a.lastOpenedAt)
      .slice(0, 4);
    return (
      <main className="home launch">
        <div className="home-inner">
          <div className="launch-logo">
            <IconLogoMark size={80} />
          </div>
          <h1>Welcome to Helion</h1>
          <p className="launch-lead">Open a project to start working with your code.</p>
          <div className="composer-box launch-box">
            <textarea
              className="composer-textarea"
              id="project-brief"
              aria-label="Draft a task"
              placeholder="What would you like to build?"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  (e.ctrlKey || e.metaKey) &&
                  !starting &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void openProject();
                }
              }}
            />
            {draft.length > COMPOSER_MAX_LENGTH && (
              <div role="alert" className="composer-notice">
                Shorten your draft to {COMPOSER_MAX_LENGTH} characters before sending.
              </div>
            )}
            <div className="composer-footer">
              <Button
                className="folder-picker"
                variant="secondary"
                disabled={starting}
                onClick={() => void openProject()}
              >
                <ProjectFolder size={21} />
                Open project
              </Button>
              <SegmentedControl
                aria-label="Session mode"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'build', label: 'Build' },
                  { value: 'plan', label: 'Plan' },
                ]}
              />
              <Button
                className="launch-setup"
                variant="ghost"
                onClick={() => openOverlay('onboarding')}
              >
                <IconSettings />
                Guided setup
              </Button>
              <Button
                className="composer-send"
                aria-label="Choose a folder and continue with draft"
                title="Choose a folder and continue editing"
                disabled={starting || !draft.trim()}
                onClick={() => void openProject()}
              >
                <IconSend size={18} />
              </Button>
            </div>
          </div>
          <PromptShelf target="project-brief" />
          {error && (
            <div role="alert" className="context-inline-error">
              {error}
            </div>
          )}
          {recentProjects.length > 0 && (
            <section className="home-recent" aria-label="Recent projects">
              <div className="recent-heading">
                <h2>Recent projects</h2>
                <button type="button" onClick={() => navigate({ name: 'projects' })}>
                  View all
                </button>
              </div>
              <div className="recent-folders">
                {recentProjects.map((p) => (
                  <button
                    key={p.path}
                    type="button"
                    disabled={starting}
                    title={p.path}
                    onClick={() => void launch(p.path)}
                  >
                    <ProjectFolder size={39} />
                    <span>
                      <strong>{p.name}</strong>
                      <small>{formatModified(p.lastOpenedAt) || p.path}</small>
                    </span>
                    {p.pinned && <IconPin />}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    );
  }

  const recent = groupSessions(sessions, overrides, Date.now())
    .flatMap((group) => group.sessions)
    .slice(0, 5);

  return (
    <main className="home project-home">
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
          {!running && <PromptShelf projectHome />}
        </div>
        <div className="home-actions" aria-label="Quick actions">
          <Button
            disabled={running}
            variant="secondary"
            size="sm"
            onClick={() => void openProject()}
          >
            <ProjectFolder size={18} />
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
            <IconChat />
            {recent[0] ? 'Continue session' : `New session on ${basename(cwd)}`}
          </Button>
          {changedFiles.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => navigate({ name: 'files' })}>
              <IconDiff />
              Review changes ({changedFiles.length})
            </Button>
          )}
        </div>
        {recent.length > 0 && (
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
