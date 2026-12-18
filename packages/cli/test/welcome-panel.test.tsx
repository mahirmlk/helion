import { render } from 'ink-testing-library';
import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { WelcomePanel } from '../src/components/welcome-panel.jsx';
import { useCliStore } from '../src/state/store.js';

beforeEach(() => {
  useCliStore.setState({ input: '', cursorPos: 0, queuedInputs: [] });
});

describe('WelcomePanel (HELION_TUI §3)', () => {
  it('full tier shows the lion, live model, branch suffix and stable prompt', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/home/user/Projects/Helion',
        sessionId: 'sess-current',
        branch: 'helion/session-0123456789abcdefkq64l6uy',
        toolsCount: 14,
        agentsCount: 9,
        recentSessions: [
          { id: 'sess-old-1', title: 'Fix command routing', updatedAt: Date.now() - 60_000 },
        ],
        model: 'GPT-5.5',
        providerId: 'openai',
        width: 108,
        rows: 28,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).toContain('▄'); // lion half-block glyphs
    expect(frame).toContain('GPT-5.5');
    expect(frame).toContain('Welcome back');
    expect(frame).toContain('Fix command routing');
    expect(frame).toContain('kq64l6uy');
    expect(frame).toContain('Ask Helion to do something…');
    // No timed example rotation, no fake health line.
    expect(frame).not.toContain('Describe your mission');
    expect(frame).not.toContain('Memory');
    // Caret precedes the placeholder example.
    expect(frame.indexOf('█')).toBeLessThan(frame.indexOf('Ask Helion'));
    view.unmount();
  });

  it('compact tier drops the lion but keeps identity and recents', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/home/user/Projects/Helion',
        sessionId: 'sess-current',
        branch: 'main',
        recentSessions: [{ id: 'sess-old-1', title: 'Profile startup', updatedAt: Date.now() }],
        model: 'GPT-5.5',
        providerId: 'openai',
        width: 80,
        rows: 18,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).not.toContain('▄');
    expect(frame).toContain('Helion');
    expect(frame).toContain('v0.1.0');
    expect(frame).toContain('Profile startup');
    view.unmount();
  });

  it('labels untitled sessions from local metadata, never blanks', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/tmp/ws',
        sessionId: 'sess-current',
        recentSessions: [
          { id: 'sess_abc123xyz789', title: 'Untitled session', updatedAt: Date.now() },
        ],
        model: 'm1',
        providerId: 'p1',
        width: 80,
        rows: 18,
      }),
    );
    expect(view.lastFrame()).toContain('Session ·');
    expect(view.lastFrame()).toContain('xyz789'.slice(-6));
    view.unmount();
  });

  it('first run offers real actions instead of empty session slots', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/tmp/ws',
        sessionId: 'sess-current',
        recentSessions: [],
        model: 'm1',
        providerId: 'p1',
        width: 80,
        rows: 18,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).toContain('/models');
    expect(frame).toContain('Saved sessions will appear here.');
    view.unmount();
  });

  it('slash menu on Home substitutes the compact header (no lion)', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/home/user/Projects/Helion',
        sessionId: 'sess-current',
        recentSessions: [{ id: 'sess-old-1', title: 'Profile startup', updatedAt: Date.now() }],
        model: 'GPT-5.5',
        providerId: 'openai',
        width: 108,
        rows: 28,
        compactHeader: true,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).not.toContain('▄');
    expect(frame).toContain('Helion');
    expect(frame).toContain('Profile startup');
    view.unmount();
  });

  it('plain tier (60x12) keeps brand, prompt and hints without the lion', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/tmp/ws',
        sessionId: 'sess-current',
        recentSessions: [],
        model: 'm1',
        providerId: 'p1',
        width: 60,
        rows: 12,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).not.toContain('▄');
    expect(frame).toContain('Helion');
    expect(frame).toContain('/ commands · @ attach · ? help');
    expect(frame).toContain('Ask Helion to do something…');
    view.unmount();
  });

  it('no-provider state stays editable with a recovery route', () => {
    const view = render(
      React.createElement(WelcomePanel, {
        cwd: '/tmp/ws',
        sessionId: 'sess-current',
        recentSessions: [],
        model: 'none',
        providerId: 'none',
        width: 80,
        rows: 18,
      }),
    );
    const frame = view.lastFrame();
    expect(frame).toContain('No provider');
    expect(frame).toContain('/doctor');
    expect(frame).toContain('Ask Helion to do something…');
    view.unmount();
  });
});
