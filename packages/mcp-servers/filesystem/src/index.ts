import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { FileStore, isWithin, resolveReal } from '@helion/fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

export type FilesystemServerOptions = {
  root: string;
  name?: string;
  version?: string;
};

export function createFilesystemServer(options: FilesystemServerOptions): McpServer {
  const root = fsp.realpath(path.resolve(options.root));
  const fileStore = root.then((canonicalRoot) => FileStore.create(canonicalRoot));
  const server = new McpServer(
    {
      name: options.name ?? 'helion-mcp-filesystem',
      version: options.version ?? '0.1.0',
    },
    { capabilities: { tools: {} } },
  );

  const jail = async (input: string): Promise<{ absolute: string; relative: string }> => {
    const canonicalRoot = await root;
    const absolute = await resolveReal(input, canonicalRoot);
    const relative = path.relative(canonicalRoot, absolute);
    return { absolute, relative: relative || '.' };
  };

  server.tool(
    'read_file',
    'Read the contents of a file as UTF-8 text.',
    {
      path: z.string().describe('Path relative to the server root'),
    },
    async ({ path: rel }) => {
      const { relative } = await jail(rel);
      const text = await (await fileStore).read(relative);
      return { content: [{ type: 'text' as const, text }] };
    },
  );

  server.tool(
    'write_file',
    'Write UTF-8 text to a file (overwrites if it exists).',
    {
      path: z.string().describe('Path relative to the server root'),
      content: z.string().describe('Text to write'),
    },
    async ({ path: rel, content }) => {
      const { relative } = await jail(rel);
      await (await fileStore).write(relative, content);
      return {
        content: [{ type: 'text' as const, text: `wrote ${content.length} bytes to ${rel}` }],
      };
    },
  );

  server.tool(
    'list_directory',
    'List entries in a directory. Returns one line per entry with a trailing "/" for directories.',
    {
      path: z.string().default('.').describe('Path relative to the server root (default ".")'),
    },
    async ({ path: rel }) => {
      const { absolute: abs } = await jail(rel);
      const entries = await fsp.readdir(abs, { withFileTypes: true });
      const lines = entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
      return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
    },
  );

  server.tool(
    'stat',
    'Get size and modification time of a file or directory.',
    {
      path: z.string().describe('Path relative to the server root'),
    },
    async ({ path: rel }) => {
      const { absolute: abs } = await jail(rel);
      const st = await fsp.stat(abs);
      const text = [
        `path: ${rel}`,
        `size: ${st.size}`,
        `isDirectory: ${st.isDirectory()}`,
        `modified: ${st.mtime.toISOString()}`,
      ].join('\n');
      return { content: [{ type: 'text' as const, text }] };
    },
  );

  server.tool(
    'search_files',
    'Recursively search a directory for files whose name contains a substring.',
    {
      path: z.string().default('.').describe('Directory to search (default ".")'),
      substring: z.string().describe('Substring to look for in file names'),
    },
    async ({ path: rel, substring }) => {
      const { absolute: abs } = await jail(rel);
      const canonicalRoot = await root;
      const matches: string[] = [];
      const stack = [abs];
      while (stack.length > 0) {
        const dir = stack.pop()!;
        let entries: import('node:fs').Dirent[];
        try {
          entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const e of entries) {
          const child = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (
              isWithin(child, canonicalRoot) &&
              !child.includes(`${path.sep}node_modules${path.sep}`) &&
              !child.includes(`${path.sep}.git${path.sep}`)
            ) {
              stack.push(child);
            }
          } else if (e.name.includes(substring)) {
            matches.push(path.relative(canonicalRoot, child));
          }
        }
      }
      return {
        content: [
          { type: 'text' as const, text: matches.slice(0, 100).join('\n') || '(no matches)' },
        ],
      };
    },
  );

  server.tool(
    'delete_file',
    'Delete a file. Refuses to delete directories.',
    {
      path: z.string().describe('Path relative to the server root'),
    },
    async ({ path: rel }) => {
      const { absolute: abs } = await jail(rel);
      const st = await fsp.stat(abs);
      if (st.isDirectory()) {
        throw new Error(
          `refusing to delete directory: ${rel} (use search_files + write_file instead)`,
        );
      }
      await fsp.unlink(abs);
      return { content: [{ type: 'text' as const, text: `deleted ${rel}` }] };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const root = process.argv[2] ?? process.cwd();
  const server = createFilesystemServer({ root });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv[1]?.endsWith('index.ts')) {
  void main();
}
