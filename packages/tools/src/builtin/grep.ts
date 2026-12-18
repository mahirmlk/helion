import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { isSensitivePath } from '@helion/security';
import { assertNotAborted, authorizeEffect, isAborted } from '../grounding.js';
import { globToRegex } from './glob-utils.js';

export const GrepToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    pattern: {
      type: 'string',
      maxLength: 512,
      description: 'Regex pattern to search for (linear-time constructs only; max 512 chars)',
    },
    path: { type: 'string', description: 'Directory to search (default: project root)' },
    include: {
      type: 'string',
      maxLength: 256,
      description: 'Glob filter for filenames, e.g. "*.ts"',
    },
    context: { type: 'integer', default: 0, description: 'Lines of context around each match' },
  },
  required: ['pattern'],
  additionalProperties: false,
};

const MAX_PATTERN_LENGTH = 512;

// Reject patterns whose parse admits catastrophic backtracking (ReDoS): a
// group that is quantified again while it itself contains a quantifier, e.g.
// `(a+)+`, `(a*)*`, `(\w+\s*)+`. These would hang the single-threaded agent
// loop with no cancellation. Runs in linear time over the pattern string.
function hasNestedQuantifier(pattern: string): boolean {
  // Stack of open groups; top entry records whether that group already
  // contains a quantifier applied to an atom.
  const frames: boolean[] = [];
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i] as string;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      // Skip the whole character class — `*`/`+`/`{` inside are literals.
      i++;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === '(') {
      frames.push(false);
      i++;
      continue;
    }
    if (ch === ')') {
      const inner = frames.pop() ?? false;
      const next = pattern[i + 1];
      if (next === '+' || next === '*' || next === '{' || next === '?') {
        if (inner) return true;
        if (frames.length > 0) frames[frames.length - 1] = true;
      }
      i++;
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '{' || ch === '?') {
      if (frames.length > 0) frames[frames.length - 1] = true;
      i++;
      continue;
    }
    i++;
  }
  return false;
}

function assertSafePattern(pattern: string): void {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new Error(
      `Pattern exceeds ${MAX_PATTERN_LENGTH} characters; shorten it or split into multiple greps.`,
    );
  }
  if (hasNestedQuantifier(pattern)) {
    throw new Error(
      'Pattern uses nested quantifiers (e.g. `(a+)+`) which can cause catastrophic backtracking; use a simpler pattern.',
    );
  }
}

export function createGrepTool(fs: FileStore): Tool {
  return {
    name: 'grep',
    description:
      'Search file contents with a regex. Returns matches with file:line:content format.',
    parameters: GrepToolParameters,
    tags: ['read-only'],
    authorizeEffectAtExecution: true,
    execute: async (args, toolCtx) => {
      assertNotAborted(toolCtx);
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
      const authorized = await authorizeEffect(
        toolCtx,
        (action) =>
          action.kind === 'file_read' &&
          action.tool === 'grep' &&
          action.path === (dirArg ?? 'grep'),
        args,
      );
      if (!authorized)
        return errorResult(
          'authorization expired or was revoked before the search',
          'E_PERMISSION_REVOKED',
        );
      assertSafePattern(pattern);
      const re = new RegExp(pattern, 'm');
      const ctx = context ?? 0;
      const all = await fs.list(dirArg ?? '.');
      const includeRe = include ? globToRegex(include) : null;
      const matches: string[] = [];

      for (const entry of all) {
        if (isAborted(toolCtx)) throw new Error('aborted: the run was cancelled during grep');
        if (!entry.isFile || isSensitivePath(entry.path)) continue;
        if (includeRe && !includeRe.test(entry.path)) continue;
        // Read through the store's jailed path: a lexical resolve plus a raw
        // readFile would reach a symlinked file the jail excludes.
        let text: string;
        try {
          text = await fs.read(entry.path);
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
      if (matches.length === 0) return textResult('(no matches)');
      const truncated = matches.length > 200;
      const out = matches.slice(0, 200).join('\n');
      return textResult(
        truncated ? `${out}\n... [truncated, ${matches.length - 200} more matches]` : out,
      );
    },
  };
}
