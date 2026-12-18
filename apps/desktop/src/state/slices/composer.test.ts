import { beforeEach, describe, expect, it } from 'vitest';
import { loadJson, loadString, saveJson } from '../../lib/persist.js';
import { useAppStore } from '../store.js';
import {
  COMPOSER_MAX_LENGTH,
  HISTORY_LIMIT,
  HISTORY_STORAGE_KEY,
  exceedsComposerLimit,
  historyStorageKeyFor,
} from './composer.js';

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    queue: [],
    queuePaused: false,
    history: [],
    findInChatOpen: false,
    contextChips: [],
    cwd: '/proj-a',
  });
  window.localStorage.clear();
  useAppStore.getState().clearAllHistory();
  useAppStore.getState().syncHistoryProject('/proj-a');
});

describe('composer slice', () => {
  it('preserves oversize drafts verbatim (limit is validated at send, not clamped)', () => {
    useAppStore.getState().setDraft('x'.repeat(COMPOSER_MAX_LENGTH + 10));
    expect(useAppStore.getState().draft).toHaveLength(COMPOSER_MAX_LENGTH + 10);
    expect(exceedsComposerLimit(useAppStore.getState().draft)).toBe(true);
  });

  it('inserts into draft with a space separator', () => {
    useAppStore.getState().setDraft('hello');
    useAppStore.getState().insertIntoDraft('world');
    expect(useAppStore.getState().draft).toBe('hello world ');
  });

  it('enqueues and shifts messages in order', () => {
    useAppStore.getState().enqueue('first');
    useAppStore.getState().enqueue('second');
    expect(useAppStore.getState().queue).toHaveLength(2);
    expect(useAppStore.getState().shiftQueue()?.text).toBe('first');
    expect(useAppStore.getState().shiftQueue()?.text).toBe('second');
    expect(useAppStore.getState().shiftQueue()).toBeNull();
  });

  it('ignores empty enqueue text', () => {
    useAppStore.getState().enqueue('   ');
    expect(useAppStore.getState().queue).toHaveLength(0);
  });

  it('updates a queued message', () => {
    useAppStore.getState().enqueue('original');
    const id = useAppStore.getState().queue[0]!.id;
    useAppStore.getState().updateQueued(id, 'edited');
    expect(useAppStore.getState().queue[0]?.text).toBe('edited');
  });

  it('removes a queued message', () => {
    useAppStore.getState().enqueue('a');
    useAppStore.getState().enqueue('b');
    const id = useAppStore.getState().queue[0]!.id;
    useAppStore.getState().removeQueued(id);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['b']);
  });

  it('reorders the queue with delta moves', () => {
    useAppStore.getState().enqueue('a');
    useAppStore.getState().enqueue('b');
    useAppStore.getState().enqueue('c');
    const id = useAppStore.getState().queue[0]!.id;
    useAppStore.getState().moveQueued(id, 2);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['b', 'c', 'a']);
    useAppStore.getState().moveQueued(id, -1);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['b', 'a', 'c']);
    useAppStore.getState().moveQueued(id, -5);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['b', 'a', 'c']);
  });

  it('toggles queue paused state', () => {
    expect(useAppStore.getState().queuePaused).toBe(false);
    useAppStore.getState().toggleQueuePaused();
    expect(useAppStore.getState().queuePaused).toBe(true);
  });

  it('pushes history, dedupes consecutive, and caps at the limit', () => {
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) {
      useAppStore.getState().pushHistory(`prompt ${i}`);
    }
    const history = useAppStore.getState().history;
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0]).toBe('prompt 5');
    expect(history[HISTORY_LIMIT - 1]).toBe(`prompt ${HISTORY_LIMIT + 4}`);
  });

  it('skips consecutive duplicate history entries', () => {
    useAppStore.getState().pushHistory('same');
    useAppStore.getState().pushHistory('same');
    expect(useAppStore.getState().history).toEqual(['same']);
  });

  it('persists history scoped to the project and reloads it', () => {
    useAppStore.getState().pushHistory('remembered');
    expect(loadJson<string[]>(historyStorageKeyFor('/proj-a'), [])).toContain('remembered');
    useAppStore.setState({ history: [] });
    useAppStore.getState().syncHistoryProject('/proj-a');
    expect(useAppStore.getState().history).toContain('remembered');
  });

  it('never recalls another project\u2019s prompts', () => {
    useAppStore.getState().pushHistory('proj-a prompt');
    useAppStore.setState({ cwd: '/proj-b' });
    useAppStore.getState().syncHistoryProject('/proj-b');
    expect(useAppStore.getState().history).toEqual([]);
    useAppStore.getState().pushHistory('proj-b prompt');
    useAppStore.setState({ cwd: '/proj-a' });
    useAppStore.getState().syncHistoryProject('/proj-a');
    expect(useAppStore.getState().history).toEqual(['proj-a prompt']);
  });

  it('clearHistory forgets only the current project', () => {
    useAppStore.getState().pushHistory('a1');
    useAppStore.setState({ cwd: '/proj-b' });
    useAppStore.getState().syncHistoryProject('/proj-b');
    useAppStore.getState().pushHistory('b1');
    useAppStore.getState().clearHistory();
    expect(useAppStore.getState().history).toEqual([]);
    useAppStore.setState({ cwd: '/proj-a' });
    useAppStore.getState().syncHistoryProject('/proj-a');
    expect(useAppStore.getState().history).toEqual(['a1']);
  });

  it('discards the legacy unattributed global history on first scoped load', () => {
    saveJson(HISTORY_STORAGE_KEY, ['legacy prompt']);
    useAppStore.getState().syncHistoryProject('/proj-a');
    expect(useAppStore.getState().history).toEqual([]);
    expect(loadString(HISTORY_STORAGE_KEY)).toBeNull();
  });

  it('toggles find-in-chat flag', () => {
    useAppStore.getState().setFindInChatOpen(true);
    expect(useAppStore.getState().findInChatOpen).toBe(true);
    useAppStore.getState().setFindInChatOpen(false);
    expect(useAppStore.getState().findInChatOpen).toBe(false);
  });

  it('adds and removes context chips without duplicates', () => {
    useAppStore.getState().addContextChip('/src/auth.ts');
    useAppStore.getState().addContextChip('/src/auth.ts');
    expect(useAppStore.getState().contextChips).toEqual(['/src/auth.ts']);
    useAppStore.getState().removeContextChip('/src/auth.ts');
    expect(useAppStore.getState().contextChips).toEqual([]);
  });
});
