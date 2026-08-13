import { stringifyToolResult } from '@helion/agent-core';
import { describe, expect, test } from 'vitest';
import { type LspToolOptions, createLspTools } from '../src/tool.js';

function mockManager(
  overrides: Partial<LspToolOptions['manager']> = {},
): LspToolOptions['manager'] {
  return {
    enabled: true,
    diagnostics: async () => [],
    definition: async () => [],
    references: async () => [],
    ...overrides,
  } as unknown as LspToolOptions['manager'];
}

const ctx = { cwd: '/proj' } as never;

describe('LSP tools', () => {
  test('creates three tools with expected names and tags', () => {
    const tools = createLspTools({ manager: mockManager() });
    expect(tools.map((t) => t.name)).toEqual([
      'lsp_diagnostics',
      'lsp_definition',
      'lsp_references',
    ]);
    for (const t of tools) expect(t.tags).toContain('lsp');
  });

  test('diagnostics returns formatted output', async () => {
    const manager = mockManager({
      diagnostics: async () => [
        {
          range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } },
          severity: 1,
          message: 'Type error here',
        },
      ],
    });
    const [diag] = createLspTools({ manager });
    const out = await diag.execute({ path: 'a.ts' }, ctx);
    expect(stringifyToolResult(out)).toContain('a.ts');
    expect(stringifyToolResult(out)).toContain('Type error here');
  });

  test('diagnostics reports no diagnostics cleanly', async () => {
    const [diag] = createLspTools({ manager: mockManager() });
    const out = await diag.execute({ path: 'a.ts' }, ctx);
    expect(stringifyToolResult(out)).toBe('No diagnostics.');
  });

  test('diagnostics requires a path', async () => {
    const [diag] = createLspTools({ manager: mockManager() });
    const out = await diag.execute({}, ctx);
    expect(stringifyToolResult(out)).toContain('requires a path');
  });

  test('definition returns formatted locations', async () => {
    const manager = mockManager({
      definition: async () => [
        {
          uri: 'file:///proj/lib.ts',
          range: { start: { line: 3, character: 0 }, end: { line: 3, character: 4 } },
        },
      ],
    });
    const tools = createLspTools({ manager });
    const out = await tools[1].execute({ path: 'a.ts', line: 5, character: 3 }, ctx);
    expect(stringifyToolResult(out)).toContain('lib.ts:4:1');
  });

  test('definition passes zero-based position', async () => {
    let received: { line: number; character: number } | null = null;
    const manager = mockManager({
      definition: async (_file, pos) => {
        received = pos;
        return [];
      },
    });
    const tools = createLspTools({ manager });
    await tools[1].execute({ path: 'a.ts', line: 5, character: 3 }, ctx);
    expect(received).toEqual({ line: 4, character: 2 });
  });

  test('references returns formatted locations', async () => {
    const manager = mockManager({
      references: async () => [
        {
          uri: 'file:///proj/main.ts',
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
        },
      ],
    });
    const tools = createLspTools({ manager });
    const out = await tools[2].execute({ path: 'a.ts', line: 1, character: 1 }, ctx);
    expect(stringifyToolResult(out)).toContain('main.ts:1:1');
  });

  test('disabled manager reports LSP disabled', async () => {
    const tools = createLspTools({ manager: mockManager({ enabled: false }) });
    const out = await tools[0].execute({ path: 'a.ts' }, ctx);
    expect(stringifyToolResult(out)).toBe('LSP disabled');
  });

  test('manager errors are surfaced', async () => {
    const manager = mockManager({
      diagnostics: async () => {
        throw new Error('server crashed');
      },
    });
    const [diag] = createLspTools({ manager });
    const out = await diag.execute({ path: 'a.ts' }, ctx);
    expect(stringifyToolResult(out)).toContain('server crashed');
  });
});
