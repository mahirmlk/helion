import {
  AutoApprovePermissionEngine,
  type PermissionAction,
  type PermissionEngine,
} from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { NetworkPolicyPermissionEngine } from '../src/network-policy.js';

const networkAction: PermissionAction = {
  kind: 'network',
  url: 'https://example.com',
  tool: 'web_read',
};

describe('NetworkPolicyPermissionEngine', () => {
  it('denies a network action when the operator policy disables networking', async () => {
    const engine = new NetworkPolicyPermissionEngine(new AutoApprovePermissionEngine(), false);

    await expect(engine.check(networkAction)).resolves.toBe('deny');
    await expect(engine.revalidate(networkAction)).resolves.toBe('deny');
    await expect(engine.explain(networkAction)).resolves.toEqual({
      decision: 'deny',
      source: { kind: 'engine', label: 'sandbox-policy:allowNetwork=false' },
    });
  });

  it('does not let a remembered allow override the operator network policy', async () => {
    const inner: PermissionEngine = {
      check: async () => 'allow',
      revalidate: async () => 'allow',
      explain: async () => ({
        decision: 'allow',
        source: { kind: 'remembered', label: 'project:always' },
      }),
    };
    const engine = new NetworkPolicyPermissionEngine(inner, false);

    await expect(engine.check(networkAction)).resolves.toBe('deny');
  });

  it('leaves non-network actions to the configured permission engine', async () => {
    const engine = new NetworkPolicyPermissionEngine(new AutoApprovePermissionEngine(), false);
    const action: PermissionAction = { kind: 'file_read', path: 'README.md', tool: 'read' };

    await expect(engine.check(action)).resolves.toBe('allow');
  });

  it('allows network through to normal permission authorization when policy permits it', async () => {
    const engine = new NetworkPolicyPermissionEngine(new AutoApprovePermissionEngine(), true);

    await expect(engine.check(networkAction)).resolves.toBe('allow');
  });
});
