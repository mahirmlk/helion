import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ActionAuthorizationLedger,
  Agent,
  AskAllPermissionEngine,
  type Tool,
  permissionActionDigest,
  permissionArgumentsDigest,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

const readAction = (path: string) => ({ kind: 'file_read' as const, path, tool: 'read' });

describe('ActionAuthorizationLedger', () => {
  it('binds a grant to one normalized effect and consumes it once', () => {
    const ledger = new ActionAuthorizationLedger('/workspace', 'run-1', () => 'policy-1');
    ledger.issue(readAction('/workspace/src/../src/a.ts'), 'once');

    expect(ledger.consumeNext(readAction('/workspace/src/a.ts'))).toBe(true);
    expect(ledger.consumeNext(readAction('/workspace/src/a.ts'))).toBe(false);
  });

  it('rejects tampered effects without consuming the approved effect', () => {
    const ledger = new ActionAuthorizationLedger('/workspace', 'run-1', () => 'policy-1');
    ledger.issue(readAction('/workspace/a.ts'), 'once');

    expect(ledger.consumeNext(readAction('/workspace/b.ts'))).toBe(false);
    expect(ledger.consumeNext(readAction('/workspace/a.ts'))).toBe(true);
  });

  it('expires a grant and invalidates it when the policy version changes', () => {
    let now = 10;
    let policyVersion = 'policy-1';
    const ledger = new ActionAuthorizationLedger(
      '/workspace',
      'run-1',
      () => policyVersion,
      () => now,
      25,
    );
    ledger.issue(readAction('/workspace/expired.ts'), 'once');
    now = 35;
    expect(ledger.consumeNext(readAction('/workspace/expired.ts'))).toBe(false);

    ledger.issue(readAction('/workspace/stale.ts'), 'once');
    policyVersion = 'policy-2';
    expect(ledger.consumeNext(readAction('/workspace/stale.ts'))).toBe(false);
  });

  it('revokes grants explicitly and when the ledger is closed', () => {
    const ledger = new ActionAuthorizationLedger('/workspace', 'run-1', () => 'policy-1');
    const grant = ledger.issue(readAction('/workspace/a.ts'), 'once');
    ledger.revoke(grant.id);
    expect(ledger.consumeNext(readAction('/workspace/a.ts'))).toBe(false);

    ledger.issue(readAction('/workspace/b.ts'), 'once');
    ledger.revokeAll();
    expect(ledger.consumeNext(readAction('/workspace/b.ts'))).toBe(false);
  });

  it('permits only one winner when two consumers race', async () => {
    const ledger = new ActionAuthorizationLedger('/workspace', 'run-1', () => 'policy-1');
    const action = readAction('/workspace/a.ts');
    ledger.issue(action, 'once');

    const decisions = await Promise.all([
      Promise.resolve().then(() => ledger.consumeNext(action)),
      Promise.resolve().then(() => ledger.consumeNext(action)),
    ]);
    expect(decisions.filter(Boolean)).toHaveLength(1);
  });

  it('canonicalizes object key order while preserving argument values', () => {
    const first = {
      kind: 'other' as const,
      tool: 'mcp:server/tool',
      args: { nested: { a: 1, b: 2 }, list: [1, 2] },
    };
    const reordered = {
      args: { list: [1, 2], nested: { b: 2, a: 1 } },
      tool: 'mcp:server/tool',
      kind: 'other' as const,
    };
    expect(permissionActionDigest(first)).toBe(permissionActionDigest(reordered));
    expect(permissionActionDigest(first)).not.toBe(
      permissionActionDigest({ ...reordered, args: { list: [2, 1], nested: { a: 1, b: 2 } } }),
    );
  });

  it('uses SHA-256 over canonical arguments', () => {
    const expected = createHash('sha256').update('{"a":1,"b":2}').digest('hex');
    expect(permissionArgumentsDigest({ b: 2, a: 1 })).toBe(expected);
  });

  it('consumes the exact grant at the tool effect boundary', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'read-1', name: 'read', arguments: { path: 'a.txt' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let didRead = false;
    const tool: Tool = {
      name: 'read',
      description: 'read a file',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      authorizeEffectAtExecution: true,
      execute: async (_args, ctx) => {
        const action = ctx.approvedActions?.[0];
        if (action && ctx.authorizeEffect && (await ctx.authorizeEffect(action))) didRead = true;
        return { type: 'text', content: 'read' };
      },
    };
    const agent = new Agent({ provider, tools: [tool], systemPrompt: 'test' });
    for await (const _event of agent.run([{ role: 'user', content: 'read a.txt' }])) {
      // Drain the run so the tool completion and grant revocation execute.
    }
    expect(didRead).toBe(true);
  });

  it('rejects arguments changed while permission is pending', async () => {
    const args: { path: string; content: string } = { path: 'a.txt', content: 'approved' };
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'write-1', name: 'write', arguments: args }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let didWrite = false;
    const tool: Tool = {
      name: 'write',
      description: 'write a file',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
      authorizeEffectAtExecution: true,
      execute: async (callArgs, ctx) => {
        const action = ctx.approvedActions?.[0];
        if (
          action?.kind === 'file_write' &&
          action.argsDigest === permissionArgumentsDigest(callArgs) &&
          ctx.authorizeEffect &&
          (await ctx.authorizeEffect(action))
        ) {
          didWrite = true;
        }
        return { type: 'text', content: 'checked' };
      },
    };
    const agent = new Agent({
      provider,
      tools: [tool],
      systemPrompt: 'test',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => {
        args.content = 'tampered';
        return 'allow';
      },
    });
    for await (const _event of agent.run([{ role: 'user', content: 'write a.txt' }])) {
      // Drain the run so the approved call reaches its effect boundary.
    }
    expect(didWrite).toBe(false);
  });
});
