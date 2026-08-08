import type { PermissionAction } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { InteractivePermissionEngine } from '../src/interactive.js';
import {
  type PermissionLocalStore,
  type PersistedDecision,
  isAlreadyAllowed,
  matchRuleString,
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

describe('matchRuleString', () => {
  it('regex-matches a wildcard command', () => {
    expect(matchRuleString('Bash(git:*)', shell('git status'))).toBe(true);
  });

  it('rejects a non-matching command', () => {
    expect(matchRuleString('Bash(git:*)', shell('npm test'))).toBe(false);
  });

  it('matches a no-arg rule against any argument', () => {
    expect(matchRuleString('Read', read('anything.txt'))).toBe(true);
  });

  it('pins prefix/glob semantics so Bash(npm test:*) matches npm test --watch', () => {
    expect(matchRuleString('Bash(npm test:*)', shell('npm test --watch'))).toBe(true);
  });
});

describe('isAlreadyAllowed', () => {
  it('uses regex semantics for a wildcard rule', async () => {
    const store = new MemoryLocalStore();
    await store.save([{ rule: 'Bash(git:*)', decision: 'allow', recorded_at: 0 }]);
    expect(await isAlreadyAllowed(store, shell('git status'))).toBe(true);
    expect(await isAlreadyAllowed(store, shell('git pull'))).toBe(true);
  });

  it('uses anchored regex semantics for an exact command rule', async () => {
    const store = new MemoryLocalStore();
    await store.save([{ rule: 'Bash(git status)', decision: 'allow', recorded_at: 0 }]);
    expect(await isAlreadyAllowed(store, shell('git status'))).toBe(true);
    expect(await isAlreadyAllowed(store, shell('git pull'))).toBe(false);
  });

  it('does not auto-allow on a deny entry', async () => {
    const store = new MemoryLocalStore();
    await store.save([{ rule: 'Bash(git:*)', decision: 'deny', recorded_at: 0 }]);
    expect(await isAlreadyAllowed(store, shell('git status'))).toBe(false);
  });

  it('handles an empty store', async () => {
    const store = new MemoryLocalStore();
    expect(await isAlreadyAllowed(store, shell('git status'))).toBe(false);
  });
});

describe('exact-vs-regex split (deliberate, pinned)', () => {
  it('persist.isAlreadyAllowed (regex) and interactive.isAllowedByLocal (exact) disagree on Bash(git:*)', async () => {
    // The rule `Bash(git:*)` regex-matches `git status` through persist's
    // matchRuleString, but the interactive engine's isAllowedByLocal uses exact
    // string equality against the rule string `Bash(git status)`. This test
    // pins that the two paths intentionally behave differently, so a future
    // consolidation of either side forces a conscious decision + test change.
    const store = new MemoryLocalStore();
    await store.save([{ rule: 'Bash(git:*)', decision: 'allow', recorded_at: 0 }]);
    const action = shell('git status');

    expect(await isAlreadyAllowed(store, action)).toBe(true);

    let prompted = false;
    const engine = new InteractivePermissionEngine({
      base: {},
      prompt: async () => {
        prompted = true;
        return 'allow';
      },
      localStore: store,
    });
    const decision = await engine.check(action);
    expect(decision).toBe('allow');
    expect(prompted).toBe(true);
  });
});
