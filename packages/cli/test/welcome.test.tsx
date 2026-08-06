import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { WelcomePanel } from '../src/components/welcome-panel.jsx';

describe('<WelcomePanel />', () => {
  it('presents the workspace before the first prompt', () => {
    const { lastFrame } = render(
      React.createElement(WelcomePanel, {
        cwd: '/workspace/helion',
        model: 'claude-sonnet',
        sessionId: 'sess_1234567890',
      }),
    );
    const frame = lastFrame();
    // Half-block wordmark: "hel" (muted) + "ion" (bold), with
    // the logo accent dot pushed right so it sits above the final letter.
    expect(frame).toContain('█▄▄█');
    expect(frame).toContain('█▀▀█');
    expect(frame).toContain('Chat History');
    expect(frame).toContain('Project     helion');
    // the old pixelated block logo is gone
    expect(frame).not.toContain('████');
  });
});
