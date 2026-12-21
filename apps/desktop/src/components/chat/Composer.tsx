import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import { readFile } from '../../state/ipc.js';
import { COMPOSER_MAX_LENGTH, exceedsComposerLimit } from '../../state/slices/composer.js';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  Dialog,
  IconAtSign,
  IconButton,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconCommand,
  IconEdit,
  IconPlus,
  IconSend,
  IconStop,
  IconTrash,
  Input,
  Menu,
  type MenuEntry,
  SegmentedControl,
} from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';
import { SwitchModelDialog } from '../shell/SwitchModelDialog.js';
import { ComposerSuggestMenu, useComposerSuggest } from './ComposerSuggest.js';

const COMMANDS = ['/review', '/fix', '/test', '/explain', '/search', '/commit'];
const MAX_CHIP_CHARS = 32_768;

export type ComposerProps = {
  autoFocus?: boolean | undefined;
};

export function Composer({ autoFocus = false }: ComposerProps = {}): React.ReactElement {
  const draft = useAppStore((s) => s.draft);
  const setDraft = useAppStore((s) => s.setDraft);
  const clearDraft = useAppStore((s) => s.clearDraft);
  const insertIntoDraft = useAppStore((s) => s.insertIntoDraft);
  const running = useAppStore((s) => s.running);
  const stopRequested = useAppStore((s) => s.stopRequested);
  const sessionId = useAppStore((s) => s.id);
  const model = useAppStore((s) => s.model);
  const cwd = useAppStore((s) => s.cwd);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const startSession = useAppStore((s) => s.startSession);
  const stopSession = useAppStore((s) => s.stopSession);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const queue = useAppStore((s) => s.queue);
  const queuePaused = useAppStore((s) => s.queuePaused);
  const history = useAppStore((s) => s.history);
  const enqueue = useAppStore((s) => s.enqueue);
  const updateQueued = useAppStore((s) => s.updateQueued);
  const removeQueued = useAppStore((s) => s.removeQueued);
  const moveQueued = useAppStore((s) => s.moveQueued);
  const toggleQueuePaused = useAppStore((s) => s.toggleQueuePaused);
  const pushHistory = useAppStore((s) => s.pushHistory);
  const contextChips = useAppStore((s) => s.contextChips);
  const removeContextChip = useAppStore((s) => s.removeContextChip);
  const clearContextChips = useAppStore((s) => s.clearContextChips);
  const viewingHistory = useAppStore((s) => s.viewingHistory);
  const tabs = useAppStore((s) => s.tabs);
  const starting = useAppStore((s) => s.startingSession);
  const [pendingMode, setPendingMode] = useState<'build' | 'plan' | null>(null);
  const sessionMode = useAppStore((s) => s.sessionMode);
  const [modeChoice, setModeChoice] = useState<'build' | 'plan'>('build');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  useEffect(() => {
    if (sessionMode !== null) setModeChoice(sessionMode);
  }, [sessionMode]);

  // Prompt recall is scoped to the active project.
  const syncHistoryProject = useAppStore((s) => s.syncHistoryProject);
  useEffect(() => {
    if (cwd.length > 0) syncHistoryProject(cwd);
  }, [cwd, syncHistoryProject]);

  // Auto-grow the textarea from two lines up to 152px, then scroll.
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = textareaRef.current;
    if (el === null) return;
    if (!draft) {
      el.style.height = 'auto';
      return;
    }
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, 152);
    if (next > 0) el.style.height = `${next}px`;
  }, [draft]);
  const addContextChip = useAppStore((s) => s.addContextChip);
  const notify = useNotifier();

  const plusMenu = useMenuAnchor();
  const contextMenu = useMenuAnchor();
  const commandMenu = useMenuAnchor();
  const suggest = useComposerSuggest();
  const suggestOpen = suggest.menu !== null;
  const [sending, setSending] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const recallIndex = useRef<number | null>(null);

  const oversize = exceedsComposerLimit(draft);
  const canSend =
    draft.trim().length > 0 &&
    cwd.length > 0 &&
    !running &&
    !starting &&
    !sending &&
    !viewingHistory &&
    !oversize;

  /**
   * Resolve attached chips to in-workspace file contents. Nothing is
   * sent until every chip resolves: an unresolved or oversized chip
   * aborts the send with the draft (and chips) preserved, instead of
   * silently dropping the attachment as the old filename-only chips did.
   */
  const composeWithChips = async (text: string): Promise<string | null> => {
    if (contextChips.length === 0) return text;
    const blocks: string[] = [];
    const unresolved: string[] = [];
    const normalizedCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
    for (const chip of contextChips) {
      const normalized = chip.replace(/\\/g, '/');
      const rel = normalized.startsWith(`${normalizedCwd}/`)
        ? normalized.slice(normalizedCwd.length + 1)
        : normalized;
      try {
        const file = await readFile(cwd, rel);
        if (file.text.length > MAX_CHIP_CHARS) {
          unresolved.push(`${chip} (larger than ${MAX_CHIP_CHARS} characters)`);
          continue;
        }
        blocks.push(`<context_file path="${rel}">\n${file.text}\n</context_file>`);
      } catch {
        unresolved.push(chip);
      }
    }
    if (unresolved.length > 0) {
      setSendNotice(
        `Could not include ${unresolved.join(', ')}. Remove those attachments or check the paths — nothing was sent.`,
      );
      return null;
    }
    return [...blocks, text].join('\n\n');
  };

  const handleSend = async (): Promise<void> => {
    const text = draft.trim();
    if (text.length === 0 || starting || running || cwd.length === 0 || sending) return;
    if (viewingHistory) {
      setSendNotice(
        'Viewing history is read-only. Resume this session or start a new one to send.',
      );
      return;
    }
    if (oversize) {
      setSendNotice(
        `Message is ${draft.length} characters — the limit is ${COMPOSER_MAX_LENGTH}. Shorten it to send; nothing was truncated.`,
      );
      return;
    }
    setSending(true);
    setSendNotice(null);
    try {
      const composed = await composeWithChips(text);
      if (composed === null) return;
      if (useAppStore.getState().id === null) {
        await startSession(cwd, undefined, false, { plan: modeChoice === 'plan' });
        if (useAppStore.getState().id === null) {
          setSendNotice('Could not start a session. Your draft was kept.');
          return;
        }
      }
      const accepted = await sendUserMessage(composed);
      if (!accepted) {
        setSendNotice('The message could not be delivered. Your draft was kept.');
        return;
      }
      // Accepted: only now are the draft and its attachments consumed.
      const state = useAppStore.getState();
      if (state.route.name === 'home' && state.id)
        state.navigate({ name: 'chat', sessionId: state.id });
      clearDraft();
      clearContextChips();
      recallIndex.current = null;
      pushHistory(text);
    } finally {
      setSending(false);
    }
  };

  const handleQueue = (): void => {
    const text = draft.trim();
    if (text.length === 0 || cwd.length === 0) return;
    if (viewingHistory) {
      setSendNotice(
        'Viewing history is read-only. Resume this session or start a new one to send.',
      );
      return;
    }
    if (oversize) {
      setSendNotice(
        `Message is ${draft.length} characters — the limit is ${COMPOSER_MAX_LENGTH}. Shorten it to queue.`,
      );
      return;
    }
    enqueue(text);
    pushHistory(text);
    clearDraft();
    recallIndex.current = null;
    notify('info', 'Message queued');
  };

  const recallHistory = (direction: 'up' | 'down'): boolean => {
    if (history.length === 0) return false;
    if (direction === 'up') {
      if (draft.length > 0 && recallIndex.current === null) return false;
      const next =
        recallIndex.current === null ? history.length - 1 : Math.max(0, recallIndex.current - 1);
      const entry = history[next];
      if (entry === undefined) return false;
      recallIndex.current = next;
      setDraft(entry);
      return true;
    }
    if (recallIndex.current === null) return false;
    const next = recallIndex.current + 1;
    if (next >= history.length) {
      recallIndex.current = null;
      clearDraft();
      return true;
    }
    const entry = history[next];
    if (entry === undefined) return false;
    recallIndex.current = next;
    setDraft(entry);
    return true;
  };

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    try {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (cancelled) return;
          if (event.payload.type === 'drop') {
            for (const path of event.payload.paths) addContextChip(path);
          }
        })
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => undefined);
    } catch {
      return;
    }
    return () => {
      cancelled = true;
      if (unlisten !== null) unlisten();
    };
  }, [addContextChip]);

  const attachFiles = async (): Promise<void> => {
    try {
      const selected = await openFileDialog({
        title: 'Attach project files',
        directory: false,
        multiple: true,
        defaultPath: cwd,
      });
      if (!selected || useAppStore.getState().cwd !== cwd) return;
      const prefix = `${cwd.replaceAll('\\', '/').replace(/\/+$/, '')}/`;
      const paths = selected.map((path) => path.replaceAll('\\', '/'));
      if (paths.some((path) => !path.startsWith(prefix) || path.split('/').includes('..'))) {
        setSendNotice('Choose files inside this project. No files were attached.');
        return;
      }
      for (const path of paths) addContextChip(path.slice(prefix.length));
      setSendNotice(null);
      textareaRef.current?.focus();
    } catch {
      setSendNotice(
        'Could not open the file picker. Drag a project file here or choose an open tab.',
      );
    }
  };
  const plusEntries: MenuEntry[] = [
    { id: 'attach-file', label: 'Choose project files…', onSelect: () => void attachFiles() },
    ...tabs
      .filter((tab) => !contextChips.includes(tab.path))
      .map((tab) => ({
        id: `attach-${tab.id}`,
        label: tab.path,
        onSelect: () => addContextChip(tab.path),
      })),
  ];

  const contextEntries: MenuEntry[] = [
    { id: 'files-context', label: 'Attach project files…', onSelect: () => void attachFiles() },
    ...(sessions.length > 0
      ? ([
          { kind: 'separator' as const },
          ...sessions
            .filter((s) => overrides[s.id]?.archived !== true)
            .slice(0, 8)
            .map((s) => ({
              id: `session-${s.id}`,
              label: `@${overrides[s.id]?.title ?? s.title}`,
              onSelect: () => insertIntoDraft(`@${overrides[s.id]?.title ?? s.title}`),
            })),
        ] as MenuEntry[])
      : [{ id: 'no-sessions', label: 'No sessions yet', disabled: true } as MenuEntry]),
  ];

  const commandEntries: MenuEntry[] = COMMANDS.map((command) => ({
    id: command,
    label: command,
    onSelect: () => insertIntoDraft(command),
  }));

  const hint = !cwd
    ? 'Open a project first'
    : viewingHistory
      ? 'Viewing history — read-only'
      : running
        ? 'Agent is working\u2026 · Ctrl+Enter queues · Esc stops'
        : 'Ctrl/Cmd + Enter to send';

  const composerClasses = dropActive ? 'composer composer-drop-active' : 'composer';

  return (
    <div
      className={composerClasses}
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        const files = e.dataTransfer?.files;
        if (files) {
          for (const file of Array.from(files)) addContextChip(file.name);
        }
      }}
    >
      {suggest.menu !== null ? (
        <ComposerSuggestMenu
          kind={suggest.menu.kind}
          items={suggest.menu.items}
          activeIndex={suggest.activeIndex}
          onHover={suggest.setActiveIndex}
          onSelect={suggest.acceptIndex}
        />
      ) : null}
      {queue.length > 0 ? (
        <div className="composer-queue" role="region" aria-label="Queued messages">
          <div className="composer-queue-head">
            <span className="composer-queue-title">QUEUED · {queue.length}</span>
            <Button variant="secondary" size="sm" onClick={toggleQueuePaused}>
              {queuePaused ? 'Resume queue' : 'Pause queue'}
            </Button>
          </div>
          <ol className="composer-queue-list">
            {queue.map((entry, index) => (
              <li key={entry.id} className="composer-queue-item">
                {editingId === entry.id ? (
                  <form
                    className="composer-queue-edit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      updateQueued(entry.id, editingText);
                      setEditingId(null);
                    }}
                  >
                    <Input
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      aria-label="Edit queued message"
                    />
                    <Button size="sm" type="submit" disabled={editingText.trim().length === 0}>
                      Save
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className="composer-queue-index" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="composer-queue-text">{entry.text}</span>
                    <span className="composer-queue-actions">
                      <IconButton
                        label="Edit queued message"
                        onClick={() => {
                          setEditingId(entry.id);
                          setEditingText(entry.text);
                        }}
                      >
                        <IconEdit size={16} />
                      </IconButton>
                      <IconButton
                        label="Move queued message up"
                        disabled={index === 0}
                        onClick={() => moveQueued(entry.id, -1)}
                      >
                        <IconChevronUp size={16} />
                      </IconButton>
                      <IconButton
                        label="Move queued message down"
                        disabled={index === queue.length - 1}
                        onClick={() => moveQueued(entry.id, 1)}
                      >
                        <IconChevronDown size={16} />
                      </IconButton>
                      <IconButton
                        label="Delete queued message"
                        onClick={() => removeQueued(entry.id)}
                      >
                        <IconTrash size={16} />
                      </IconButton>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="composer-box">
        {contextChips.length > 0 ? (
          <div className="composer-chips" role="region" aria-label="Attached files">
            {contextChips.map((chip) => (
              <span key={chip} className="composer-chip">
                <span className="composer-chip-label" title={chip}>
                  {chip}
                </span>
                <IconButton
                  label={`Remove attachment ${chip}`}
                  onClick={() => removeContextChip(chip)}
                >
                  <IconClose size={16} />
                </IconButton>
              </span>
            ))}
          </div>
        ) : null}
        <label htmlFor="chat-composer" className="visually-hidden">
          Message Helion
        </label>
        <textarea
          ref={textareaRef}
          id="chat-composer"
          className="composer-textarea"
          value={draft}
          autoFocus={autoFocus}
          onChange={(e) => {
            recallIndex.current = null;
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            // IME composition owns Enter/Tab/Escape until committed;
            // never submit, queue, or accept a suggestion mid-composition.
            if (e.nativeEvent.isComposing) return;
            if (suggestOpen) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                suggest.moveActive(1);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                suggest.moveActive(-1);
                return;
              }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) {
                e.preventDefault();
                suggest.accept();
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                suggest.close();
                return;
              }
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (running) handleQueue();
              else void handleSend();
              return;
            }
            // Plain Enter is always a newline (including while running);
            // queueing is the explicit Ctrl/Cmd+Enter or the Queue button.
            if (e.key === 'ArrowUp') {
              if (recallHistory('up')) e.preventDefault();
              return;
            }
            if (e.key === 'ArrowDown') {
              if (recallHistory('down')) e.preventDefault();
              return;
            }
            if (e.key === 'Escape' && running) {
              e.preventDefault();
              if (sessionId) void stopSession(sessionId);
            }
          }}
          placeholder={
            viewingHistory
              ? 'Viewing history — resume or start a new session to continue'
              : running
                ? 'Agent is working\u2026'
                : 'Ask Helion to build, debug, inspect or explain...'
          }
          aria-describedby="chat-composer-hint"
          aria-invalid={oversize || undefined}
          rows={2}
          disabled={!cwd || viewingHistory}
        />
        {sendNotice !== null ? (
          <div className="composer-notice" role="alert">
            {sendNotice}
          </div>
        ) : null}
        <div className="composer-footer">
          <span className="composer-tools">
            <IconButton label="Add attachment" aria-haspopup="menu" onClick={plusMenu.openFrom}>
              <IconPlus size={16} />
            </IconButton>
            <IconButton label="Add context" aria-haspopup="menu" onClick={contextMenu.openFrom}>
              <IconAtSign size={16} />
            </IconButton>
            <IconButton label="Commands" aria-haspopup="menu" onClick={commandMenu.openFrom}>
              <IconCommand size={16} />
            </IconButton>
            <SegmentedControl
              aria-label="Mode for the next session"
              options={[
                { value: 'build', label: 'Build' },
                { value: 'plan', label: 'Plan' },
              ]}
              value={modeChoice}
              disabled={running || starting || viewingHistory}
              onChange={(value) => {
                if (value === modeChoice) return;
                if (sessionId) setPendingMode(value);
                else setModeChoice(value);
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={sessionId === null}
              title={sessionId === null ? 'Start a session to switch models' : undefined}
              aria-label="Switch model"
              onClick={() => setModelPickerOpen(true)}
            >
              {model ?? 'Model'}
              <IconChevronDown size={16} />
            </Button>
          </span>
          <span id="chat-composer-hint" className="composer-hint">
            {hint}
          </span>
          <span
            aria-live="polite"
            className={oversize ? 'composer-count composer-count-over' : 'composer-count'}
          >
            {!cwd
              ? 'Open a project first'
              : running
                ? 'Agent is working\u2026'
                : `${draft.length}/${COMPOSER_MAX_LENGTH}`}
          </span>
          {running ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={draft.trim().length === 0 || viewingHistory}
                onClick={handleQueue}
                aria-label="Queue message"
              >
                Queue
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={!sessionId || stopRequested}
                onClick={() => {
                  if (sessionId && !stopRequested) void stopSession(sessionId);
                }}
              >
                <IconStop size={16} /> {stopRequested ? 'Stopping…' : 'Stop'}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              onClick={() => void handleSend()}
              disabled={!canSend}
              aria-label="Send message"
              className="composer-send"
            >
              <IconSend size={16} />
            </Button>
          )}
        </div>
      </div>
      <Menu
        open={plusMenu.isOpen}
        onClose={plusMenu.close}
        entries={plusEntries}
        aria-label="Attachment options"
        style={plusMenu.fixedStyle}
      />
      <Menu
        open={contextMenu.isOpen}
        onClose={contextMenu.close}
        entries={contextEntries}
        aria-label="Context picker"
        style={contextMenu.fixedStyle}
      />
      <Menu
        open={commandMenu.isOpen}
        onClose={commandMenu.close}
        entries={commandEntries}
        aria-label="Commands"
        style={commandMenu.fixedStyle}
      />
      <Dialog
        open={pendingMode !== null}
        title={pendingMode === 'plan' ? 'Start a Plan session?' : 'Start a Build session?'}
        onClose={() => setPendingMode(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingMode(null)}>
              Cancel
            </Button>
            <Button
              disabled={running || starting || viewingHistory}
              onClick={async () => {
                if (!pendingMode) return;
                setPendingMode(null);
                await startSession(cwd, model ?? undefined, false, {
                  plan: pendingMode === 'plan',
                });
                const current = useAppStore.getState();
                if (current.error || current.sessionMode !== pendingMode)
                  setSendNotice('Could not switch modes. Your draft was kept.');
              }}
            >
              Start session
            </Button>
          </>
        }
      >
        Changing modes starts a new conversation. Your draft stays editable and nothing is sent.
      </Dialog>
      <SwitchModelDialog
        open={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        currentModel={model}
      />
    </div>
  );
}
