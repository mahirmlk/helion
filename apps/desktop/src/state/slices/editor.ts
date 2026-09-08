import type { StateCreator } from 'zustand';
import { loadJson, saveJson } from '../../lib/persist.js';
import type { AppStore } from '../types.js';

export type EditorTab = {
  id: string;
  path: string;
  pinned: boolean;
};

export type EditorContent = {
  original: string;
  current: string;
  loadedAt: number;
};

export type DiffTotals = { added: number; removed: number };

export type EditorState = {
  tabs: EditorTab[];
  activeTabId: string | null;
  diffMode: boolean;
  splitActive: boolean;
  contentByPath: Record<string, EditorContent>;
  diffTotals: DiffTotals | null;
  openTab(path: string): void;
  closeTab(id: string): void;
  closeOtherTabs(id: string): void;
  closeAllTabs(): void;
  toggleTabPinned(id: string): void;
  setActiveTab(id: string): void;
  moveTab(from: number, to: number): void;
  setDiffMode(enabled: boolean): void;
  setSplit(active: boolean): void;
  setContent(path: string, content: EditorContent): void;
  setDiffTotals(totals: DiffTotals | null): void;
  resetEditor(): void;
};

const TABS_STORAGE_KEY = 'helion.editor.tabs.v1';

type PersistedTabs = {
  paths: unknown;
  activePath: unknown;
};

function tabId(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function loadPersistedTabs(): { tabs: EditorTab[]; activeTabId: string | null } {
  const stored = loadJson<PersistedTabs>(TABS_STORAGE_KEY, { paths: [], activePath: null });
  if (!isStringArray(stored.paths)) return { tabs: [], activeTabId: null };
  const tabs: EditorTab[] = [];
  const seen = new Set<string>();
  for (const path of stored.paths) {
    if (path.length === 0) continue;
    const id = tabId(path);
    if (seen.has(id)) continue;
    seen.add(id);
    tabs.push({ id, path, pinned: false });
  }
  const activePath = typeof stored.activePath === 'string' ? tabId(stored.activePath) : null;
  const activeTabId = activePath !== null && seen.has(activePath) ? activePath : null;
  return { tabs, activeTabId };
}

function persistTabs(tabs: EditorTab[], activeTabId: string | null): void {
  saveJson(TABS_STORAGE_KEY, {
    paths: tabs.map((t) => t.path),
    activePath: tabs.find((t) => t.id === activeTabId)?.path ?? null,
  });
}

export const createEditorSlice: StateCreator<AppStore, [], [], EditorState> = (set, get) => ({
  ...loadPersistedTabs(),
  diffMode: false,
  splitActive: false,
  contentByPath: {},
  diffTotals: null,

  openTab(path) {
    const id = tabId(path);
    const existing = get().tabs.find((t) => t.id === id);
    if (existing) {
      set({ activeTabId: id });
      persistTabs(get().tabs, id);
      return;
    }
    set((s) => ({
      tabs: [...s.tabs, { id, path, pinned: false }],
      activeTabId: id,
    }));
    persistTabs(get().tabs, id);
  },

  closeTab(id) {
    const tab = get().tabs.find((t) => t.id === id);
    if (tab?.pinned) return;
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id);
      const activeTabId =
        s.activeTabId === id ? (tabs.length > 0 ? tabs[tabs.length - 1]!.id : null) : s.activeTabId;
      persistTabs(tabs, activeTabId);
      return { tabs, activeTabId };
    });
  },

  closeOtherTabs(id) {
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id === id || t.pinned);
      persistTabs(tabs, id);
      return { tabs, activeTabId: id };
    });
  },

  closeAllTabs() {
    set((s) => {
      const tabs = s.tabs.filter((t) => t.pinned);
      persistTabs(tabs, null);
      return { tabs, activeTabId: null };
    });
  },

  toggleTabPinned(id) {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)),
    }));
    persistTabs(get().tabs, get().activeTabId);
  },

  setActiveTab(id) {
    set({ activeTabId: id });
    persistTabs(get().tabs, id);
  },

  moveTab(from, to) {
    set((s) => {
      const tabs = s.tabs.slice();
      const [tab] = tabs.splice(from, 1);
      if (!tab) return {};
      tabs.splice(to, 0, tab);
      persistTabs(tabs, s.activeTabId);
      return { tabs };
    });
  },

  setDiffMode(enabled) {
    set({ diffMode: enabled });
  },

  setSplit(active) {
    set({ splitActive: active });
  },

  setContent(path, content) {
    set((s) => ({ contentByPath: { ...s.contentByPath, [tabId(path)]: content } }));
  },

  setDiffTotals(totals) {
    set({ diffTotals: totals });
  },

  resetEditor() {
    set({
      tabs: [],
      activeTabId: null,
      diffMode: false,
      splitActive: false,
      contentByPath: {},
      diffTotals: null,
      openFile: null,
    });
    persistTabs([], null);
  },
});
