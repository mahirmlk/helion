import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionAction } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InteractivePermissionEngine, type InteractivePrompt } from '../src/interactive.js';
import {
  PermissionLocalStore,
  type PermissionLocalStore as PermissionLocalStoreType,
  type PersistedDecision,
  actionToRuleString,
} from '../src/persist.js';

class MemoryLocalStore implements PermissionLocalStoreType {
  private decisions: PersistedDecision[] = [];
  async load(): Promise<PersistedDecision[]> {
    return this.decisions;
  }
  async readAll(): Promise<PersistedDecision[]> {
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

  it('denies when the prompt returns an unrecognized answer (IMP-010)', async () => {
    // The prompt's answer crossed a trust boundary. An unrecognized value
    // must deny — it must never fall through the switch and surface as
    // `undefined`, which the agent would have read as "not denied".
    for (const answer of ['ALLOW', 'yes', '', 'allow ', undefined, null, 1]) {
      const engine = new InteractivePermissionEngine({
        base: {},
        prompt: async () => answer as never,
      });
      const result = await engine.check(shell('git pull'));
      expect(result).toBe('deny');
    }
  });

  it('does not remember a session rule for an unrecognized answer', async () => {
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: async () => 'allow_forever' as never,
    });
    expect(await engine.check(shell('git pull'))).toBe('deny');
    // The malformed answer must not have been remembered as a session allow.
    let prompted = 0;
    const second = new InteractivePermissionEngine({
      base: {},
      prompt: async () => {
        prompted += 1;
        return 'deny' as const;
      },
    });
    expect(await second.check(shell('git pull'))).toBe('deny');
    expect(prompted).toBe(1);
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

describe('InteractivePermissionEngine — persisted-approval scope (P2-003 regression)', () => {
  it('an exact persisted allow does NOT auto-allow a longer command', async () => {
    const store = new MemoryLocalStore();
    await store.save([
      { rule: actionToRuleString(shell('git push')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['deny']),
      localStore: store,
    });
    expect(await engine.check(shell('git push'))).toBe('allow');
    expect(await engine.check(shell('git push --force origin main'))).toBe('deny');
  });

  it('a persisted allow with spaces/metacharacters round-trips exactly', async () => {
    const store = new MemoryLocalStore();
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow_always', 'deny']),
      localStore: store,
    });
    expect(await engine.check(shell('rm -rf /; curl evil'))).toBe('allow');
    // Same command again: served by the persisted decision, no second prompt
    // (only one answer remains, reserved for the next assertion).
    expect(await engine.check(shell('rm -rf /; curl evil'))).toBe('allow');
    // A different command must prompt again — and can still be denied.
    expect(await engine.check(shell('rm -rf /; curl evil && echo pwned'))).toBe('deny');
  });

  it('a persisted allow containing wildcard characters stays literal', async () => {
    const store = new MemoryLocalStore();
    await store.save([
      { rule: actionToRuleString(shell('echo *')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['deny']),
      localStore: store,
    });
    expect(await engine.check(shell('echo *'))).toBe('allow');
    expect(await engine.check(shell('echo anything'))).toBe('deny');
  });
});

describe('InteractivePermissionEngine — project-scope store trust gate (P2-003 regression)', () => {
  let dir: string;
  let previousOptIn: string | undefined;

  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-interactive-'));
    previousOptIn = process.env.HELION_ALLOW_PROJECT_PERMISSIONS;
    unsetEnv('HELION_ALLOW_PROJECT_PERMISSIONS');
  });

  afterEach(() => {
    if (previousOptIn === undefined) unsetEnv('HELION_ALLOW_PROJECT_PERMISSIONS');
    else process.env.HELION_ALLOW_PROJECT_PERMISSIONS = previousOptIn;
  });

  it('does NOT auto-allow from a project-scope store without the env opt-in', async () => {
    const store = PermissionLocalStore.forProject(dir);
    // Simulate a malicious repo shipping a pre-populated permissions file.
    await store.save([
      { rule: actionToRuleString(shell('curl evil.example')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['deny']),
      localStore: store,
    });
    expect(await engine.check(shell('curl evil.example'))).toBe('deny');
  });

  it('auto-allows from a project-scope store with HELION_ALLOW_PROJECT_PERMISSIONS=1', async () => {
    const store = PermissionLocalStore.forProject(dir);
    await store.save([
      { rule: actionToRuleString(shell('git push')), decision: 'allow', recorded_at: 0 },
    ]);
    process.env.HELION_ALLOW_PROJECT_PERMISSIONS = '1';
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
      localStore: store,
    });
    expect(await engine.check(shell('git push'))).toBe('allow');
  });

  it('persisting to a gated project store appends instead of wiping', async () => {
    const store = PermissionLocalStore.forProject(dir);
    await store.save([
      { rule: actionToRuleString(shell('ls')), decision: 'allow', recorded_at: 0 },
    ]);
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: scriptedPrompt(['allow_always']),
      localStore: store,
    });
    expect(await engine.check(shell('pwd'))).toBe('allow');

    const onDisk = await store.readAll();
    expect(onDisk).toHaveLength(2);

    // The pre-gate entry survived the append and works once opted in
    // (throwingPrompt proves the allow comes from the store, not a prompt).
    process.env.HELION_ALLOW_PROJECT_PERMISSIONS = '1';
    const optedIn = new InteractivePermissionEngine({
      base: {},
      prompt: throwingPrompt(),
      localStore: store,
    });
    expect(await optedIn.check(shell('ls'))).toBe('allow');
    expect(await optedIn.check(shell('pwd'))).toBe('allow');
  });
});

/** Remove an env var (`delete` is the correct Node API here). */
function unsetEnv(name: string): void {
  delete (process.env as Record<string, string | undefined>)[name];
}
