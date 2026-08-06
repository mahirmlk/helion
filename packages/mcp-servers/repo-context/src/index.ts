import { spawn } from 'node:child_process';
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

// Defense-in-depth for model-supplied paths. `..`, whitespace, and shell
// metacharacters are rejected even though argv-spawn already makes injection
// impossible — it keeps pathspecs sensible and surfaces abuses early.
const SAFE_REPO_PATH = /^[A-Za-z0-9_][A-Za-z0-9_./+\-]*$/;

export function validateRepoPath(p: string): void {
  if (!SAFE_REPO_PATH.test(p) || p.includes('..')) {
    throw new Error(`invalid path: ${JSON.stringify(p)}`);
  }
}

export function createRepoContextServer(options: RepoContextServerOptions): McpServer {
  const repo = options.repoPath;
  const server = new McpServer(
    {
      name: options.name ?? 'helion-mcp-repo-context',
      version: options.version ?? '0.1.0',
    },
    { capabilities: { tools: {} } },
  );

  // Run git with an argv array and `shell: false` — NO model input is ever
  // interpolated into a shell command string (prevents command injection).
  function runGit(args: string[], cwd: string = repo): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const child = spawn('git', args, { cwd, shell: false, windowsHide: true });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (d: Buffer) => out.push(d));
      child.stderr.on('data', (d: Buffer) => err.push(d));
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {}
      }, 15_000);
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`git spawn error: ${e.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const stdout = Buffer.concat(out).toString('utf8');
        const stderr = Buffer.concat(err).toString('utf8');
        if (code !== 0) {
          reject(new Error(`git ${args.join(' ')} failed: ${stderr || `exit ${code}`}`));
        } else {
          resolve(stdout);
        }
      });
    });
  }

  server.tool(
    'git_log',
    'Show the most recent commits in the repository.',
    {
      count: z.number().int().min(1).max(500).default(20).describe('How many commits to show'),
    },
    async ({ count }) => {
      const fmt = '%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s';
      const out = await runGit(['log', '-n', String(count), `--pretty=format:${fmt}`]);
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
      if (relPath) validateRepoPath(relPath);
      const args: string[] = ['diff'];
      if (staged) args.push('--cached');
      if (relPath) {
        args.push('--');
        args.push(relPath);
      }
      const out = await runGit(args);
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
      validateRepoPath(relPath);
      const out = await runGit(['blame', '--line-porcelain', relPath]);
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
      const out = await runGit([
        'for-each-ref',
        '--format=%(refname:short) %(upstream:short)',
        'refs/heads/',
      ]);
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
      const out = await runGit([
        'tag',
        '--sort=-creatordate',
        '--format=%(refname:short) %(creatordate:iso) %(subject)',
        '-n',
        String(count),
      ]);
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
