import { promises as fsp } from 'node:fs';
import type { JSONSchema, Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';

export const GrepToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    pattern: { type: 'string', description: 'Regex pattern to search for' },
    path: { type: 'string', description: 'Directory to search (default: project root)' },
    include: { type: 'string', description: 'Glob filter for filenames, e.g. "*.ts"' },
    context: { type: 'integer', default: 0, description: 'Lines of context around each match' },
  },
  required: ['pattern'],
  additionalProperties: false,
};

export function createGrepTool(fs: FileStore): Tool {
  return {
    name: 'grep',
    description:
      'Search file contents with a regex. Returns matches with file:line:content format.',
    parameters: GrepToolParameters,
    tags: ['read-only'],
    execute: async (args) => {
      const {
        pattern,
        path: dirArg,
        include,
        context,
      } = args as {
        pattern: string;
        path?: string;
        include?: string;
        context?: number;
      };
      const re = new RegExp(pattern, 'm');
      const ctx = context ?? 0;
      const all = await fs.list(dirArg ?? '.');
      const includeRe = include ? includeToRegex(include) : null;
      const matches: string[] = [];

      for (const entry of all) {
        if (!entry.isFile) continue;
        if (includeRe && !includeRe.test(entry.path)) continue;
        const abs = fs.resolve(entry.path);
        let text: string;
        try {
          text = await fsp.readFile(abs, 'utf8');
        } catch {
          continue;
        }
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (re.test(line)) {
            const start = Math.max(0, i - ctx);
            const end = Math.min(lines.length - 1, i + ctx);
            for (let j = start; j <= end; j++) {
              matches.push(`${entry.path}:${j + 1}:${lines[j] ?? ''}`);
            }
          }
        }
      }
      if (matches.length === 0) return '(no matches)';
      const truncated = matches.length > 200;
      const out = matches.slice(0, 200).join('\n');
      return truncated ? `${out}\n... [truncated, ${matches.length - 200} more matches]` : out;
    },
  };
}

function includeToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^$|[\]\\{}()]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLESTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLESTAR::/g, '.*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}
