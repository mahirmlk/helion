import { describe, expect, it } from 'vitest';
import {
  activeFile,
  isPlanningPhase,
  referencedToolNames,
  selectToolsForTurn,
  textResult,
} from '../src/index.js';
import type { Message, Tool } from '../src/types.js';

const tool = (name: string): Tool => ({
  name,
  description: `tool: ${name}`,
  parameters: { type: 'object', properties: {} },
  execute: async () => textResult('ok'),
});

const readTool = tool('read');
const write = tool('write');
const bash = tool('bash');
const TOOLS = [readTool, bash, write];

function assistantWithCalls(
  calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
): Message {
  return { role: 'assistant', content: '', tool_calls: calls };
}

const CALL = (id: string, name: string, args: Record<string, unknown>) => ({
  id,
  name,
  arguments: args,
});

describe('isPlanningPhase', () => {
  it('returns true when no execution tool has been used yet', () => {
    const history: Message[] = [
      { role: 'user', content: 'analyze this' },
      { role: 'assistant', content: 'First, let me read.' },
    ];
    expect(isPlanningPhase(history)).toBe(true);
  });

  it('returns false once an execution tool has been called', () => {
    const history: Message[] = [
      { role: 'user', content: 'analyze this' },
      { role: 'assistant', content: 'First, let me read.' },
      assistantWithCalls([CALL('c1', 'read', { path: 'a.ts' })]),
      { role: 'tool', tool_call_id: 'c1', name: 'read', content: 'x' },
      assistantWithCalls([CALL('c2', 'bash', { command: 'ls' })]),
      { role: 'tool', tool_call_id: 'c2', name: 'bash', content: 'files' },
    ];
    expect(isPlanningPhase(history)).toBe(false);
  });
});

describe('activeFile', () => {
  it('returns the most recent file referenced via tool_call_id correlation', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      assistantWithCalls([CALL('r1', 'read', { path: 'src/a.ts' })]),
      { role: 'tool', tool_call_id: 'r1', name: 'read', content: 'old' },
      assistantWithCalls([CALL('e1', 'edit', { path: 'src/b.ts' })]),
      { role: 'tool', tool_call_id: 'e1', name: 'edit', content: 'edited' },
    ];
    expect(activeFile(history)).toBe('src/b.ts');
  });

  it('returns undefined when no file is referenced', () => {
    expect(activeFile([{ role: 'user', content: 'hi' }])).toBeUndefined();
  });
});

describe('referencedToolNames', () => {
  it('collects tool names from assistant and tool messages (case-insensitive)', () => {
    const history: Message[] = [
      assistantWithCalls([CALL('a', 'Read', { path: 'x.ts' })]),
      { role: 'tool', tool_call_id: 'a', name: 'read', content: 'x' },
    ];
    expect([...referencedToolNames(history)].sort()).toEqual(['read']);
  });
});

describe('selectToolsForTurn', () => {
  it('hides execution tools during the planning phase', () => {
    const history: Message[] = [{ role: 'user', content: 'analyze something' }];
    const names = selectToolsForTurn({ tools: TOOLS, history }).map((t) => t.name);
    expect(names).toContain('read');
    expect(names).not.toContain('bash');
    expect(names).not.toContain('write');
  });

  it('keeps every tool once the agent has progressed to execution', () => {
    const history: Message[] = [
      { role: 'user', content: 'analyze this' },
      assistantWithCalls([CALL('c1', 'read', { path: 'a.ts' })]),
      { role: 'tool', tool_call_id: 'c1', name: 'read', content: 'x' },
      assistantWithCalls([CALL('c2', 'bash', { command: 'ls' })]),
      { role: 'tool', tool_call_id: 'c2', name: 'bash', content: 'files' },
    ];
    expect(
      selectToolsForTurn({ tools: TOOLS, history })
        .map((t) => t.name)
        .sort(),
    ).toEqual(['bash', 'read', 'write']);
  });

  it('always keeps tools already referenced in history, even in planning', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      assistantWithCalls([CALL('c1', 'bash', { command: 'ls' })]),
      { role: 'tool', tool_call_id: 'c1', name: 'bash', content: 'ok' },
    ];
    const names = selectToolsForTurn({
      tools: TOOLS,
      history,
      // Even a forced planning phase must not hide a referenced tool.
      phase: 'planning',
    }).map((t) => t.name);
    expect(names).toContain('bash');
  });

  it('supports an explicit phase override', () => {
    const names = selectToolsForTurn({
      tools: TOOLS,
      history: [{ role: 'user', content: 'go' }],
      phase: 'execution',
    }).map((t) => t.name);
    expect(names.sort()).toEqual(['bash', 'read', 'write']);
  });

  it('supports extra tools hidden for markdown active files', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      assistantWithCalls([CALL('r1', 'read', { path: 'notes.md' })]),
      { role: 'tool', tool_call_id: 'r1', name: 'read', content: 'x' },
      assistantWithCalls([CALL('e1', 'edit', { path: 'notes.md' })]),
      { role: 'tool', tool_call_id: 'e1', name: 'edit', content: 'edited' },
    ];
    const names = selectToolsForTurn(
      {
        tools: TOOLS,
        history,
      },
      { hideForMarkdown: ['bash'] },
    ).map((t) => t.name);
    expect(names).not.toContain('bash');
  });
});
