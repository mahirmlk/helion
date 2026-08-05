import { exec } from '@helion/shell';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

export type RepoContextServerOptions = {
  repoPath: string;
  name?: string;
  version?: string;
};

export type GitLogEntry = {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  date: string;
  subject: string;
};

export function createRepoContextServer(options: RepoContextServerOptions): McpServer {
  const repo = options.repoPath;
  const server = new McpServer(
    {
      name: options.name ?? 'helion-mcp-repo-context',
      version: options.version ?? '0.1.0',
    },
    { capabilities: { tools: {} } },
  );

  async function git(line: string, cwd: string = repo): Promise<string> {
    const res = await exec(`git ${line}`, { cwd, timeoutMs: 15_000 });
    if (res.exitCode !== 0) {
      throw new Error(`git ${line} failed: ${res.stderr || `exit ${res.exitCode}`}`);
    }
    return res.stdout;
  }

  server.tool(
    'git_log',
    'Show the most recent commits in the repository.',
    {
      count: z.number().int().min(1).max(500).default(20).describe('How many commits to show'),
    },
    async ({ count }) => {
      const fmt = '%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s';
      const out = await git(`log -n ${count} --pretty=format:${fmt}`);
      const entries: GitLogEntry[] = [];
      for (const line of out.split('\n').filter((l) => l.length > 0)) {
        const [hash, shortHash, author, email, date, subject] = line.split('\x1f');
        if (!hash) continue;
        entries.push({
          hash,
          shortHash: shortHash ?? '',
          author: author ?? '',
          email: email ?? '',
          date: date ?? '',
          subject: subject ?? '',
        });
      }
      const text = entries
        .map((e) => `${e.shortHash}  ${e.date}  ${e.author}  ${e.subject}`)
        .join('\n');
      return { content: [{ type: 'text' as const, text: text || '(no commits)' }] };
    },
  );

  server.tool(
    'git_diff',
    'Show a unified diff. If a path is provided, restricts the diff to that path.',
    {
      path: z.string().optional().describe('Optional path to restrict the diff to'),
      staged: z.boolean().default(false).describe('If true, show staged (--cached) changes'),
    },
    async ({ path: relPath, staged }) => {
      const args: string[] = ['diff'];
      if (staged) args.push('--cached');
      if (relPath) args.push(`-- ${relPath}`);
      const out = await git(args.join(' '));
      return { content: [{ type: 'text' as const, text: out || '(no changes)' }] };
    },
  );

  server.tool(
    'git_blame',
    'Show the git blame for a file (line-by-line annotations).',
    {
      path: z.string().describe('File path relative to the repo root'),
    },
    async ({ path: relPath }) => {
      const out = await git(`blame --line-porcelain ${relPath}`);
      const lines = out.split('\n');
      const annotations: string[] = [];
      let lastCommit = '';
      for (const line of lines) {
        if (/^[0-9a-f]{40}\s\d+\s\d+/.test(line)) {
          lastCommit = line.split(' ')[0]?.slice(0, 8) ?? '';
          annotations.push(lastCommit);
        } else if (line.startsWith('\t')) {
          annotations[annotations.length - 1] =
            `${annotations[annotations.length - 1] ?? ''}  ${line.slice(1)}`;
        }
      }
      return { content: [{ type: 'text' as const, text: annotations.join('\n') || '(empty)' }] };
    },
  );

  server.tool(
    'git_branches',
    'List local branches with their upstream tracking branch (if any).',
    {},
    async () => {
      const out = await git(
        `for-each-ref --format='%(refname:short) %(upstream:short)' refs/heads/`,
      );
      const lines = out
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => {
          const [name, upstream] = l.split(' ');
          return upstream ? `${name} -> ${upstream}` : `${name} (local)`;
        });
      return { content: [{ type: 'text' as const, text: lines.join('\n') || '(no branches)' }] };
    },
  );

  server.tool(
    'git_tags',
    'List tags sorted by most recent first.',
    {
      count: z.number().int().min(1).max(200).default(20).describe('How many tags to show'),
    },
    async ({ count }) => {
      const out = await git(
        `tag --sort=-creatordate --format='%(refname:short) %(creatordate:iso) %(subject)' -n ${count}`,
      );
      return { content: [{ type: 'text' as const, text: out || '(no tags)' }] };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const repo = process.argv[2] ?? process.cwd();
  const server = createRepoContextServer({ repoPath: repo });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv[1]?.endsWith('index.ts')) {
  void main();
}
