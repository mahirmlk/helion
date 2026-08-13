import type { Tool } from '@helion/agent-core';
import { textResult } from '@helion/agent-core';

export const EchoTool: Tool = {
  name: 'echo',
  description: 'Echoes back the message it was given. Useful for testing.',
  parameters: {
    type: 'object',
    properties: {
      message: {
        type: 'string',
        description: 'The message to echo',
      },
    },
    required: ['message'],
  },
  execute: async (args: unknown) => {
    const { message } = args as { message: string };
    return textResult(`echo: ${message}`);
  },
};

export const NoArgsTool: Tool = {
  name: 'no_args',
  description: 'Takes no arguments and returns a constant string.',
  parameters: {
    type: 'object',
    properties: {},
  },
  execute: async (_args: unknown) => textResult('constant result'),
};
