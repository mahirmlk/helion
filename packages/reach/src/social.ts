import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import { clampLimit, runArray, validateRepo, validateUrl } from './run.js';

export const GithubRepoParameters: JSONSchema = {
  type: 'object',
  properties: {
    repo: {
      type: 'string',
      description: 'Repository in owner/repo format (e.g. facebook/react)',
    },
    section: {
      type: 'string',
      enum: ['info', 'issues', 'prs', 'releases', 'readme'],
      default: 'info',
      description: 'What to fetch',
    },
    limit: { type: 'integer', default: 5, description: 'Max items for lists' },
  },
  required: ['repo'],
  additionalProperties: false,
};

export const GithubSearchParameters: JSONSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Search query' },
    type: {
      type: 'string',
      enum: ['repositories', 'issues', 'code'],
      default: 'repositories',
      description: 'What to search',
    },
    limit: { type: 'integer', default: 5, description: 'Max results' },
  },
  required: ['query'],
  additionalProperties: false,
};

export const TwitterReadParameters: JSONSchema = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'Twitter/X post URL' },
  },
  required: ['url'],
  additionalProperties: false,
};

export const TwitterSearchParameters: JSONSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Search query' },
    limit: { type: 'integer', default: 5, description: 'Max results' },
  },
  required: ['query'],
  additionalProperties: false,
};

export const RedditSearchParameters: JSONSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Search query' },
    subreddit: { type: 'string', description: 'Limit to specific subreddit' },
    limit: { type: 'integer', default: 5, description: 'Max results' },
  },
  required: ['query'],
  additionalProperties: false,
};

export function createGithubRepoTool(): Tool {
  return {
    name: 'github_repo',
    description:
      'Get information about a GitHub repository: overview, issues, PRs, releases, or README. Uses the gh CLI.',
    parameters: GithubRepoParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const {
        repo,
        section = 'info',
        limit = 5,
      } = args as {
        repo: string;
        section?: string;
        limit?: number;
      };
      validateRepo(repo);
      const count = clampLimit(limit, 5, 100);
      let argv: string[];
      switch (section) {
        case 'issues':
          argv = [
            'issue',
            'list',
            '--repo',
            repo,
            '--limit',
            String(count),
            '--json',
            'number,title,state,createdAt',
          ];
          break;
        case 'prs':
          argv = [
            'pr',
            'list',
            '--repo',
            repo,
            '--limit',
            String(count),
            '--json',
            'number,title,state,createdAt',
          ];
          break;
        case 'releases':
          argv = ['release', 'list', '--repo', repo, '--limit', String(count)];
          break;
        case 'readme':
          return textResult(await readReadme(repo, toolCtx.abortSignal));
        default:
          argv = [
            'repo',
            'view',
            repo,
            '--json',
            'name,description,stargazerCount,forkCount,language,licenseInfo,homepageUrl,updatedAt',
          ];
      }
      const result = await runArray('gh', argv, {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 100_000,
        signal: toolCtx.abortSignal,
      });
      if (result.exitCode !== 0) {
        return errorResult(`[error] GitHub API failed: ${result.stderr}`);
      }
      return textResult(result.stdout || '[empty response]');
    },
  };
}

// README body via `gh api` (base64), falling back to `gh repo view`.
async function readReadme(repo: string, signal: AbortSignal): Promise<string> {
  const api = await runArray('gh', ['api', `repos/${repo}/readme`, '--jq', '.content'], {
    cwd: process.cwd(),
    timeoutMs: 15_000,
    maxOutputBytes: 500_000,
    signal,
  });
  if (api.exitCode === 0 && api.stdout.trim()) {
    try {
      return Buffer.from(api.stdout.trim(), 'base64').toString('utf8');
    } catch {
      // fall through to repo view
    }
  }
  const view = await runArray('gh', ['repo', 'view', repo, '--json', 'description'], {
    cwd: process.cwd(),
    timeoutMs: 15_000,
    maxOutputBytes: 50_000,
    signal,
  });
  if (view.exitCode !== 0) return `[error] GitHub API failed: ${view.stderr}`;
  return view.stdout || '[empty response]';
}

export function createGithubSearchTool(): Tool {
  return {
    name: 'github_search',
    description: 'Search GitHub for repositories, issues, or code. Uses the gh CLI.',
    parameters: GithubSearchParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const {
        query,
        type = 'repositories',
        limit = 5,
      } = args as {
        query: string;
        type?: string;
        limit?: number;
      };
      const count = clampLimit(limit, 5, 100);
      const result = await runArray(
        'gh',
        ['search', String(type), query, '--limit', String(count)],
        {
          cwd: process.cwd(),
          timeoutMs: 15_000,
          maxOutputBytes: 50_000,
          signal: toolCtx.abortSignal,
        },
      );
      if (result.exitCode !== 0) {
        return errorResult(`[error] GitHub search failed: ${result.stderr}`);
      }
      return textResult(result.stdout || '[no results]');
    },
  };
}

export function createTwitterReadTool(): Tool {
  return {
    name: 'twitter_read',
    description:
      'Read a Twitter/X post by URL. Requires twitter-cli to be installed (pip install twitter-cli) and browser login.',
    parameters: TwitterReadParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const { url } = args as { url: string };
      validateUrl(url, ['twitter.com', 'x.com', 'www.twitter.com', 'www.x.com']);
      const result = await runArray('twitter', ['tweet', url], {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 50_000,
        signal: toolCtx.abortSignal,
      });
      if (result.exitCode !== 0) {
        return errorResult(
          `[error] Could not read tweet. Make sure twitter-cli is installed: pip install twitter-cli\nAnd browser is logged into x.com.\nError: ${result.stderr}`,
        );
      }
      return textResult(result.stdout || '[empty response]');
    },
  };
}

export function createTwitterSearchTool(): Tool {
  return {
    name: 'twitter_search',
    description:
      'Search Twitter/X for posts. Requires twitter-cli (pip install twitter-cli) and browser login.',
    parameters: TwitterSearchParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const { query, limit = 5 } = args as { query: string; limit?: number };
      const count = clampLimit(limit, 5, 100);
      const result = await runArray('twitter', ['search', query, '--limit', String(count)], {
        cwd: process.cwd(),
        timeoutMs: 20_000,
        maxOutputBytes: 50_000,
        signal: toolCtx.abortSignal,
      });
      if (result.exitCode !== 0) {
        return errorResult(
          `[error] Twitter search failed. Make sure twitter-cli is installed and browser is logged in.\nError: ${result.stderr}`,
        );
      }
      return textResult(result.stdout || '[no results]');
    },
  };
}

export function createRedditSearchTool(): Tool {
  return {
    name: 'reddit_search',
    description:
      'Search Reddit for posts and discussions. Requires OpenCLI or rdt-cli with browser login.',
    parameters: RedditSearchParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const {
        query,
        subreddit,
        limit = 5,
      } = args as {
        query: string;
        subreddit?: string;
        limit?: number;
      };
      const count = clampLimit(limit, 5, 100);
      const rdtArgs = ['search', query];
      if (subreddit) rdtArgs.push('--subreddit', subreddit);
      rdtArgs.push('--limit', String(count));
      let result = await runArray('rdt', rdtArgs, {
        cwd: process.cwd(),
        timeoutMs: 20_000,
        maxOutputBytes: 50_000,
        signal: toolCtx.abortSignal,
      });
      if (result.exitCode !== 0) {
        result = await runArray('opencli', ['reddit', 'search', query, '--limit', String(count)], {
          cwd: process.cwd(),
          timeoutMs: 20_000,
          maxOutputBytes: 50_000,
          signal: toolCtx.abortSignal,
        });
      }
      if (result.exitCode !== 0) {
        return errorResult(
          `[error] Reddit search failed. Install OpenCLI (browser login) or rdt-cli.\nError: ${result.stderr}`,
        );
      }
      return textResult(result.stdout || '[no results]');
    },
  };
}
