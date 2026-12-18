import { describe, expect, it } from 'vitest';
import { validateToolArguments } from '../src/tool-validate.js';
import type { Tool } from '../src/types.js';

describe('validateToolArguments', () => {
  it('enforces Draft 2020-12 tuple validation keywords', () => {
    const tool: Tool = {
      name: 'tuple',
      description: 'tuple validator',
      parameters: {
        type: 'object',
        properties: {
          pair: {
            type: 'array',
            prefixItems: [{ type: 'string' }, { type: 'integer' }],
            minItems: 2,
            maxItems: 2,
          },
        },
        required: ['pair'],
      },
      execute: async () => ({ type: 'text', content: 'ok' }),
    };

    expect(validateToolArguments(tool, { pair: ['name', 7] })).toBeNull();
    expect(validateToolArguments(tool, { pair: ['name', 'seven'] })).not.toBeNull();
  });
});
