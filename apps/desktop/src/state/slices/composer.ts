import type { StateCreator } from 'zustand';
import { loadJson, saveJson } from '../../lib/persist.js';
import type { AppStore } from '../types.js';

export const COMPOSER_MAX_LENGTH = 4000;
export const HISTORY_STORAGE_KEY = 'helion.composer.history.v1';
export const HISTORY_LIMIT = 50;

export type QueuedMessage = {
  id: string;
  text: string;
  createdAt: number;
  /** Session/workspace/generation the entry was queued for. Dispatch is
   * scoped to exactly this owner (see queue-policy.ts). */
  sessionId: string | null;
  cwd: string;
  generation: number | null;
};

export type ComposerState = {
  draft: string;
  queue: QueuedMessage[];
  queuePaused: boolean;
  history: string[];
  findInChatOpen: boolean;
  contextChips: string[];
  setDraft(text: string): void;
  clearDraft(): void;
  insertIntoDraft(text: string): void;
  enqueue(text: string): void;
  updateQueued(id: string, text: string): void;
  removeQueued(id: string): void;
  moveQueued(id: string, delta: number): void;
  toggleQueuePaused(): void;
  shiftQueue(): QueuedMessage | null;
  pushHistory(text: string): void;
  setFindInChatOpen(open: boolean): void;
  addContextChip(value: string): void;
  removeContextChip(value: string): void;
  clearContextChips(): void;
};

/**
 * The 4000-char bound is a *validation* limit, not a silent clamp:
 * drafts are preserved verbatim and the send path rejects oversize
 * input visibly (Composer.tsx) instead of truncating user text.
 */
export function exceedsComposerLimit(text: string): boolean {
  return text.length > COMPOSER_MAX_LENGTH;
}

function nextQueueId(): string {
  return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function loadHistory(): string[] {
  const stored = loadJson<unknown>(HISTORY_STORAGE_KEY, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter((entry): entry is string => typeof entry === 'string');
}

export const createComposerSlice: StateCreator<AppStore, [], [], ComposerState> = (set, get) => ({
  draft: '',
  queue: [],
  queuePaused: false,
  history: loadHistory(),
  findInChatOpen: false,
  contextChips: [],

  setDraft(text) {
    set({ draft: text });
  },

  clearDraft() {
    set({ draft: '' });
  },

  insertIntoDraft(text) {
    const current = get().draft;
    const separator = current.length > 0 && !current.endsWith(' ') ? ' ' : '';
    set({ draft: `${current}${separator}${text} ` });
  },

  enqueue(text) {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    const s = get();
    set((state) => ({
      queue: [
        ...state.queue,
        {
          id: nextQueueId(),
          text: trimmed,
          createdAt: Date.now(),
          sessionId: s.id,
          cwd: s.cwd,
          generation: s.sessionGeneration,
        },
      ],
    }));
  },

  updateQueued(id, text) {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    set((s) => ({
      queue: s.queue.map((entry) => (entry.id === id ? { ...entry, text: trimmed } : entry)),
    }));
  },

  removeQueued(id) {
    set((s) => ({ queue: s.queue.filter((entry) => entry.id !== id) }));
  },

  moveQueued(id, delta) {
    set((s) => {
      const index = s.queue.findIndex((entry) => entry.id === id);
      const target = index + delta;
      if (index === -1 || target < 0 || target >= s.queue.length) return {};
      const queue = s.queue.slice();
      const [entry] = queue.splice(index, 1);
      if (!entry) return {};
      queue.splice(target, 0, entry);
      return { queue };
    });
  },

  toggleQueuePaused() {
    set((s) => ({ queuePaused: !s.queuePaused }));
  },

  shiftQueue() {
    const first = get().queue[0];
    if (!first) return null;
    set((s) => ({ queue: s.queue.slice(1) }));
    return first;
  },

  pushHistory(text) {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    const current = get().history;
    const previous = current[current.length - 1];
    if (previous === trimmed) return;
    const next = [...current, trimmed];
    while (next.length > HISTORY_LIMIT) next.shift();
    saveJson(HISTORY_STORAGE_KEY, next);
    set({ history: next });
  },

  setFindInChatOpen(open) {
    set({ findInChatOpen: open });
  },

  addContextChip(value) {
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    set((s) =>
      s.contextChips.includes(trimmed) ? {} : { contextChips: [...s.contextChips, trimmed] },
    );
  },

  removeContextChip(value) {
    set((s) => ({ contextChips: s.contextChips.filter((chip) => chip !== value) }));
  },

  clearContextChips() {
    set({ contextChips: [] });
  },
});
