import { type ToolContext, stringifyToolResult } from '@helion/agent-core';
import type { FetchLike } from '@helion/security';
import { describe, expect, it } from 'vitest';
import { createReachTools } from '../src/index.js';
import {
  createGithubRepoTool,
  createGithubSearchTool,
  createRedditSearchTool,
  createTwitterReadTool,
  createTwitterSearchTool,
} from '../src/social.js';
import { buildWebReadArgs, createWebReadTool } from '../src/web-read.js';

describe('reach tools', () => {
  it('createReachTools exposes only guarded web reading', () => {
    const tools = createReachTools();
    expect(tools.map((t) => t.name)).toEqual(['web_read']);
  });

  it('each tool has required fields', () => {
    const tools = createReachTools();
    for (const tool of tools) {
      expect(tool.name).toBeTruthy();
      expect(tool.description).toBeTruthy();
      expect(tool.parameters).toBeTruthy();
      expect(tool.parameters.type).toBe('object');
      expect(tool.parameters.required).toBeDefined();
      expect(typeof tool.execute).toBe('function');
    }
  });

  it('web_read has correct parameters', () => {
    const tool = createWebReadTool();
    expect(tool.parameters.required).toContain('url');
    expect(tool.parameters.properties).toHaveProperty('url');
    expect(tool.parameters.properties).toHaveProperty('selector');
  });

  it('buildWebReadArgs adds a target-selector header when selector is set', () => {
    const args = buildWebReadArgs('https://example.com/doc', { selector: '#main' });
    expect(args.indexOf('X-Target-Selector: #main')).toBeGreaterThanOrEqual(0);
  });

  it('buildWebReadArgs sends return-format header for text', () => {
    const args = buildWebReadArgs('https://example.com/doc', { format: 'text' });
    expect(args).toContain('X-Return-Format: text');
  });

  it('buildWebReadArgs omits selector header when not provided', () => {
    const args = buildWebReadArgs('https://example.com/doc', {});
    expect(args).toContain('https://r.jina.ai/https://example.com/doc');
    expect(args.filter((a) => a.startsWith('X-'))).toHaveLength(0);
  });

  it('buildWebReadArgs rejects selectors with control characters', () => {
    expect(() => buildWebReadArgs('https://example.com/doc', { selector: 'main\nheader' })).toThrow(
      /invalid selector/,
    );
  });

  it('buildWebReadArgs rejects overlong selectors', () => {
    expect(() =>
      buildWebReadArgs('https://example.com/doc', { selector: 'a'.repeat(201) }),
    ).toThrow(/invalid selector/);
  });

  it('web_read pins the Reader connection and preserves extraction headers', async () => {
    let requestedUrl = '';
    let requestedHeaders = new Headers();
    const fetchImpl: FetchLike = async (input, init) => {
      requestedUrl = typeof input === 'string' ? input : input.toString();
      requestedHeaders = new Headers(init?.headers);
      return new Response('reader result');
    };
    const tool = createWebReadTool({ fetchImpl });
    const ctx: ToolContext = {
      cwd: process.cwd(),
      env: {},
      abortSignal: new AbortController().signal,
      permissions: { check: async () => 'allow' },
    };
    const result = await tool.execute(
      { url: 'https://example.com/doc?part=1', format: 'text', selector: '#main' },
      ctx,
    );
    expect(stringifyToolResult(result)).toBe('reader result');
    expect(requestedUrl).toBe('https://r.jina.ai/https://example.com/doc?part=1');
    expect(requestedHeaders.get('x-return-format')).toBe('text');
    expect(requestedHeaders.get('x-target-selector')).toBe('#main');
  });

  it('web_read rejects a private DNS answer before connecting', async () => {
    const tool = createWebReadTool({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    const ctx: ToolContext = {
      cwd: process.cwd(),
      env: {},
      abortSignal: new AbortController().signal,
      permissions: { check: async () => 'allow' },
    };
    const result = await tool.execute({ url: 'https://example.com/doc' }, ctx);
    expect(stringifyToolResult(result)).toContain('DNS target for r.jina.ai is not allowed');
  });

  it('web_read refuses redirects to private destinations', async () => {
    let requests = 0;
    const fetchImpl: FetchLike = async () => {
      requests += 1;
      return new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/internal' },
      });
    };
    const tool = createWebReadTool({ fetchImpl });
    const ctx: ToolContext = {
      cwd: process.cwd(),
      env: {},
      abortSignal: new AbortController().signal,
      permissions: { check: async () => 'allow' },
    };
    const result = await tool.execute({ url: 'https://example.com/doc' }, ctx);
    expect(stringifyToolResult(result)).toContain('redirect target is not allowed');
    expect(requests).toBe(1);
  });

  it('github_repo has correct parameters', () => {
    const tool = createGithubRepoTool();
    expect(tool.parameters.required).toContain('repo');
    expect(tool.parameters.properties).toHaveProperty('section');
  });

  it('github_search has correct parameters', () => {
    const tool = createGithubSearchTool();
    expect(tool.parameters.required).toContain('query');
    expect(tool.parameters.properties).toHaveProperty('type');
  });

  it('twitter_read has correct parameters', () => {
    const tool = createTwitterReadTool();
    expect(tool.parameters.required).toContain('url');
  });

  it('twitter_search has correct parameters', () => {
    const tool = createTwitterSearchTool();
    expect(tool.parameters.required).toContain('query');
  });

  it('reddit_search has correct parameters', () => {
    const tool = createRedditSearchTool();
    expect(tool.parameters.required).toContain('query');
    expect(tool.parameters.properties).toHaveProperty('subreddit');
  });

  it('all tools have network tag', () => {
    const tools = createReachTools();
    for (const tool of tools) {
      expect(tool.tags).toContain('network');
      expect(tool.tags).toContain('read-only');
    }
  });
});
