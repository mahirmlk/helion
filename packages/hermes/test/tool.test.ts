import { stringifyToolResult, type ToolContext } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { createManageBoardTool, getOrCreateBoard } from '../src/tool.js';

const ctx: ToolContext = {
  cwd: process.cwd(),
  env: process.env as Record<string, string>,
  abortSignal: new AbortController().signal,
  permissions: {} as never,
};

describe('manage_board tool', () => {
  it('create / list / move / close round trip', async () => {
    const board = getOrCreateBoard('sess_test_tool');
    const tool = createManageBoardTool(() => board);
    const created = await tool.execute({ action: 'create', title: 'do thing' }, ctx);
    expect(stringifyToolResult(created)).toMatch(/created task/);
    const listOut = await tool.execute({ action: 'list' }, ctx);
    expect(stringifyToolResult(listOut)).toMatch(/do thing/);
    const id =
      stringifyToolResult(await tool.execute({ action: 'list' }, ctx)).split('\n')[0]?.split(' ')[0] ?? '';
    const moved = await tool.execute({ action: 'move', taskId: id, status: 'doing' }, ctx);
    expect(stringifyToolResult(moved)).toMatch(/moved .* to doing/);
    const closed = await tool.execute({ action: 'close', taskId: id }, ctx);
    expect(stringifyToolResult(closed)).toMatch(/closed/);
  });

  it('rejects an unknown action gracefully', async () => {
    const tool = createManageBoardTool(() => getOrCreateBoard('sess_test_err'));
    const out = await tool.execute({ action: 'explode' }, ctx);
    expect(stringifyToolResult(out)).toMatch(/unknown action/);
  });
});
