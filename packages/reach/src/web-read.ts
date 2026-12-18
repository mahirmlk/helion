import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import {
  type FetchLike,
  type PinnedFetchOptions,
  guardedFetch,
  pinnedFetch,
} from '@helion/security';
import { validateUrl } from './run.js';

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

export function createWebReadTool(
  deps: { fetchImpl?: FetchLike; resolve?: PinnedFetchOptions['resolve'] } = {},
): Tool {
  const fetchPage = guardedFetch({
    fetchImpl:
      deps.fetchImpl ??
      pinnedFetch({
        maxResponseBytes: 500_000,
        ...(deps.resolve ? { resolve: deps.resolve } : {}),
      }),
  });
  return {
    name: 'web_read',
    description:
      'Read any web page and extract its content as clean text or markdown. Uses Jina Reader for clean extraction. Works on articles, documentation, blogs, and any public URL. Set "selector" to target a specific region of the page (CSS selector).',
    parameters: WebReadParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const {
        url,
        format = 'markdown',
        selector,
      } = args as {
        url: string;
        format?: string;
        selector?: string;
      };
      try {
        validateUrl(url);
      } catch (error) {
        return errorResult(
          `[error] Invalid URL: ${error instanceof Error ? error.message : String(error)}`,
          'E_INVALID_ARGUMENTS',
        );
      }
      const headers = new Headers();
      if (format === 'text') headers.set('X-Return-Format', 'text');
      if (selector !== undefined) {
        if (selector.length > 200 || hasControlChar(selector)) {
          return errorResult(
            `invalid selector: ${JSON.stringify(selector)}`,
            'E_INVALID_ARGUMENTS',
          );
        }
        headers.set('X-Target-Selector', selector);
      }
      try {
        const signal = AbortSignal.any([toolCtx.abortSignal, AbortSignal.timeout(30_000)]);
        const response = await fetchPage(`https://r.jina.ai/${url}`, {
          headers,
          signal,
        });
        if (!response.ok) {
          return errorResult(
            `[error] Failed to read URL: HTTP ${response.status}`,
            'E_NETWORK_FETCH',
          );
        }
        const body = await response.text();
        return textResult(body || '[empty response]');
      } catch (error) {
        if (toolCtx.abortSignal.aborted) {
          throw new Error('aborted: web_read was cancelled');
        }
        return errorResult(
          `[error] Failed to read URL: ${error instanceof Error ? error.message : String(error)}`,
          'E_NETWORK_FETCH',
        );
      }
    },
  };
}
