import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { WelcomePanel } from '../src/components/welcome-panel.jsx';

describe('<WelcomePanel />', () => {
  it('presents the workspace before the first prompt', () => {
    const { lastFrame } = render(
      React.createElement(WelcomePanel, {
        cwd: '/workspace/helion',
        sessionId: 'sess_1234567890',
        model: 'test-model',
        providerId: 'test-provider',
        width: 108,
        rows: 28,
      }),
    );
    const frame = lastFrame();
    // HELION_TUI §3: the foreground lion mask replaces the old shadowed
    // wordmark; workspace context sits beside it, prompt below.
    expect(frame).toContain('▄');
    expect(frame).toContain('test-model');
    expect(frame).toContain('Workspace');
    expect(frame).toContain('Saved sessions will appear here.');
    expect(frame).not.toContain('█▄▄█'); // old pixel wordmark is gone
    expect(frame).not.toContain('Memory'); // no fake health line
  });
});
