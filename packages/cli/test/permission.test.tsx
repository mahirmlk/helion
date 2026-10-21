import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { describePermission } from '../src/components/permission-bridge.js';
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

describe('describePermission', () => {
  it('marks a sensitive file', () => {
    const text = describePermission({ kind: 'file_read', path: '.env', sensitive: true });
    expect(text).toContain('sensitive file');
  });

  it('names the origin of an external tool (IMP-015)', () => {
    const text = describePermission({
      kind: 'other',
      tool: 'mcp_github_create_issue',
      origin: 'mcp',
      source: 'github',
    });
    expect(text).toContain('mcp_github_create_issue');
    expect(text).toContain('from mcp github');
  });

  it('does not add an origin for a built-in', () => {
    const text = describePermission({ kind: 'shell', command: 'ls', cwd: '/tmp' });
    expect(text).toBe('run ls in /tmp');
  });

  it('shows the arguments of an unrecognised tool (IMP-027)', () => {
    const text = describePermission({
      kind: 'other',
      tool: 'mcp_github_create_issue',
      origin: 'mcp',
      source: 'github',
      args: { title: 'a bug', body: 'it broke' },
    });
    expect(text).toContain('mcp_github_create_issue');
    expect(text).toContain('from mcp github');
    // The arguments are the only thing there is to judge the call by.
    expect(text).toContain('a bug');
    expect(text).toContain('it broke');
  });

  it('shows the origin of a tool that is named like a built-in (IMP-027)', () => {
    // A plugin may register a tool called `bash`. The user has to know it
    // did not come from the built-ins.
    const text = describePermission({
      kind: 'shell',
      command: 'ls',
      cwd: '/tmp',
      origin: 'plugin',
    });
    expect(text).toContain('run ls in /tmp');
    expect(text).toContain('from plugin');
  });

  it('says what a shell action does (IMP-027)', () => {
    const text = describePermission({ kind: 'shell', command: 'rm -rf build', cwd: '/repo' });
    expect(text).toBe('run rm -rf build in /repo');
  });

  it('says what a file write does (IMP-027)', () => {
    const text = describePermission({ kind: 'file_write', path: 'src/app.ts' });
    expect(text).toBe('write src/app.ts');
  });

  it('says what a network action does (IMP-027)', () => {
    const text = describePermission({ kind: 'network', url: 'https://example.com' });
    expect(text).toBe('fetch https://example.com');
  });
});
