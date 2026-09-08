import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UtilityPanel, useUtilityPanelState } from './UtilityPanel.js';
import { useAppStore } from '../../state/store.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    cwd: '',
    changedFiles: [],
    available: true,
    terminals: [],
    activeTerminalId: null,
  });
  window.localStorage.clear();
});

function Harness(): React.ReactElement {
  const state = useUtilityPanelState();
  return (
    <div>
      <button type="button" onClick={() => state.toggle()} data-testid="toggle">
        {state.collapsed ? 'collapsed' : 'open'}
      </button>
      <button type="button" onClick={() => state.setTab('diff')} data-testid="set-diff">
        set diff
      </button>
      <span data-testid="current-tab">{state.tab}</span>
    </div>
  );
}

describe('useUtilityPanelState', () => {
  it('starts expanded on the files tab', () => {
    render(<Harness />);
    expect(screen.getByTestId('toggle').textContent).toBe('open');
    expect(screen.getByTestId('current-tab').textContent).toBe('files');
  });

  it('persists collapsed state and tab across remounts', () => {
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByTestId('toggle'));
    fireEvent.click(screen.getByTestId('set-diff'));
    unmount();
    render(<Harness />);
    expect(screen.getByTestId('toggle').textContent).toBe('collapsed');
    expect(screen.getByTestId('current-tab').textContent).toBe('diff');
    const stored: unknown = JSON.parse(window.localStorage.getItem('helion.utility.v1')!);
    expect(stored).toEqual({ collapsed: true, tab: 'diff' });
  });

  it('ignores invalid persisted tab values', () => {
    window.localStorage.setItem(
      'helion.utility.v1',
      JSON.stringify({ collapsed: false, tab: 'bogus' }),
    );
    render(<Harness />);
    expect(screen.getByTestId('current-tab').textContent).toBe('files');
  });
});

describe('UtilityPanel', () => {
  it('renders the five panel tabs', () => {
    render(<UtilityPanel tab="files" onTabChange={() => {}} onCollapse={() => {}} />);
    for (const id of ['files', 'preview', 'diff', 'terminal', 'inspector']) {
      expect(screen.getByTestId(`utility-tab-${id}`)).toBeDefined();
    }
  });

  it('renders FilesView on the files tab', () => {
    render(<UtilityPanel tab="files" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('No workspace yet')).toBeDefined();
  });

  it('renders the terminal honest-unavailable state and marks the terminal unavailable', () => {
    render(
      <UtilityPanel tab="terminal" onTabChange={() => {}} onCollapse={() => {}} />,
    );
    expect(screen.getByText('Terminal requires sidecar support (not yet available)')).toBeDefined();
    expect(useAppStore.getState().available).toBe(false);
    expect(
      (screen.getByRole('button', { name: 'New terminal' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('renders honest empty states for preview and inspector', () => {
    render(<UtilityPanel tab="preview" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('Preview is not yet available')).toBeDefined();
    cleanup();
    render(<UtilityPanel tab="inspector" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('Inspector is not yet available')).toBeDefined();
  });

  it('forwards tab selection and collapse to the callbacks', () => {
    const onTabChange = vi.fn();
    const onCollapse = vi.fn();
    render(<UtilityPanel tab="files" onTabChange={onTabChange} onCollapse={onCollapse} />);
    fireEvent.click(screen.getByTestId('utility-tab-diff'));
    expect(onTabChange).toHaveBeenCalledWith('diff');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse utility panel' }));
    expect(onCollapse).toHaveBeenCalled();
  });
});
