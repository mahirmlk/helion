import type { Tool } from '../../src/types.js';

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
  execute: async (args) => {
    const { message } = args as { message: string };
    return `echo: ${message}`;
  },
};

export const FailingTool: Tool = {
  name: 'fail',
  description: 'Always throws an error. Useful for testing error handling.',
  parameters: {
    type: 'object',
    properties: {
      reason: { type: 'string' },
    },
  },
  execute: async () => {
    throw new Error('intentional failure');
  },
};
