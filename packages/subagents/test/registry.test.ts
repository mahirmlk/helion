import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SubagentRegistry, findAtInvocation, loadSubagents } from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sub-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('SubagentRegistry', () => {
  it('registers and looks up definitions', () => {
    const r = new SubagentRegistry();
    r.register({ name: 'oracle', description: 'read-only analyst' });
    expect(r.get('oracle')?.description).toBe('read-only analyst');
  });

  it('applies tool allow/deny lists', () => {
    const r = new SubagentRegistry();
    const tools = [
      {
        name: 'read',
        description: '',
        parameters: { type: 'object' as const },
        execute: async () => '',
      },
      {
        name: 'write',
        description: '',
        parameters: { type: 'object' as const },
        execute: async () => '',
      },
    ];
    const filtered = r.filterTools(tools, { name: 'x', description: 'x', toolAllow: ['read'] });
    expect(filtered.map((t) => t.name)).toEqual(['read']);
  });

  it('applyOverride swaps systemPrompt and model', () => {
    const r = new SubagentRegistry();
    const base = {
      provider: {
        id: 'anthropic' as const,
        model: 'm',
        capabilities: {} as never,
        complete: async function* () {},
        estimateTokens: () => 0,
        countTokens: async () => 0,
      },
      tools: [],
      systemPrompt: 'old',
    };
    const out = r.applyOverride(base, {
      name: 'x',
      description: 'x',
      systemPrompt: 'new',
      model: 'm2',
    });
    expect(out.systemPrompt).toBe('new');
    if ('model' in out.provider) {
      expect((out.provider as { model: string }).model).toBe('m2');
    }
  });
});

describe('loadSubagents', () => {
  it('loads .helion/agents/*.json files', async () => {
    const dir = path.join(tmp, '.helion', 'agents');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'oracle.json'),
      JSON.stringify({ name: 'oracle', description: 'analyst' }),
      'utf8',
    );
    const r = await loadSubagents(tmp);
    expect(r.get('oracle')?.description).toBe('analyst');
  });

  it('skips malformed json', async () => {
    const dir = path.join(tmp, '.helion', 'agents');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'bad.json'), '{ not json', 'utf8');
    const r = await loadSubagents(tmp);
    expect(r.names()).toEqual([]);
  });
});

describe('findAtInvocation', () => {
  it('finds @<name> at the start of a line', () => {
    expect(findAtInvocation('@oracle analyze this')).toBe('oracle');
  });
  it('finds @<name> mid-text', () => {
    expect(findAtInvocation('please @reviewer check')).toBe('reviewer');
  });
  it('returns null when no @mention', () => {
    expect(findAtInvocation('hello world')).toBeNull();
  });
});
