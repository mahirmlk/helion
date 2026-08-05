import type { JSONSchema, Tool } from '@helion/agent-core';
import { exec } from '@helion/shell';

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
    execute: async (args) => {
      const {
        repo,
        section = 'info',
        limit = 5,
      } = args as {
        repo: string;
        section?: string;
        limit?: number;
      };
      let cmd: string;
      switch (section) {
        case 'issues':
          cmd = `gh issue list --repo "${repo}" --limit ${limit} --json number,title,state,createdAt`;
          break;
        case 'prs':
          cmd = `gh pr list --repo "${repo}" --limit ${limit} --json number,title,state,createdAt`;
          break;
        case 'releases':
          cmd = `gh release list --repo "${repo}" --limit ${limit}`;
          break;
        case 'readme':
          cmd = `gh api repos/${repo}/readme --jq .content | base64 -d 2>/dev/null || gh repo view "${repo}" --json description`;
          break;
        default:
          cmd = `gh repo view "${repo}" --json name,description,stargazerCount,forkCount,language,licenseInfo,homepageUrl,updatedAt`;
      }
      const result = await exec(cmd, {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 100_000,
      });
      if (result.exitCode !== 0) {
        return `[error] GitHub API failed: ${result.stderr}`;
      }
      return result.stdout || '[empty response]';
    },
  };
}

export function createGithubSearchTool(): Tool {
  return {
    name: 'github_search',
    description: 'Search GitHub for repositories, issues, or code. Uses the gh CLI.',
    parameters: GithubSearchParameters,
    tags: ['network', 'read-only'],
    execute: async (args) => {
      const {
        query,
        type = 'repositories',
        limit = 5,
      } = args as {
        query: string;
        type?: string;
        limit?: number;
      };
      const result = await exec(`gh search ${type} "${query}" --limit ${limit}`, {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 50_000,
      });
      if (result.exitCode !== 0) {
        return `[error] GitHub search failed: ${result.stderr}`;
      }
      return result.stdout || '[no results]';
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
    execute: async (args) => {
      const { url } = args as { url: string };
      const result = await exec(`twitter tweet "${url}"`, {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 50_000,
      });
      if (result.exitCode !== 0) {
        return `[error] Could not read tweet. Make sure twitter-cli is installed: pip install twitter-cli\nAnd browser is logged into x.com.\nError: ${result.stderr}`;
      }
      return result.stdout || '[empty response]';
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
    execute: async (args) => {
      const { query, limit = 5 } = args as { query: string; limit?: number };
      const result = await exec(`twitter search "${query}" --limit ${limit}`, {
        cwd: process.cwd(),
        timeoutMs: 20_000,
        maxOutputBytes: 50_000,
      });
      if (result.exitCode !== 0) {
        return `[error] Twitter search failed. Make sure twitter-cli is installed and browser is logged in.\nError: ${result.stderr}`;
      }
      return result.stdout || '[no results]';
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
    execute: async (args) => {
      const {
        query,
        subreddit,
        limit = 5,
      } = args as {
        query: string;
        subreddit?: string;
        limit?: number;
      };
      const sub = subreddit ? `--subreddit ${subreddit}` : '';
      const result = await exec(
        `rdt search "${query}" ${sub} --limit ${limit} 2>/dev/null || opencli reddit search "${query}" --limit ${limit} 2>/dev/null`,
        { cwd: process.cwd(), timeoutMs: 20_000, maxOutputBytes: 50_000 },
      );
      if (result.exitCode !== 0) {
        return `[error] Reddit search failed. Install OpenCLI (browser login) or rdt-cli.\nError: ${result.stderr}`;
      }
      return result.stdout || '[no results]';
    },
  };
}
