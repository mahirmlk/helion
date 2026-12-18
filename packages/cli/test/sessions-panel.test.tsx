import { render } from 'ink-testing-library';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionsPanel } from '../src/components/sessions-panel.jsx';
import { useCliStore } from '../src/state/store.js';

const SESSIONS = [
  { id: 'sess-a', title: 'Alpha work', updatedAt: 300, pinned: true },
  { id: 'sess-b', title: 'Bravo work', updatedAt: 200 },
  { id: 'sess-c', title: 'Charlie work', updatedAt: 100 },
];

async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

async function press(stdin: { write(s: string): void }, key: string): Promise<void> {
  stdin.write(key);
  await new Promise((r) => setTimeout(r, 30));
}

beforeEach(() => {
  useCliStore.setState({ sessionId: 'sess-a', input: '', cursorPos: 0 });
});

describe('SessionsPanel keyboard (HELION_TUI §5)', () => {
  it('Enter resumes the navigated session', async () => {
    const onResume = vi.fn();
    const view = render(
      React.createElement(SessionsPanel, { sessions: SESSIONS, focused: true, onResume }),
    );
    await settle();
    await press(view.stdin, '\u001b[B'); // Down -> Bravo
    await press(view.stdin, '\r');
    expect(onResume).toHaveBeenCalledWith('sess-b');
    view.unmount();
  });

  it('p toggles pin on the selected session', async () => {
    const onTogglePin = vi.fn();
    const view = render(
      React.createElement(SessionsPanel, { sessions: SESSIONS, focused: true, onTogglePin }),
    );
    await settle();
    await press(view.stdin, '\u001b[B');
    await press(view.stdin, 'p');
    expect(onTogglePin).toHaveBeenCalledWith('sess-b', true);
    view.unmount();
  });

  it('d asks first; y deletes, n cancels', async () => {
    const onDelete = vi.fn();
    const view = render(
      React.createElement(SessionsPanel, { sessions: SESSIONS, focused: true, onDelete }),
    );
    await settle();
    await press(view.stdin, '\u001b[B');
    await press(view.stdin, 'd');
    expect(view.lastFrame()).toContain('Delete sess-b');
    await press(view.stdin, 'n');
    expect(onDelete).not.toHaveBeenCalled();
    await press(view.stdin, 'd');
    await press(view.stdin, 'y');
    expect(onDelete).toHaveBeenCalledWith('sess-b');
    view.unmount();
  });

  it('ignores panel keys while the composer has text', async () => {
    const onResume = vi.fn();
    useCliStore.setState({ input: 'draft' });
    const view = render(
      React.createElement(SessionsPanel, { sessions: SESSIONS, focused: true, onResume }),
    );
    await settle();
    await press(view.stdin, '\r');
    expect(onResume).not.toHaveBeenCalled();
    view.unmount();
  });
});
