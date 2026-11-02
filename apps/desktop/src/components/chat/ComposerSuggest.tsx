import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import { fuzzyFilter } from '../../lib/fuzzy.js';
import { useAppStore } from '../../state/store.js';

type CommandAction = 'insert' | 'new-session' | 'clear-messages' | 'open-models';

type CommandDef = {
  id: string;
  hint: string;
  action: CommandAction;
};

const COMMANDS: CommandDef[] = [
  { id: '/new', hint: 'Start a new session', action: 'new-session' },
  { id: '/clear', hint: 'Clear this conversation', action: 'clear-messages' },
  { id: '/model', hint: 'Open model settings', action: 'open-models' },
  { id: '/plan', hint: 'Ask for a step-by-step plan first', action: 'insert' },
  { id: '/review', hint: 'Review recent changes', action: 'insert' },
  { id: '/fix', hint: 'Fix a bug or failing test', action: 'insert' },
  { id: '/test', hint: 'Write or run tests', action: 'insert' },
  { id: '/explain', hint: 'Explain code or architecture', action: 'insert' },
  { id: '/search', hint: 'Search the project', action: 'insert' },
  { id: '/commit', hint: 'Prepare a commit message', action: 'insert' },
];

const MENTION_LIMIT = 8;

export type SuggestItem = {
  id: string;
  label: string;
  hint: string;
};

export type SuggestKind = 'command' | 'mention';

export type ComposerSuggestState = {
  menu: { kind: SuggestKind; items: SuggestItem[] } | null;
  activeIndex: number;
  setActiveIndex(index: number): void;
  moveActive(delta: number): void;
  acceptIndex(index: number): void;
  accept(): void;
  close(): void;
};

/** A command is only recognized at the very start of the draft, before any space. */
function commandToken(draft: string): string | null {
  const match = draft.match(/^\/[a-z]*$/i);
  return match === null ? null : match[0];
}

/** The trailing `@query` mention token, if the draft ends with one. */
function mentionQuery(draft: string): string | null {
  const match = draft.match(/(?:^|\s)@(\S*)$/);
  return match === null ? null : (match[1] ?? '');
}

export function useComposerSuggest(): ComposerSuggestState {
  const draft = useAppStore((s) => s.draft);
  const setDraft = useAppStore((s) => s.setDraft);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const tabs = useAppStore((s) => s.tabs);
  const openFile = useAppStore((s) => s.openFile);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const startSession = useAppStore((s) => s.startSession);
  const clearMessages = useAppStore((s) => s.clearMessages);
  const navigate = useAppStore((s) => s.navigate);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const kind: SuggestKind | null =
    commandToken(draft) !== null ? 'command' : mentionQuery(draft) !== null ? 'mention' : null;
  const token =
    kind === 'command'
      ? commandToken(draft)
      : kind === 'mention'
        ? `@${mentionQuery(draft)}`
        : null;

  const items = useMemo<SuggestItem[]>(() => {
    if (kind === 'command') {
      const prefix = commandToken(draft) ?? '/';
      return COMMANDS.filter((command) => command.id.startsWith(prefix)).map((command) => ({
        id: command.id,
        label: command.id,
        hint: command.hint,
      }));
    }
    if (kind === 'mention') {
      const query = mentionQuery(draft) ?? '';
      const filePaths = [...changedFiles];
      for (const tab of tabs) {
        if (!filePaths.includes(tab.path)) filePaths.push(tab.path);
      }
      if (openFile !== null && !filePaths.includes(openFile.path)) {
        filePaths.unshift(openFile.path);
      }
      const candidates: SuggestItem[] = [
        ...filePaths.map((path) => ({ id: `file:${path}`, label: path, hint: 'File' })),
        ...sessions
          .filter((session) => overrides[session.id]?.archived !== true)
          .map((session) => ({
            id: `session:${session.id}`,
            label: overrides[session.id]?.title ?? session.title,
            hint: 'Session',
          })),
      ];
      return fuzzyFilter(candidates, query, (candidate) => candidate.label).slice(0, MENTION_LIMIT);
    }
    return [];
  }, [kind, draft, changedFiles, tabs, openFile, sessions, overrides]);

  const menu =
    kind !== null && token !== null && token !== dismissed && items.length > 0
      ? { kind, items }
      : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `token` and `items.length` are intentional re-run triggers — the highlighted entry resets to the first match when the query narrows or the result list changes. Neither is read in the body.
  useEffect(() => {
    setActiveIndex(0);
  }, [token, items.length]);

  const runCommand = (command: CommandDef): void => {
    setDraft('');
    if (command.action === 'new-session') {
      const cwd = useAppStore.getState().cwd;
      if (cwd.length > 0) void startSession(cwd);
      return;
    }
    if (command.action === 'clear-messages') {
      clearMessages();
      return;
    }
    if (command.action === 'open-models') {
      navigate({ name: 'settings', section: 'models' });
    }
  };

  const acceptIndex = (index: number): void => {
    const item = items[index];
    if (item === undefined) return;
    setDismissed(null);
    if (kind === 'command') {
      const command = COMMANDS.find((entry) => entry.id === item.id);
      if (command === undefined) return;
      if (command.action === 'insert') setDraft(`${item.label} `);
      else runCommand(command);
      return;
    }
    setDraft(draft.replace(/@(\S*)$/, `@${item.label} `));
  };

  const moveActive = (delta: number): void => {
    if (items.length === 0) return;
    setActiveIndex((current) => (current + delta + items.length) % items.length);
  };

  const close = (): void => {
    if (token !== null) setDismissed(token);
  };

  return {
    menu,
    activeIndex,
    setActiveIndex,
    moveActive,
    acceptIndex,
    accept: () => acceptIndex(activeIndex),
    close,
  };
}

export function ComposerSuggestMenu({
  kind,
  items,
  activeIndex,
  onHover,
  onSelect,
}: {
  kind: SuggestKind;
  items: SuggestItem[];
  activeIndex: number;
  onHover(index: number): void;
  onSelect(index: number): void;
}): React.ReactElement {
  return (
    <div
      className="composer-suggest"
      role="listbox"
      aria-label={kind === 'command' ? 'Slash commands' : 'Mentions'}
    >
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          className={
            index === activeIndex
              ? 'composer-suggest-item composer-suggest-item-active'
              : 'composer-suggest-item'
          }
          onMouseEnter={() => onHover(index)}
          onMouseDown={(event) => {
            // Keep the caret and focus in the textarea; the click still lands.
            event.preventDefault();
          }}
          onClick={() => onSelect(index)}
        >
          <span className="composer-suggest-label">{item.label}</span>
          <span className="composer-suggest-hint">{item.hint}</span>
        </button>
      ))}
    </div>
  );
}
