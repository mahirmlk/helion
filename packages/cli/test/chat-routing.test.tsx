import { execFileSync } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Message, ModelProvider } from '@helion/agent-core';
import { render } from 'ink-testing-library';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatApp } from '../src/commands/chat.js';
import { useCliStore } from '../src/state/store.js';
import { themeRegistry } from '../src/theme.js';

const execFileAsync = promisify(execFile);

let providerCalls = 0;

function echoProvider(): ModelProvider {
  return {
    id: 'test',
    model: 'echo-1',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 4096,
      supportsImages: false,
      supportsPromptCache: false,
    },
    async *complete(req: { messages: Message[] }) {
      providerCalls += 1;
      const last = req.messages[req.messages.length - 1];
      const text = last && typeof last.content === 'string' ? last.content : '';
      yield { type: 'text_delta', text: `echo: ${text}` };
      yield { type: 'message_end', finish_reason: 'stop' };
      yield { type: 'session_end', reason: 'completed' };
    },
    estimateTokens: () => 0,
    async countTokens() {
      return 0;
    },
  } as unknown as ModelProvider;
}

function resetStore(cwd: string): void {
  // The store is a process singleton shared across tests in this file:
  // reset every field the app gates input on, or a previous test's overlay
  // leaks in and silently disables the keyboard listener.
  useCliStore
    .getState()
    .reset({ sessionId: 'sess-initial', model: 'echo-1', providerId: 'test', cwd });
  useCliStore.setState({
    running: false,
    input: '',
    cursorPos: 0,
    autocompleteMode: null,
    autocompleteSelectedIdx: 0,
    exitReason: null,
    pendingPermission: null,
    pendingPlan: null,
    executingPlan: false,
    overlay: 'none',
    showSessions: false,
    showExplorer: false,
    showContext: false,
    planMode: false,
  });
}

function mount(cwd: string, extraProps: Record<string, unknown> = {}) {
  resetStore(cwd);
  return render(
    React.createElement(ChatApp, {
      initialMessages: [],
      provider: echoProvider(),
      tools: [],
      systemPrompt: 'sys',
      cwd,
      env: {},
      ...extraProps,
    }),
  );
}

// ink-testing-library stdin delivers one write per event; send one
// printable key per event like a real terminal. The app registers its
// keyboard listeners in effects after first paint, so settle first —
// keys sent immediately after mount are dropped.
async function typeKeys(stdin: { write(s: string): void }, text: string): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
  for (const ch of text) {
    stdin.write(ch);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

let workspaces: string[] = [];

async function tempWorkspace(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  workspaces.push(dir);
  return dir;
}

beforeEach(() => {
  providerCalls = 0;
  workspaces = [];
});

afterEach(async () => {
  for (const dir of workspaces) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('ChatApp slash routing (HELION_TUI §2/§4)', () => {
  it.each([
    [60, 12],
    [80, 18],
    [120, 28],
  ] as const)('keeps suggestions directly above the prompt at %ix%i', async (columns, rows) => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    Object.defineProperties(view.stdout, { columns: { value: columns }, rows: { value: rows } });
    await typeKeys(view.stdin, '/');
    await vi.waitFor(() => {
      const frame = view.lastFrame() ?? '';
      expect(frame).toContain('▸ /');
      expect(frame).toContain('❯ /█');
      expect(frame.indexOf('▸ /')).toBeLessThan(frame.indexOf('❯ /█'));
      expect(frame.split('\n').length).toBeLessThanOrEqual(rows);
    });
    view.stdin.write('\u001b[A');
    await vi.waitFor(() => {
      const frame = view.lastFrame() ?? '';
      expect(frame).toMatch(/(\d+)\/\1\b/);
      expect(frame.split('\n').length).toBeLessThanOrEqual(rows);
    });
    expect(providerCalls).toBe(0);
    view.unmount();
  });

  it('/n + Enter creates exactly one new session and does not exit', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/n');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(useCliStore.getState().sessionId).not.toBe('sess-initial');
    });
    expect(useCliStore.getState().exitReason).toBeNull();
    expect(view.lastFrame()).toContain('new session');
    view.unmount();
  });

  it('/ca is a menu candidate and Tab fills the canonical command', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/ca');
    await tick();
    expect(view.lastFrame()).toContain('context-add');
    view.stdin.write('\t');
    await tick();
    expect(useCliStore.getState().input).toBe('/context-add ');
    view.unmount();
  });

  it('/HELP + Enter opens help; Escape restores the prompt', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/HELP');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('help');
      expect(view.lastFrame()).toContain('Toggle / dismiss');
      expect(view.lastFrame()).not.toContain('Ctrl+W Layouts');
      expect(view.lastFrame()).not.toContain('Describe the next step');
    });
    view.stdin.write('\u001b');
    await tick();
    expect(useCliStore.getState().input).toBe('');
    expect(providerCalls).toBe(0);
    view.unmount();
  });

  it('keeps new permission decisions visible above an open overlay', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    useCliStore.getState().setOverlay('help');
    await vi.waitFor(() => expect(view.lastFrame()).toContain('Toggle / dismiss'));
    useCliStore.getState().enqueuePermission({
      id: 'overlay-check',
      tool: 'write',
      detail: 'Edit example.txt',
      cwd,
      workspace: cwd,
      resolve: () => undefined,
    });
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Edit example.txt');
      expect(view.lastFrame()).not.toContain('Toggle / dismiss');
    });
    view.stdin.write('n');
    await vi.waitFor(() => expect(useCliStore.getState().pendingPermission).toBeNull());
    view.unmount();
  });

  it('lone slash + Enter never calls the model', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/');
    view.stdin.write('\r');
    await tick();
    await tick();
    expect(providerCalls).toBe(0);
    expect(useCliStore.getState().input).toBe('/');
    view.unmount();
  });

  it('unknown command keeps the draft and explains', async () => {
    const cwd = await tempWorkspace('helion-route-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/hepl');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Unknown command /hepl');
    });
    expect(useCliStore.getState().input).toBe('/hepl');
    expect(providerCalls).toBe(0);
    view.unmount();
  });

  it('context files do not leak across /new (HELION_TUI §5)', async () => {
    const cwd = await tempWorkspace('helion-ctx-');
    await fsp.writeFile(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/context-add a.txt');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('added to context');
    });
    await typeKeys(view.stdin, '/new');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(useCliStore.getState().sessionId).not.toBe('sess-initial');
    });
    await typeKeys(view.stdin, '/context-inspect');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('no context files');
    });
    view.unmount();
  });

  it('/clear asks first; Escape keeps the session (C03)', async () => {
    const cwd = await tempWorkspace('helion-clear-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/clear');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Start a fresh session?');
    });
    view.stdin.write('\u001b');
    await tick();
    expect(useCliStore.getState().sessionId).toBe('sess-initial');
    view.unmount();
  });

  it('Ctrl+F opens transcript search, Ctrl+O opens the model picker', async () => {
    const cwd = await tempWorkspace('helion-keys-');
    const view = mount(cwd);
    await tick();
    view.stdin.write('\u0006'); // Ctrl+F
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('transcript-search');
    });
    // Let the overlay component commit + register its keyboard listener
    // before sending Escape, or the keypress lands in the commit gap.
    await new Promise((r) => setTimeout(r, 150));
    view.stdin.write('\u001b');
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('none');
    });
    view.stdin.write('\u000f'); // Ctrl+O
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('model-picker');
      expect(view.lastFrame()).toContain('Switch model');
    });
    view.unmount();
  });

  it('first milestone: /help → Esc → /status with no provider call (HELION_TUI §1)', async () => {
    const cwd = await tempWorkspace('helion-milestone-');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/help');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('help');
    });
    await new Promise((r) => setTimeout(r, 150));
    view.stdin.write('\u001b');
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('none');
    });
    expect(useCliStore.getState().input).toBe('');
    await typeKeys(view.stdin, '/status');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('session:');
    });
    expect(providerCalls).toBe(0);
    expect(useCliStore.getState().exitReason).toBeNull();
    view.unmount();
  });

  it('/export asks before overwriting an existing file (C12)', async () => {
    const cwd = await tempWorkspace('helion-export-');
    const target = path.join(cwd, 'helion-sess-initial.md');
    await fsp.writeFile(target, 'ORIGINAL\n', 'utf8');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/export');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Overwrite existing file');
    });
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\u001b');
    await tick();
    expect(await fsp.readFile(target, 'utf8')).toBe('ORIGINAL\n');
    await typeKeys(view.stdin, '/export');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Overwrite existing file');
    });
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\r');
    await vi.waitFor(async () => {
      expect(await fsp.readFile(target, 'utf8')).not.toBe('ORIGINAL\n');
    });
    view.unmount();
  });

  it('/theme previews and Escape rolls back without saving (C46)', async () => {
    const cwd = await tempWorkspace('helion-theme-');
    const view = mount(cwd);
    const previous = themeRegistry.currentId();
    const targetId = previous === 'dracula' ? 'nord' : 'dracula';
    await typeKeys(view.stdin, `/theme ${targetId}`);
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Keep theme');
    });
    expect(themeRegistry.currentId()).toBe(targetId);
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\u001b');
    await vi.waitFor(() => {
      expect(themeRegistry.currentId()).toBe(previous);
    });
    view.unmount();
  });

  it('Ctrl+D with an unsent draft asks first (C49)', async () => {
    const cwd = await tempWorkspace('helion-exit-');
    const view = mount(cwd);
    await typeKeys(view.stdin, 'unsent draft text');
    view.stdin.write('\u0004'); // Ctrl+D
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('unsent draft');
    });
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\u001b');
    await tick();
    expect(useCliStore.getState().input).toContain('unsent draft');
    view.unmount();
  });

  it('/git-status opens a paged result with the tree state (C28)', async () => {
    const cwd = await tempWorkspace('helion-gitstatus-');
    await execFileAsync('git', ['init', '-q'], { cwd });
    await fsp.writeFile(path.join(cwd, 'untracked.txt'), 'x\n', 'utf8');
    const view = mount(cwd);
    await typeKeys(view.stdin, '/git-status');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('git-status');
      expect(view.lastFrame()).toContain('untracked.txt');
    });
    view.unmount();
  });

  it('resume previews the session branch checkout and switches atomically (C04)', async () => {
    const { SessionStore } = await import('@helion/sessions');
    const { ensureProjectSessionsDir } = await import('../src/lib/paths.js');
    const { sessionBranchName } = await import('../src/lib/git.js');
    const cwd = await tempWorkspace('helion-switch-');
    const git = (args: string[]) => execFileAsync('git', args, { cwd });
    await git(['init', '-q']);
    await git(['config', 'user.email', 't@example.com']);
    await git(['config', 'user.name', 't']);
    await fsp.writeFile(path.join(cwd, 'a.txt'), 'one\n', 'utf8');
    await git(['add', 'a.txt']);
    await git(['commit', '-qm', 'init']);
    const targetId = 'sess_branchy01';
    const branch = sessionBranchName(targetId);
    await git(['branch', branch]);
    // Detached-safe: stay on the initial branch, session branch exists.
    const store = new SessionStore(ensureProjectSessionsDir(cwd));
    try {
      await store.create({ id: targetId, cwd, model: 'echo-1', title: 'Branchy' });
    } finally {
      await store.close();
    }
    const view = mount(cwd, { gitBranches: true });
    await typeKeys(view.stdin, `/resume ${targetId}`);
    view.stdin.write('\r');
    await vi.waitFor(
      () => {
        expect(view.lastFrame()).toContain(`Switch git branch to ${branch}`);
      },
      { timeout: 5000 },
    );
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\u001b'); // cancel: session + branch unchanged
    await tick();
    expect(useCliStore.getState().sessionId).toBe('sess-initial');
    await typeKeys(view.stdin, `/resume ${targetId}`);
    view.stdin.write('\r');
    await vi.waitFor(
      () => {
        expect(view.lastFrame()).toContain(`Switch git branch to ${branch}`);
      },
      { timeout: 5000 },
    );
    await new Promise((r) => setTimeout(r, 120));
    view.stdin.write('\r');
    await vi.waitFor(
      () => {
        expect(useCliStore.getState().sessionId).toBe(targetId);
      },
      { timeout: 5000 },
    );
    const { stdout } = await git(['branch', '--show-current']);
    expect(stdout.trim()).toBe(branch);
    view.unmount();
  }, 30000);

  it('Tab completes a slash argument value from configured models', async () => {
    const cwd = await tempWorkspace('helion-argtab-');
    const view = mount(cwd);
    useCliStore.setState({
      modelCycle: [
        { model: 'gpt-5', providerId: 'openai' },
        { model: 'claude-sonnet', providerId: 'anthropic' },
      ],
    });
    await typeKeys(view.stdin, '/model gp');
    view.stdin.write('\t');
    await vi.waitFor(() => {
      expect(useCliStore.getState().input).toBe('/model gpt-5');
    });
    view.unmount();
  });

  it('transcript search Enter jumps the stream to the match', async () => {
    const cwd = await tempWorkspace('helion-jump-');
    const view = mount(cwd);
    await tick();
    const messages = Array.from({ length: 30 }, (_, i) => ({
      kind: 'user' as const,
      id: `m${i}`,
      text: i === 2 ? 'the needle message' : `filler message ${i}`,
      at: i,
    }));
    useCliStore.setState({ messages });
    view.stdin.write('\u0006'); // Ctrl+F
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('transcript-search');
    });
    await new Promise((r) => setTimeout(r, 150));
    await typeKeys(view.stdin, 'needle');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(useCliStore.getState().overlay).toBe('none');
    });
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('needle message');
      expect(useCliStore.getState().jumpToMessageId).toBeNull();
    });
    view.unmount();
  });

  it('/git-commit previews, and Escape stages nothing', async () => {
    const cwd = await tempWorkspace('helion-git-');
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd });
    execFileSync('git', ['config', 'user.name', 'T'], { cwd });
    await fsp.writeFile(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');

    const view = mount(cwd);
    await typeKeys(view.stdin, '/git-commit add a');
    view.stdin.write('\r');
    await vi.waitFor(() => {
      expect(view.lastFrame()).toContain('Stage all changes');
    });
    view.stdin.write('\u001b');
    await tick();
    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd,
      encoding: 'utf8',
    });
    expect(staged.trim()).toBe('');
    expect(useCliStore.getState().input).toBe('/git-commit add a');
    view.unmount();
  });
});
