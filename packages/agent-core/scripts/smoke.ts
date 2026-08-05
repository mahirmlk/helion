#!/usr/bin/env node
import { Agent } from '../src/agent.js';
import { AutoApprovePermissionEngine } from '../src/permissions.js';
import type { Tool } from '../src/types.js';
import { NullProvider } from '../test/fixtures/null-provider.js';

const echoTool: Tool = {
  name: 'echo',
  description: 'Echoes the message back. Useful for testing the loop.',
  parameters: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
  },
  execute: async (args) => {
    const { message } = args as { message: string };
    return `echo: ${message}`;
  },
};

async function main(): Promise<void> {
  const provider = new NullProvider({
    scripts: [
      {
        toolCalls: [{ id: 'tc_smoke_1', name: 'echo', arguments: { message: 'hello helion' } }],
        finishReason: 'tool_use',
      },
      { textDeltas: ['Tool call completed successfully.'], finishReason: 'stop' },
    ],
  });

  const agent = new Agent({
    provider,
    tools: [echoTool],
    systemPrompt: 'You are a Helion smoke-test assistant. Use the echo tool when asked.',
    permissions: new AutoApprovePermissionEngine(),
  });

  console.warn('[smoke] starting agent.run() with user message: "please echo hello helion"');
  for await (const event of agent.run([{ role: 'user', content: 'please echo hello helion' }])) {
    console.warn('[smoke] event:', JSON.stringify(event));
  }
  console.warn('[smoke] done. provider.callCount =', provider.callCount);
}

await main();
