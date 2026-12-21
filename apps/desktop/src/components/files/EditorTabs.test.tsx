import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { EditorTabs } from './EditorTabs.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    tabs: [
      { id: 'src/a.ts', path: 'src/a.ts', pinned: false },
      { id: 'src/b.ts', path: 'src/b.ts', pinned: false },
      { id: 'src/p.ts', path: 'src/p.ts', pinned: true },
    ],
    activeTabId: 'src/a.ts',
    diffMode: false,
    splitActive: false,
    diffTotals: null,
    cwd: '/proj',
  });
  window.localStorage.clear();
});

function tabCount(): number {
  return useAppStore.getState().tabs.length;
}

describe('EditorTabs', () => {
  it('renders one tab per open file with the active one selected', () => {
    render(<EditorTabs />);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByTestId('editor-tab-0').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('editor-tab-1').getAttribute('aria-selected')).toBe('false');
  });

  it('renders nothing when no tabs are open', () => {
    useAppStore.setState({ tabs: [], activeTabId: null });
    const { container } = render(<EditorTabs />);
    expect(container.firstChild).toBeNull();
  });

  it('clicking a tab activates it', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByTestId('editor-tab-1'));
    expect(useAppStore.getState().activeTabId).toBe('src/b.ts');
  });

  it('middle-click closes the tab', () => {
    render(<EditorTabs />);
    fireEvent.mouseDown(screen.getByTestId('editor-tab-1'), { button: 1 });
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual(['src/a.ts', 'src/p.ts']);
  });

  it('close button closes an unpinned tab', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Close b.ts' }));
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual(['src/a.ts', 'src/p.ts']);
  });

  it('pinned tabs cannot be closed from the close button', () => {
    useAppStore.getState().setActiveTab('src/p.ts');
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Close p.ts' }));
    expect(tabCount()).toBe(3);
  });

  it('pins the active tab from the overflow menu', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Tab actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin tab' }));
    expect(useAppStore.getState().tabs[0]!.pinned).toBe(true);
  });

  it('close others keeps the active tab and pinned tabs', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Tab actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close other tabs' }));
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual(['src/a.ts', 'src/p.ts']);
  });

  it('close all keeps only pinned tabs and clears the active tab', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Tab actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close all tabs' }));
    const state = useAppStore.getState();
    expect(state.tabs.map((t) => t.path)).toEqual(['src/p.ts']);
    expect(state.activeTabId).toBeNull();
  });

  it('moves the active tab with Alt+Arrow and selects with Arrow keys', () => {
    render(<EditorTabs />);
    fireEvent.keyDown(screen.getByTestId('editor-tabs'), { key: 'ArrowRight' });
    expect(useAppStore.getState().activeTabId).toBe('src/b.ts');
    expect(document.activeElement).toBe(screen.getByTestId('editor-tab-1'));
    fireEvent.keyDown(screen.getByTestId('editor-tab-1'), { key: 'ArrowRight', altKey: true });
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual([
      'src/a.ts',
      'src/p.ts',
      'src/b.ts',
    ]);
  });

  it('reorders tabs via drag and drop', () => {
    render(<EditorTabs />);
    fireEvent.dragStart(screen.getByTestId('editor-tab-0'), { dataTransfer: {} });
    fireEvent.dragOver(screen.getByTestId('editor-tab-2'), { dataTransfer: {} });
    fireEvent.drop(screen.getByTestId('editor-tab-2'), { dataTransfer: {} });
    expect(useAppStore.getState().tabs.map((t) => t.path)).toEqual([
      'src/b.ts',
      'src/p.ts',
      'src/a.ts',
    ]);
  });

  it('toggles diff mode from the toolbar', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(useAppStore.getState().diffMode).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(useAppStore.getState().diffMode).toBe(false);
  });

  it('toggles split from the toolbar', () => {
    render(<EditorTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Split editor' }));
    expect(useAppStore.getState().splitActive).toBe(true);
  });
});
