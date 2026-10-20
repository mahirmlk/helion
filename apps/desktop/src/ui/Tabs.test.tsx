// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabPanel, Tabs } from './Tabs.js';

afterEach(() => {
  cleanup();
});

const ITEMS = [
  { id: 'files', label: 'Files' },
  { id: 'preview', label: 'Preview' },
  { id: 'diff', label: 'Diff' },
];

function HookedTabs(): React.ReactElement {
  const [value, setValue] = useState('files');
  return <Tabs aria-label="Utility panel" items={ITEMS} value={value} onChange={setValue} />;
}

describe('Tabs', () => {
  it('marks the active tab with aria-selected and roving tabindex', () => {
    render(<HookedTabs />);
    const files = screen.getByRole('tab', { name: 'Files' });
    const preview = screen.getByRole('tab', { name: 'Preview' });
    const diff = screen.getByRole('tab', { name: 'Diff' });
    expect(files.getAttribute('aria-selected')).toBe('true');
    expect(files.getAttribute('tabindex')).toBe('0');
    expect(preview.getAttribute('tabindex')).toBe('-1');
    expect(diff.getAttribute('tabindex')).toBe('-1');
  });

  it('selects on click', () => {
    render(<HookedTabs />);
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect(screen.getByRole('tab', { name: 'Diff' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Files' }).getAttribute('aria-selected')).toBe('false');
  });

  it('moves with ArrowRight and wraps forward', () => {
    const onChange = vi.fn();
    render(<Tabs items={ITEMS} value="diff" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Diff' }), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('files');
  });

  it('moves with ArrowLeft', () => {
    const onChange = vi.fn();
    render(<Tabs items={ITEMS} value="files" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Files' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith('diff');
  });

  it('roves focus through hooked state', () => {
    render(<HookedTabs />);
    const files = screen.getByRole('tab', { name: 'Files' });
    fireEvent.keyDown(files, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Preview' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Preview' }));
  });

  it('associates tab buttons with their panels', () => {
    render(
      <>
        <Tabs items={ITEMS} value="files" onChange={() => {}} />
        <TabPanel tabId="files" active>
          files content
        </TabPanel>
        <TabPanel tabId="preview" active={false}>
          preview content
        </TabPanel>
      </>,
    );
    const filesTab = screen.getByRole('tab', { name: 'Files' });
    expect(filesTab.id).toBe('files');
    expect(filesTab.getAttribute('aria-controls')).toBe('files-panel');
    const filesPanel = document.getElementById('files-panel');
    expect(filesPanel?.getAttribute('aria-labelledby')).toBe('files');
    expect(filesPanel?.hasAttribute('hidden')).toBe(false);
    expect(filesPanel?.textContent).toBe('files content');
    const previewPanel = document.getElementById('preview-panel');
    expect(previewPanel?.getAttribute('aria-labelledby')).toBe('preview');
    expect(previewPanel?.hasAttribute('hidden')).toBe(true);
  });
});
