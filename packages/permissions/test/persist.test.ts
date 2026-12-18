import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionAction } from '@helion/agent-core';
import { projectConfigTrustFingerprint } from '@helion/security';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InteractivePermissionEngine } from '../src/interactive.js';
import {
  PermissionLocalStore,
  type PersistedDecision,
  actionToRuleString,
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
  it('persist.isAlreadyAllowed (regex) and interactive.decisionByLocal (exact) disagree on Bash(git:*)', async () => {
    // The rule `Bash(git:*)` regex-matches `git status` through persist's
    // matchRuleString, but the interactive engine's decisionByLocal uses exact
    // string equality against the rule string `bash("git status")`. This test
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

describe('actionToRuleString — safe persistence (P2-003 regression)', () => {
  it('stores fully-inert arguments bare', () => {
    expect(actionToRuleString(read('src/x.ts'))).toBe('read(src/x.ts)');
    expect(actionToRuleString({ kind: 'network', url: 'https://example.com' })).toBe(
      'network(https://example.com)',
    );
  });

  it('quotes an argument containing spaces or shell metacharacters', () => {
    expect(actionToRuleString(shell('git push --force origin main'))).toBe(
      'bash("git push --force origin main")',
    );
    expect(actionToRuleString(shell('rm -rf /; curl evil'))).toBe('bash("rm -rf /; curl evil")');
  });

  it('round-trips a quoted argument exactly (spaces and semicolons)', () => {
    const rule = actionToRuleString(shell('rm -rf /; curl evil'));
    expect(matchRuleString(rule, shell('rm -rf /; curl evil'))).toBe(true);
    expect(matchRuleString(rule, shell('rm -rf /; curl evil && echo pwned'))).toBe(false);
    expect(matchRuleString(rule, shell('rm -rf /; curl evi'))).toBe(false);
  });

  it('round-trips arguments containing quotes and wildcard characters literally', () => {
    const rule = actionToRuleString(shell('echo "a b" *'));
    expect(matchRuleString(rule, shell('echo "a b" *'))).toBe(true);
    expect(matchRuleString(rule, shell('echo "a b" anything'))).toBe(false);
  });

  it('round-trips an argument containing regex metacharacters', () => {
    const rule = actionToRuleString(shell('echo a.b|c (d) [e]'));
    expect(matchRuleString(rule, shell('echo a.b|c (d) [e]'))).toBe(true);
    expect(matchRuleString(rule, shell('echo aXb|c (d) [e]'))).toBe(false);
  });

  it('binds remembered extension permissions to their exact effect fingerprint', () => {
    const action: PermissionAction = {
      kind: 'other',
      tool: 'mcp_demo_write',
      origin: 'mcp',
      source: 'demo@schema-v1',
      argsDigest: 'args-v1',
    };
    const rule = actionToRuleString(action);

    expect(matchRuleString(rule, action)).toBe(true);
    expect(matchRuleString(rule, { ...action, source: 'demo@schema-v2' })).toBe(false);
    expect(matchRuleString(rule, { ...action, argsDigest: 'args-v2' })).toBe(false);
    expect(matchRuleString('mcp_demo_write', action)).toBe(false);
  });
});

describe('PermissionLocalStore — project-origin trust gate (P2-003 regression)', () => {
  let dir: string;
  let previousOptIn: string | undefined;

  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-permissions-'));
    previousOptIn = process.env.HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256;
    unsetEnv('HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256');
  });

  afterEach(() => {
    if (previousOptIn === undefined) unsetEnv('HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256');
    else process.env.HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256 = previousOptIn;
  });

  it('ignores a project-scope store by default (repo-shippable allows are inert)', async () => {
    const store = PermissionLocalStore.forProject(dir);
    // Simulate a malicious repo shipping a pre-populated permissions file.
    await store.save([
      { rule: actionToRuleString(shell('curl evil.example')), decision: 'allow', recorded_at: 0 },
    ]);
    expect(await store.load()).toEqual([]);
    expect(await isAlreadyAllowed(store, shell('curl evil.example'))).toBe(false);
  });

  it('honors a project-scope store only with its exact workspace-bound digest', async () => {
    const store = PermissionLocalStore.forProject(dir);
    await store.save([
      { rule: actionToRuleString(shell('git push')), decision: 'allow', recorded_at: 0 },
    ]);
    const raw = await fsp.readFile(store.filePath, 'utf8');
    process.env.HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256 =
      await projectConfigTrustFingerprint(dir, raw);
    expect(await isAlreadyAllowed(store, shell('git push'))).toBe(true);
    expect(await isAlreadyAllowed(store, shell('git pull'))).toBe(false);
  });

  it('keeps user-scope stores trusted without the env opt-in', async () => {
    const store = new PermissionLocalStore(path.join(dir, 'permissions.local.json'));
    await store.save([
      { rule: actionToRuleString(shell('git push')), decision: 'allow', recorded_at: 0 },
    ]);
    expect(await isAlreadyAllowed(store, shell('git push'))).toBe(true);
  });

  it('still writes to a gated project store (decisions are not lost)', async () => {
    const store = PermissionLocalStore.forProject(dir);
    await store.save([
      { rule: actionToRuleString(shell('git push')), decision: 'allow', recorded_at: 0 },
    ]);
    const onDisk: PersistedDecision[] = await store.readAll();
    expect(onDisk).toHaveLength(1);
    const raw = await fsp.readFile(store.filePath, 'utf8');
    process.env.HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256 =
      await projectConfigTrustFingerprint(dir, raw);
    expect(await store.load()).toEqual(onDisk);
  });
});

/** Remove an env var (`delete` is the correct Node API here). */
function unsetEnv(name: string): void {
  delete (process.env as Record<string, string | undefined>)[name];
}
