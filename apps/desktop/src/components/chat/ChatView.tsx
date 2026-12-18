import { useEffect, useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { deriveAgentStatus, sessionDisplayTitle } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  EmptyState,
  IconButton,
  IconChat,
  IconChevronLeft,
  IconLogoMark,
  IconMoreHorizontal,
  Menu,
  type MenuEntry,
} from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';
import { RenameDialog } from '../shell/RenameDialog.js';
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

const STATUS_LABEL = {
  ready: 'Ready',
  working: 'Working',
  'needs-attention': 'Needs attention',
} as const;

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
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const setDraft = useAppStore((s) => s.setDraft);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const route = useAppStore((s) => s.route);
  const notify = useNotifier();

  const moreMenu = useMenuAnchor();
  const [renameOpen, setRenameOpen] = useState(false);

  useEffect(() => {
    if (route.name === 'chat' && route.sessionId.length > 0 && route.sessionId !== id && !running) {
      void loadSession(route.sessionId);
    }
  }, [route, id, running, loadSession]);

  const status = deriveAgentStatus({
    running,
    error,
    hasPendingPermission: pendingPermission !== null,
  });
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
    { id: 'export', label: 'Export (not yet available)', disabled: true },
    { id: 'details', label: 'Session details (not yet available)', disabled: true },
  ];

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) await startSession(path);
  };

  return (
    <section className="chat-view">
      <header className="chat-header">
        <IconButton label="Go back" onClick={back}>
          <IconChevronLeft size={16} />
        </IconButton>
        <div className="chat-header-titles">
          <h2 className="chat-header-title">{title}</h2>
          <span className={`chat-header-status chat-header-status-${status}`}>
            {STATUS_LABEL[status]}
          </span>
        </div>
        <span className="chat-header-model">{model ?? ''}</span>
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
          {messages.length === 0 ? (
            cwd.length === 0 ? (
              <EmptyState
                className="chat-empty"
                icon={<IconLogoMark size={32} />}
                title="No workspace yet"
                description="Open a project to give Helion a place to work."
                action={<Button onClick={() => void openProject()}>Open project</Button>}
              />
            ) : (
              <EmptyState
                className="chat-empty"
                icon={<IconChat size={24} />}
                title="Ready when you are."
                description="Start a new session or continue recent work."
                action={<Button onClick={() => void startSession(cwd)}>New session</Button>}
              />
            )
          ) : (
            <MessageList />
          )}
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
                  disabled={lastUserText.length === 0}
                  onClick={() => void sendUserMessage(lastUserText)}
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
