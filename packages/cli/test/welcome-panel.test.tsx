import { render } from 'ink-testing-library';
import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { standardLion, tallLion } from '../src/components/brand/lion.js';
import { Footer } from '../src/components/footer.jsx';
import { WelcomePanel } from '../src/components/welcome-panel.jsx';
import { displayWidth } from '../src/lib/display-cells.js';
import { supportsTruecolor } from '../src/lib/terminal-colors.js';
import { useCliStore } from '../src/state/store.js';

beforeEach(() => {
  useCliStore.setState({ input: '', cursorPos: 0, queuedInputs: [], model: 'none' });
});

describe('WelcomePanel (HELION_TUI §3)', () => {
  it.each([standardLion, tallLion])(
    'preserves the right-facing profile and transparent cutouts at $width columns',
    (lion) => {
      for (const { mask, runs } of lion.rows) {
        const rendered = runs.map((run) => run.text).join('');
        expect(displayWidth(rendered)).toBe(displayWidth(mask));
        expect(displayWidth(rendered)).toBeLessThanOrEqual(lion.width);
        for (const run of runs) {
          if (run.text.trim()) expect(run.color).toBeDefined();
          if (run.background)
            expect(mask.slice(run.start, run.start + run.text.length)).toMatch(/^█+$/);
        }
      }
      expect(lion.rows.some((row) => row.mask.trimEnd().length === lion.width)).toBe(true);
      expect(lion.rows.at(-1)?.mask.trim().length).toBeLessThanOrEqual(2);
      expect(lion.rows.some((row) => row.runs.some((run) => run.color === '#fff0c8'))).toBe(true);
    },
  );
  it.each([26, 32, 36])('fits the full profile, draft and footer into %i rows', (rows) => {
    const view = render(
      <>
        <WelcomePanel cwd="/proj" sessionId="test" width={120} rows={rows} />
        <Footer />
      </>,
    );
    const frame = view.lastFrame() ?? '';
    expect(frame.split('\n').length).toBeLessThanOrEqual(rows);
    expect(frame).toContain('Ask Helion');
    expect(frame).toContain('Draft');
    view.unmount();
  });

  it('detects Windows Terminal without COLORTERM, honoring monochrome requests', () => {
    expect(supportsTruecolor({ WT_SESSION: 'wt' })).toBe(true);
    expect(supportsTruecolor({ WT_SESSION: 'wt', NO_COLOR: '1' })).toBe(false);
    expect(supportsTruecolor({ COLORTERM: '24bit' })).toBe(true);
    expect(supportsTruecolor({})).toBe(false);
  });

  it('hides unused model and token counters while a draft is editable', () => {
    const view = render(React.createElement(Footer));
    expect(view.lastFrame()).toContain('Draft');
    expect(view.lastFrame()).not.toMatch(/none|0 tokens/i);
    view.unmount();
  });

  it('keeps the queue count visible on one line with a wide model name', () => {
    useCliStore.setState({ model: '模型'.repeat(40), queuedInputs: ['hello'] });
    const view = render(React.createElement(Footer));
    const frame = view.lastFrame() ?? '';
    expect(frame).toContain('1 queued');
    expect(frame).not.toContain('\n');
    expect(displayWidth(frame)).toBeLessThanOrEqual(100);
    view.unmount();
  });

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
    const frame = view.lastFrame() ?? '';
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
    expect(frame).toContain('❯ █ Ask Helion');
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
