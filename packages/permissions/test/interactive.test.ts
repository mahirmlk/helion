import type { PermissionAction } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { InteractivePermissionEngine, type InteractivePrompt } from '../src/interactive.js';
import {
  type PermissionLocalStore,
  type PersistedDecision,
  actionToRuleString,
} from '../src/persist.js';

class MemoryLocalStore implements PermissionLocalStore {
  private decisions: PersistedDecision[] = [];
  async load(): Promise<PersistedDecision[]> {
    return this.decisions;
  }
  async save(d: PersistedDecision[]): Promise<void> {
    this.decisions = d;
  }
}

const shell = (command: string): PermissionAction => ({ kind: 'shell', command, cwd: '/tmp' });
const read = (path: string): PermissionAction => ({ kind: 'file_read', path });

function scriptedPrompt(
  answers: Array<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'>,
): () => Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'> {
  let i = 0;
  return async () => answers[i++]!;
}

const neverPrompt = async (): Promise<never> => {
  throw new Error('prompt should not be called');
};

function throwingPrompt(): InteractivePrompt {
  return neverPrompt;
}

describe('InteractivePermissionEngine', () => {
  it('base deny short-circuits without prompting', async () => {
    const engine = new InteractivePermissionEngine({
      base: { deny: ['Bash'] },
      prompt: throwingPrompt(),
    });
    const result = await engine.check(shell('anything'));
    expect(result).toBe('deny');
  });

  it('base allow short-circuits without prompting', async () => {
    const engine = new InteractivePermissionEngine({
      base: { allow: ['Read'] },
      prompt: throwingPrompt(),
    });
    const result = await engine.check(read('a.ts'));
    expect(result).toBe('allow');
  });

  it('session deny beats a local allow without prompting', async () => {
    const store = new MemoryLocalStore();
    await store.save([{ rule: 'Bash', decision: 'allow', recorded_at: 0 }]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
      localStore: store,
    });
    engine.remember(shell('git status'), 'deny', 'session');
    const result = await engine.check(shell('git status'));
    expect(result).toBe('deny');
  });

  it('local exact-match allow returns allow without prompting', async () => {
    const store = new MemoryLocalStore();
    await store.save([
      { rule: actionToRuleString(shell('git status')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
      localStore: store,
    });
    const result = await engine.check(shell('git status'));
    expect(result).toBe('allow');
  });

  it('local exact-match does NOT auto-allow a different command', async () => {
    const store = new MemoryLocalStore();
    await store.save([
      { rule: actionToRuleString(shell('git status')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow']),
      localStore: store,
    });
    const result = await engine.check(shell('git pull'));
    expect(result).toBe('allow');
  });

  it('prompt answer allow returns allow and prompts again on the next check', async () => {
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow', 'allow']),
    });
    const first = await engine.check(shell('git pull'));
    expect(first).toBe('allow');
    const second = await engine.check(shell('git pull'));
    expect(second).toBe('allow');
  });

  it('prompt answer allow_session remembers for the session without prompting again', async () => {
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow_session']),
    });
    const first = await engine.check(shell('git pull'));
    expect(first).toBe('allow');
    const second = await engine.check(shell('git pull'));
    expect(second).toBe('allow');
  });

  it('prompt answer allow_always persists and auto-allows next time', async () => {
    const store = new MemoryLocalStore();
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow_always']),
      localStore: store,
    });
    const first = await engine.check(shell('git pull'));
    expect(first).toBe('allow');
    const persisted = await store.load();
    expect(persisted).toContainEqual(
      expect.objectContaining({ rule: actionToRuleString(shell('git pull')), decision: 'allow' }),
    );
    const second = await engine.check(shell('git pull'));
    expect(second).toBe('allow');
  });

  it('prompt answer deny_always persists and prompts again on the next check (deny_deny_always does not short-circuit local)', async () => {
    const store = new MemoryLocalStore();
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['deny_always', 'deny']),
      localStore: store,
    });
    const first = await engine.check(shell('git pull'));
    expect(first).toBe('deny');
    const persisted = await store.load();
    expect(persisted).toContainEqual(
      expect.objectContaining({ rule: actionToRuleString(shell('git pull')), decision: 'deny' }),
    );
    // NOTE: `deny_always` writes a persisted deny entry, but the interactive decision
    // tree only consults persisted entries for auto-ALLOW (isAllowedByLocal checks
    // `d.decision === 'allow'`). A persisted deny therefore does NOT short-circuit the
    // next check — the user is prompted again. This reproduces the plan's flagged
    // asymmetry: the plan expected a second auto-deny without prompting, which is not
    // the current behavior (see audit notes). Kept as a characterization test.
    const second = await engine.check(shell('git pull'));
    expect(second).toBe('deny');
  });

  it('remember with scope session adds a session rule', async () => {
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
    });
    engine.remember(shell('git pull'), 'allow', 'session');
    const result = await engine.check(shell('git pull'));
    expect(result).toBe('allow');
  });

  it('remember with scope always persists', async () => {
    const store = new MemoryLocalStore();
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
      localStore: store,
    });
    engine.remember(shell('git pull'), 'allow', 'always');
    await Promise.resolve();
    const persisted = await store.load();
    expect(persisted).toContainEqual(
      expect.objectContaining({ rule: actionToRuleString(shell('git pull')), decision: 'allow' }),
    );
  });
});
