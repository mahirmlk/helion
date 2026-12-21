import { useEffect, useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';

import { sessionDisplayTitle } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  IconActivity,
  IconButton,
  IconChevronLeft,
  IconFiles,
  IconListChecks,
  IconLogoMark,
  IconMoreHorizontal,
  Menu,
  type MenuEntry,
} from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';
import { RenameDialog } from '../shell/RenameDialog.js';
import { HomeView } from '../views/HomeView.js';
import { AgentActivity } from './AgentActivity.js';
import { ChatScroll } from './ChatScroll.js';
import { ChatSearchProvider } from './ChatSearch.js';
import { Composer } from './Composer.js';
import { ContextStack } from './ContextStack.js';
import { ConversationTimeline } from './ConversationTimeline.js';
import { MessageList } from './MessageList.js';
import { PlanProgress } from './PlanProgress.js';
import { RunHeader } from './RunHeader.js';
import './chat.css';
import './chat-power.css';

function isConnectionError(message: string): boolean {
  return /sidecar|connect|refused|unreachable|backend|runtime|ipc|invoke|fetch|network/i.test(
    message,
  );
}

function friendlyErrorSummary(message: string): string {
  return isConnectionError(message)
    ? 'Helion could not connect to the agent runtime. Check the runtime status, then try again.'
    : 'Something went wrong while Helion was working. You can retry the last step.';
}

export function ChatView(): React.ReactElement {
  const id = useAppStore((s) => s.id);
  const cwd = useAppStore((s) => s.cwd);
  const model = useAppStore((s) => s.model);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const messages = useAppStore((s) => s.messages);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const navigate = useAppStore((s) => s.navigate);
  const back = useAppStore((s) => s.back);
  const renameSession = useAppStore((s) => s.renameSession);
  const togglePin = useAppStore((s) => s.togglePin);
  const archiveSession = useAppStore((s) => s.archiveSession);
  const clearMessages = useAppStore((s) => s.clearMessages);
  const startSession = useAppStore((s) => s.startSession);
  const loadSession = useAppStore((s) => s.loadSession);
  const resumeSession = useAppStore((s) => s.resumeSession);
  const viewingHistory = useAppStore((s) => s.viewingHistory);
  const turnOutcome = useAppStore((s) => s.turnOutcome);
  const setDraft = useAppStore((s) => s.setDraft);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const route = useAppStore((s) => s.route);
  const notify = useNotifier();

  const draft = useAppStore((s) => s.draft);
  const starting = useAppStore((s) => s.startingSession);
  const hasHistory = useAppStore((s) => s.navPast.length > 0);
  const moreMenu = useMenuAnchor();
  const [renameOpen, setRenameOpen] = useState(false);

  useEffect(() => {
    if (route.name === 'chat' && route.sessionId.length > 0 && route.sessionId !== id && !running) {
      void loadSession(route.sessionId);
    }
  }, [route, id, running, loadSession]);

  const title = sessionDisplayTitle({ sessionId: id, messages, sessions, overrides });
  const pinned = id !== null && overrides[id]?.pinned === true;
  const lastUserText = messages.findLast((m) => m.role === 'user')?.text ?? '';
  const connectionError = error !== null && isConnectionError(error);

  const moreEntries: MenuEntry[] = [
    { id: 'rename', label: 'Rename', disabled: id === null, onSelect: () => setRenameOpen(true) },
    {
      id: 'pin',
      label: pinned ? 'Unpin' : 'Pin',
      disabled: id === null,
      onSelect: () => {
        if (id !== null) togglePin(id);
      },
    },
    {
      id: 'clear',
      label: 'Clear messages',
      disabled: messages.length === 0,
      onSelect: clearMessages,
    },
    {
      id: 'archive',
      label: 'Archive',
      disabled: id === null,
      onSelect: () => {
        if (id !== null) {
          archiveSession(id);
          notify('success', 'Session archived');
        }
      },
    },
    { kind: 'separator' },
    { id: 'details', label: 'View activity', onSelect: () => navigate({ name: 'activity' }) },
  ];

  if (!cwd) return <HomeView />;
  const examples = [
    {
      label: 'Explore the code',
      icon: IconFiles,
      prompt: 'Explain the structure of this project and walk me through its main entry points.',
    },
    {
      label: 'Review changes',
      icon: IconActivity,
      prompt:
        'Review my current changes for bugs and regressions. Include file paths and line numbers.',
    },
    {
      label: 'Find test gaps',
      icon: IconListChecks,
      prompt:
        'Identify untested behavior in this project and suggest the most valuable tests to add.',
    },
  ];
  return (
    <section className="chat-view">
      <header className="chat-header">
        <IconButton label="Go back" onClick={hasHistory ? back : () => navigate({ name: 'home' })}>
          <IconChevronLeft size={16} />
        </IconButton>
        <div className="chat-header-titles">
          <h2 className="chat-header-title">{title}</h2>
        </div>
        <IconButton label="Session menu" aria-haspopup="menu" onClick={moreMenu.openFrom}>
          <IconMoreHorizontal size={16} />
        </IconButton>
        <Menu
          open={moreMenu.isOpen}
          onClose={moreMenu.close}
          entries={moreEntries}
          aria-label="Session menu"
          style={moreMenu.fixedStyle}
        />
      </header>
      <ChatSearchProvider>
        <ChatScroll>
          {messages.length > 0 ? (
            <MessageList />
          ) : !viewingHistory && !error ? (
            <div className="chat-empty">
              <div className="home-emblem">
                <IconLogoMark size={48} />
              </div>
              <h2>{starting ? 'Opening project…' : 'What are we building?'}</h2>
              {!draft && !running && (
                <div className="chat-starters">
                  {examples.map(({ label, icon: Icon, prompt }) => (
                    <Button
                      key={label}
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setDraft(prompt);
                        document.getElementById('chat-composer')?.focus();
                      }}
                    >
                      <Icon />
                      {label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ) : null}
          {error ? (
            <div role="alert" className="chat-error">
              <p className="chat-error-summary">{friendlyErrorSummary(error)}</p>
              <details className="chat-error-details">
                <summary>Details</summary>
                <pre className="chat-error-raw">{error}</pre>
              </details>
              <div className="chat-error-actions">
                <Button
                  size="sm"
                  disabled={running || starting || viewingHistory}
                  onClick={() =>
                    lastUserText ? void sendUserMessage(lastUserText) : void startSession(cwd)
                  }
                >
                  Retry
                </Button>
                {connectionError ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate({ name: 'settings', section: 'advanced' })}
                  >
                    Diagnostics
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </ChatScroll>
        <ConversationTimeline />
      </ChatSearchProvider>
      <AgentActivity />
      <PlanProgress />
      <RunHeader />
      {viewingHistory ? (
        <div className="chat-history-banner" role="status">
          <span>Viewing history — read-only. Nothing sent here reaches a model.</span>
          <span className="chat-history-actions">
            <Button
              size="sm"
              variant="secondary"
              disabled={id === null}
              onClick={() => {
                if (id !== null) void resumeSession(id);
              }}
            >
              Resume session
            </Button>
            <Button size="sm" onClick={() => void startSession(cwd)}>
              New session
            </Button>
          </span>
        </div>
      ) : null}
      {!viewingHistory && turnOutcome?.kind === 'plan' ? (
        <div className="chat-history-banner" role="status">
          <span>
            Plan ready — no changes were made. Review the steps, then start Build explicitly.
          </span>
          <span className="chat-history-actions">
            <Button
              size="sm"
              onClick={() => {
                void startSession(cwd, model ?? undefined, true, { plan: false }).then(() => {
                  setDraft('Implement the plan above. ');
                });
              }}
            >
              Start Build
            </Button>
          </span>
        </div>
      ) : null}
      <ContextStack />
      <Composer />
      <RenameDialog
        open={renameOpen}
        title="Rename session"
        initialValue={title}
        onConfirm={(value) => {
          if (id !== null) renameSession(id, value);
        }}
        onClose={() => setRenameOpen(false)}
      />
    </section>
  );
}
