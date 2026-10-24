import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { ContextPanel } from '../src/components/context-panel.jsx';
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

describe('<ContextPanel /> plan section', () => {
  it('hides the plan section when no plan was proposed', () => {
    reset();
    const { lastFrame } = render(React.createElement(ContextPanel, { width: 40 }));
    expect(lastFrame()).not.toContain('Plan ·');
  });

  it('renders plan steps with live progress', () => {
    reset();
    const apply = useCliStore.getState().applyEvent;
    apply({
      type: 'plan_proposed',
      steps: [
        { id: 's1', tool: 'read', args: {}, rationale: 'inspect the file' },
        { id: 's2', tool: 'edit', args: {}, rationale: 'fix the bug' },
      ],
      text: '',
    });
    apply({ type: 'plan_step_status', planId: 'p', stepId: 's1', stepIndex: 0, status: 'done' });
    apply({ type: 'plan_step_status', planId: 'p', stepId: 's2', stepIndex: 1, status: 'running' });
    const { lastFrame } = render(React.createElement(ContextPanel, { width: 40 }));
    const out = lastFrame();
    expect(out).toContain('Plan · 1/2');
    expect(out).toContain('read');
    expect(out).toContain('edit');
    expect(out).toContain('inspect the file');
  });

  it('shows the newest plan only', () => {
    reset();
    const apply = useCliStore.getState().applyEvent;
    apply({
      type: 'plan_proposed',
      steps: [{ id: 'old', tool: 'old-tool', args: {}, rationale: 'stale' }],
      text: '',
    });
    apply({
      type: 'plan_proposed',
      steps: [{ id: 'new', tool: 'new-tool', args: {}, rationale: 'fresh' }],
      text: '',
    });
    const { lastFrame } = render(React.createElement(ContextPanel, { width: 40 }));
    const out = lastFrame();
    expect(out).toContain('new-tool');
    expect(out).not.toContain('old-tool');
  });
});
