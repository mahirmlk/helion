import { describe, expect, it } from 'vitest';
import {
  Agent,
  AutoApprovePermissionEngine,
  type Tool,
  limitToolOutput,
  textResult,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

const BigOutputTool: Tool = {
  name: 'big',
  description: 'Returns a huge blob',
  parameters: { type: 'object', properties: {} },
  execute: async () => {
    const line = 'the quick brown fox jumps over the lazy dog end of line\n';
    return textResult(line.repeat(2000)); // ~84k chars
  },
};

async function collect(agent: Agent): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
    events.push(ev);
  }
  return events;
}

describe('limitToolOutput', () => {
  it('leaves small outputs untouched', async () => {
    const result = await limitToolOutput('short result', { maxTokens: 100 });
    expect(result.content).toBe('short result');
    expect(result.truncated).toBe(false);
  });

  it('truncates oversized outputs and marks them', async () => {
    const long = 'x'.repeat(20_000);
    let counted = false;
    const result = await limitToolOutput(long, {
      maxTokens: 1000,
      countTokens: (t) => {
        counted = true;
        return Math.round(t.length / 4);
      },
    });
    expect(result.truncated).toBe(true);
    expect(counted).toBe(true);
    expect(result.content).toContain('truncated');
    expect(result.content).toContain("Use the 'read' tool");
    expect(result.content.length).toBeLessThan(5_000);
    expect(result.content.startsWith('xxx')).toBe(true);
    expect(result.content.endsWith('xxx')).toBe(true);
  });

  it('uses the character heuristic when no counter is given', async () => {
    const result = await limitToolOutput('y'.repeat(40_000), { maxTokens: 100 });
    expect(result.truncated).toBe(true);
    expect(result.omittedTokens).toBeGreaterThan(0);
    expect(result.omittedLines).toBeGreaterThan(0);
  });

  it('does not truncate when maxTokens is 0', async () => {
    const result = await limitToolOutput('z'.repeat(40_000), { maxTokens: 0 });
    expect(result.content).toBe('z'.repeat(40_000));
    expect(result.truncated).toBe(false);
  });
});

describe('Agent — tool output truncation', () => {
  it('bounds a huge tool result in both the event and the history message', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_big', name: 'big', arguments: {} }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [BigOutputTool],
      systemPrompt: 'x',
      maxToolOutputTokens: 500,
    });

    const events = await collect(agent);
    const toolResult = events.find(
      (e): e is { type: 'tool_result'; output: string } =>
        (e as { type: string }).type === 'tool_result',
    );
    expect(toolResult).toBeDefined();
    expect(toolResult.output).toContain('truncated');
    expect(toolResult.output.length).toBeLessThan(5_000);

    // The tool message the model actually sees is bounded too.
    const toolMessage = provider.lastRequest?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('truncated');
    expect(toolMessage?.content.length).toBeLessThan(5_000);
  });
});
