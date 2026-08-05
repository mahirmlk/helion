// Maps file extensions to language server launch commands.
// Commands are resolved on demand; a server that is not installed on the host
// reports a clear error instead of crashing.

export type ServerCommand = {
  command: string;
  args?: string[];
  languageId: string;
  env?: Record<string, string>;
};

export type ServerRegistry = {
  lookup(file: string): ServerCommand | null;
  register(extensions: string[], server: ServerCommand): void;
};

const DEFAULT_EXTENSIONS: Record<string, ServerCommand> = {
  '.ts': { command: 'typescript-language-server', args: ['--stdio'], languageId: 'typescript' },
  '.tsx': {
    command: 'typescript-language-server',
    args: ['--stdio'],
    languageId: 'typescriptreact',
  },
  '.js': { command: 'typescript-language-server', args: ['--stdio'], languageId: 'javascript' },
  '.jsx': {
    command: 'typescript-language-server',
    args: ['--stdio'],
    languageId: 'javascriptreact',
  },
  '.rs': { command: 'rust-analyzer', languageId: 'rust' },
  '.go': { command: 'gopls', languageId: 'go' },
  '.py': { command: 'pylsp', languageId: 'python' },
  '.pyi': { command: 'pylsp', languageId: 'python' },
  '.c': { command: 'clangd', languageId: 'c' },
  '.h': { command: 'clangd', languageId: 'c' },
  '.cpp': { command: 'clangd', languageId: 'cpp' },
  '.hpp': { command: 'clangd', languageId: 'cpp' },
  '.zig': { command: 'zls', languageId: 'zig' },
  '.json': { command: 'vscode-json-languageserver', args: ['--stdio'], languageId: 'json' },
};

export class DefaultServerRegistry implements ServerRegistry {
  private readonly map = new Map<string, ServerCommand>(Object.entries(DEFAULT_EXTENSIONS));

  lookup(file: string): ServerCommand | null {
    const lower = file.toLowerCase();
    for (const [ext, server] of this.map) {
      if (lower.endsWith(ext)) return server;
    }
    return null;
  }

  register(extensions: string[], server: ServerCommand): void {
    for (const ext of extensions) this.map.set(ext.toLowerCase(), server);
  }
}
