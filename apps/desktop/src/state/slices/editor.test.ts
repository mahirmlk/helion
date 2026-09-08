import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../store.js';

function resetEditor(): void {
  useAppStore.setState({
    tabs: [],
    activeTabId: null,
    diffMode: false,
    splitActive: false,
    contentByPath: {},
    diffTotals: null,
  });
  window.localStorage.clear();
}

beforeEach(() => {
  resetEditor();
});

describe('editor slice tabs', () => {
  it('openTab adds a tab and makes it active', () => {
    useAppStore.getState().openTab('src/auth.ts');
    const state = useAppStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]!.path).toBe('src/auth.ts');
    expect(state.tabs[0]!.pinned).toBe(false);
    expect(state.activeTabId).toBe(state.tabs[0]!.id);
  });

  it('openTab is idempotent for the same path regardless of separators or case', () => {
    useAppStore.getState().openTab('src/auth.ts');
    useAppStore.getState().openTab('src\\Auth.ts');
    const state = useAppStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe(state.tabs[0]!.id);
  });

  it('setActiveTab activates an existing tab', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    const first = useAppStore.getState().tabs[0]!.id;
    useAppStore.getState().setActiveTab(first);
    expect(useAppStore.getState().activeTabId).toBe(first);
  });

  it('closeTab removes the tab and activates the last remaining one', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    const first = useAppStore.getState().tabs[0]!;
    useAppStore.getState().closeTab(first.id);
    const state = useAppStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe(state.tabs[0]!.id);
  });

  it('closeTab clears the active tab when the last tab closes', () => {
    useAppStore.getState().openTab('a.ts');
    const only = useAppStore.getState().tabs[0]!;
    useAppStore.getState().closeTab(only.id);
    expect(useAppStore.getState().tabs).toHaveLength(0);
    expect(useAppStore.getState().activeTabId).toBeNull();
  });

  it('closeTab refuses to close a pinned tab', () => {
    useAppStore.getState().openTab('a.ts');
    const tab = useAppStore.getState().tabs[0]!;
    useAppStore.getState().toggleTabPinned(tab.id);
    useAppStore.getState().closeTab(tab.id);
    expect(useAppStore.getState().tabs).toHaveLength(1);
  });

  it('toggleTabPinned flips the pinned flag', () => {
    useAppStore.getState().openTab('a.ts');
    const tab = useAppStore.getState().tabs[0]!;
    useAppStore.getState().toggleTabPinned(tab.id);
    expect(useAppStore.getState().tabs[0]!.pinned).toBe(true);
    useAppStore.getState().toggleTabPinned(tab.id);
    expect(useAppStore.getState().tabs[0]!.pinned).toBe(false);
  });

  it('closeOtherTabs keeps the given tab and pinned tabs', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    useAppStore.getState().openTab('c.ts');
    const pinned = useAppStore.getState().tabs[2]!;
    useAppStore.getState().toggleTabPinned(pinned.id);
    const keep = useAppStore.getState().tabs[0]!.id;
    useAppStore.getState().closeOtherTabs(keep);
    const state = useAppStore.getState();
    expect(state.tabs.map((t) => t.path)).toEqual(['a.ts', 'c.ts']);
    expect(state.activeTabId).toBe(keep);
  });

  it('closeAllTabs keeps only pinned tabs and clears the active tab', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    const pinned = useAppStore.getState().tabs[0]!;
    useAppStore.getState().toggleTabPinned(pinned.id);
    useAppStore.getState().closeAllTabs();
    const state = useAppStore.getState();
    expect(state.tabs.map((t) => t.path)).toEqual(['a.ts']);
    expect(state.activeTabId).toBeNull();
  });

  it('moveTab reorders tabs', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    useAppStore.getState().openTab('c.ts');
    useAppStore.getState().moveTab(0, 2);
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual(['b.ts', 'c.ts', 'a.ts']);
  });

  it('moveTab with an out-of-range source is a no-op', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().moveTab(5, 0);
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual(['a.ts']);
  });
});

describe('editor slice state flags', () => {
  it('setDiffMode and setSplit toggle their flags', () => {
    useAppStore.getState().setDiffMode(true);
    useAppStore.getState().setSplit(true);
    expect(useAppStore.getState().diffMode).toBe(true);
    expect(useAppStore.getState().splitActive).toBe(true);
  });

  it('setDiffTotals stores the current diff totals', () => {
    useAppStore.getState().setDiffTotals({ added: 3, removed: 1 });
    expect(useAppStore.getState().diffTotals).toEqual({ added: 3, removed: 1 });
    useAppStore.getState().setDiffTotals(null);
    expect(useAppStore.getState().diffTotals).toBeNull();
  });
});

describe('editor slice content cache', () => {
  it('setContent keys content by normalized path', () => {
    useAppStore.getState().setContent('src\\Auth.ts', {
      original: 'old',
      current: 'new',
      loadedAt: 1,
    });
    const cache = useAppStore.getState().contentByPath;
    expect(cache['src/auth.ts']).toEqual({ original: 'old', current: 'new', loadedAt: 1 });
  });
});

describe('editor slice persistence', () => {
  it('persists tab paths and the active path to storage', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    const raw = window.localStorage.getItem('helion.editor.tabs.v1');
    expect(raw).not.toBeNull();
    const parsed: unknown = JSON.parse(raw!);
    expect(parsed).toEqual({ paths: ['a.ts', 'b.ts'], activePath: 'b.ts' });
  });

  it('updates the persisted active path on setActiveTab', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    const first = useAppStore.getState().tabs[0]!.id;
    useAppStore.getState().setActiveTab(first);
    const parsed: unknown = JSON.parse(window.localStorage.getItem('helion.editor.tabs.v1')!);
    expect(parsed).toEqual({ paths: ['a.ts', 'b.ts'], activePath: 'a.ts' });
  });

  it('persists closeAllTabs with only pinned paths', () => {
    useAppStore.getState().openTab('a.ts');
    useAppStore.getState().openTab('b.ts');
    useAppStore.getState().toggleTabPinned(useAppStore.getState().tabs[0]!.id);
    useAppStore.getState().closeAllTabs();
    const parsed: unknown = JSON.parse(window.localStorage.getItem('helion.editor.tabs.v1')!);
    expect(parsed).toEqual({ paths: ['a.ts'], activePath: null });
  });
});
