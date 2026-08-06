import type { JSONSchema, Tool } from '@helion/agent-core';
import { runArray, validateUrl } from './run.js';

export const WebReadParameters: JSONSchema = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'The URL to read' },
    format: {
      type: 'string',
      enum: ['text', 'markdown'],
      default: 'markdown',
      description: 'Output format',
    },
  },
  required: ['url'],
  additionalProperties: false,
};

export function createWebReadTool(): Tool {
  return {
    name: 'web_read',
    description:
      'Read any web page and extract its content as clean text or markdown. Uses Jina Reader for clean extraction. Works on articles, documentation, blogs, and any public URL.',
    parameters: WebReadParameters,
    tags: ['network', 'read-only'],
    execute: async (args) => {
      const { url, format = 'markdown' } = args as {
        url: string;
        format?: string;
      };
      validateUrl(url);
      const jinaUrl = format === 'text' ? `https://r.jina.ai/${url}` : `https://r.jina.ai/${url}`;
      const result = await runArray('curl', ['-sL', '--max-time', '25', jinaUrl], {
        cwd: process.cwd(),
        timeoutMs: 30_000,
        maxOutputBytes: 500_000,
      });
      if (result.exitCode !== 0) {
        return `[error] Failed to read URL: ${result.stderr}`;
      }
      return result.stdout || '[empty response]';
    },
  };
}
