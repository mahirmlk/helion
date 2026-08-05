import { describe, expect, it } from 'vitest';
import { createReachTools } from '../src/index.js';
import {
  createGithubRepoTool,
  createGithubSearchTool,
  createRedditSearchTool,
  createTwitterReadTool,
  createTwitterSearchTool,
} from '../src/social.js';
import { createWebReadTool } from '../src/web-read.js';

describe('reach tools', () => {
  it('createReachTools returns all 6 tools', () => {
    const tools = createReachTools();
    expect(tools.length).toBe(6);
    const names = tools.map((t) => t.name);
    expect(names).toContain('web_read');
    expect(names).toContain('github_repo');
    expect(names).toContain('github_search');
    expect(names).toContain('twitter_read');
    expect(names).toContain('twitter_search');
    expect(names).toContain('reddit_search');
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
