import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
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
    selector: {
      type: 'string',
      description:
        'CSS selector to limit extraction to one region of the page (e.g. "article", "#main", ".post-body"). Optional; if omitted the whole article is extracted.',
    },
  },
  required: ['url'],
  additionalProperties: false,
};

function hasControlChar(value: string): boolean {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function buildWebReadArgs(
  url: string,
  options: { format?: string; selector?: string },
): string[] {
  const args: string[] = ['-sL', '--max-time', '25'];
  if (options.format === 'text') args.push('-H', `X-Return-Format: ${options.format}`);
  if (options.selector) {
    if (options.selector.length > 200 || hasControlChar(options.selector)) {
      throw new Error(`invalid selector: ${JSON.stringify(options.selector)}`);
    }
    args.push('-H', `X-Target-Selector: ${options.selector}`);
  }
  args.push(`https://r.jina.ai/${url}`);
  return args;
}

export function createWebReadTool(): Tool {
  return {
    name: 'web_read',
    description:
      'Read any web page and extract its content as clean text or markdown. Uses Jina Reader for clean extraction. Works on articles, documentation, blogs, and any public URL. Set "selector" to target a specific region of the page (CSS selector).',
    parameters: WebReadParameters,
    tags: ['network', 'read-only'],
    execute: async (args) => {
      const {
        url,
        format = 'markdown',
        selector,
      } = args as {
        url: string;
        format?: string;
        selector?: string;
      };
      validateUrl(url);
      const curlArgs = buildWebReadArgs(
        url,
        selector === undefined ? { format } : { format, selector },
      );
      const result = await runArray('curl', curlArgs, {
        cwd: process.cwd(),
        timeoutMs: 30_000,
        maxOutputBytes: 500_000,
      });
      if (result.exitCode !== 0) {
        return errorResult(`[error] Failed to read URL: ${result.stderr}`);
      }
      return textResult(result.stdout || '[empty response]');
    },
  };
}
