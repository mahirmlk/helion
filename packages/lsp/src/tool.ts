// Built-in agent tools backed by LSP: diagnostics, definition, references.
// These surface compiler diagnostics and semantic information to the agent
// instead of relying purely on text search.

import path from 'node:path';
import type { Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import type { LspManager } from './manager.js';
import { formatDiagnostic, formatLocation } from './protocol.js';

const resolveWithin = (cwd: string, file: string): string => path.resolve(cwd, file);

export type LspToolOptions = {
  manager: LspManager;
};

export function createDiagnosticsTool(opts: LspToolOptions): Tool {
  return {
    name: 'lsp_diagnostics',
    description:
      'Return compiler/language-server diagnostics (errors, warnings) for a file. Pass a relative file path. Returns an empty list when the file or language server is unavailable.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the file to check' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    tags: ['lsp', 'read'],
    execute: async (args, ctx) => {
      const { path: file } = args as { path?: unknown };
      if (typeof file !== 'string' || file.trim() === '') {
        return errorResult('Error: lsp_diagnostics requires a path');
      }
      if (!opts.manager.enabled) return textResult('LSP disabled');
      const abs = resolveWithin(ctx.cwd, file);
      try {
        const diags = await opts.manager.diagnostics(abs);
        if (diags.length === 0) return textResult('No diagnostics.');
        return textResult(diags.map((d) => `${file}: ${formatDiagnostic(d)}`).join('\n'));
      } catch (err) {
        return errorResult(
          `Error running language server: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}

export function createDefinitionTool(opts: LspToolOptions): Tool {
  return {
    name: 'lsp_definition',
    description:
      'Find the definition location of a symbol at a given line/character in a file. Returns file:line:column locations.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the file' },
        line: { type: 'integer', minimum: 1, description: '1-based line number' },
        character: { type: 'integer', minimum: 1, description: '1-based character column' },
      },
      required: ['path', 'line', 'character'],
      additionalProperties: false,
    },
    tags: ['lsp', 'read'],
    execute: async (args, ctx) => {
      const {
        path: file,
        line,
        character,
      } = args as {
        path?: unknown;
        line?: unknown;
        character?: unknown;
      };
      if (typeof file !== 'string' || file.trim() === '')
        return errorResult('Error: lsp_definition requires a path');
      if (typeof line !== 'number' || typeof character !== 'number') {
        return errorResult('Error: lsp_definition requires numeric line and character');
      }
      if (!opts.manager.enabled) return textResult('LSP disabled');
      const abs = resolveWithin(ctx.cwd, file);
      try {
        const locs = await opts.manager.definition(abs, {
          line: line - 1,
          character: character - 1,
        });
        if (locs.length === 0) return textResult('No definition found.');
        return textResult(locs.map((l) => formatLocation(l)).join('\n'));
      } catch (err) {
        return errorResult(
          `Error running language server: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}

export function createReferencesTool(opts: LspToolOptions): Tool {
  return {
    name: 'lsp_references',
    description:
      'Find all references to a symbol at a given line/character in a file. Returns file:line:column locations.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the file' },
        line: { type: 'integer', minimum: 1, description: '1-based line number' },
        character: { type: 'integer', minimum: 1, description: '1-based character column' },
      },
      required: ['path', 'line', 'character'],
      additionalProperties: false,
    },
    tags: ['lsp', 'read'],
    execute: async (args, ctx) => {
      const {
        path: file,
        line,
        character,
      } = args as {
        path?: unknown;
        line?: unknown;
        character?: unknown;
      };
      if (typeof file !== 'string' || file.trim() === '')
        return errorResult('Error: lsp_references requires a path');
      if (typeof line !== 'number' || typeof character !== 'number') {
        return errorResult('Error: lsp_references requires numeric line and character');
      }
      if (!opts.manager.enabled) return textResult('LSP disabled');
      const abs = resolveWithin(ctx.cwd, file);
      try {
        const locs = await opts.manager.references(abs, {
          line: line - 1,
          character: character - 1,
        });
        if (locs.length === 0) return textResult('No references found.');
        return textResult(locs.map((l) => formatLocation(l)).join('\n'));
      } catch (err) {
        return errorResult(
          `Error running language server: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}

export function createLspTools(opts: LspToolOptions): Tool[] {
  return [createDiagnosticsTool(opts), createDefinitionTool(opts), createReferencesTool(opts)];
}
