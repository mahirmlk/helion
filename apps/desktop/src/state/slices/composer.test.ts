import { beforeEach, describe, expect, it } from 'vitest';
import { loadJson, saveJson } from '../../lib/persist.js';
import { useAppStore } from '../store.js';
import {
  COMPOSER_MAX_LENGTH,
  HISTORY_LIMIT,
  HISTORY_STORAGE_KEY,
  exceedsComposerLimit,
} from './composer.js';

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    queue: [],
    queuePaused: false,
    history: [],
    findInChatOpen: false,
    contextChips: [],
  });
  window.localStorage.clear();
  saveJson(HISTORY_STORAGE_KEY, []);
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

  it('persists history to localStorage and reloads it', () => {
    useAppStore.getState().pushHistory('remembered');
    expect(loadJson<string[]>(HISTORY_STORAGE_KEY, [])).toContain('remembered');
    useAppStore.setState({ history: [] });
    useAppStore.setState({
      history: loadJson<string[]>(HISTORY_STORAGE_KEY, []),
    });
    expect(useAppStore.getState().history).toContain('remembered');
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
