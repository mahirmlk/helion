import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { PermissionPrompt } from '../src/components/permission-prompt.jsx';
import { useCliStore } from '../src/state/store.js';

function reset() {
  useCliStore.setState({
    sessionId: 's1',
    model: 'm',
    providerId: 'p',
    cwd: '.',
    running: false,
    input: '',
    messages: [],
    history: [],
    stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: 0 },
    pendingPermission: null,
    exitReason: null,
    error: null,
    pendingToolCalls: new Map(),
    permissionQueue: [],
  });
}

describe('<PermissionPrompt />', () => {
  it('renders nothing when no pending permission', () => {
    reset();
    const { lastFrame } = render(React.createElement(PermissionPrompt));
    expect(lastFrame()).toBe('');
  });

  it('renders the modal with action detail when a permission is pending', () => {
    reset();
    useCliStore.setState({
      pendingPermission: {
        id: 'p1',
        tool: 'shell',
        detail: 'Run shell command in /tmp: ls -la',
        cwd: '/tmp',
        resolve: () => undefined,
      },
    });
    const { lastFrame } = render(React.createElement(PermissionPrompt));
    const out = lastFrame();
    expect(out).toContain('Permission required');
    expect(out).toContain('ls -la');
    expect(out).toContain('Allow once');
    expect(out).toContain('Deny');
  });
});
