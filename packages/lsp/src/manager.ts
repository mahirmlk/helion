// LspManager: lazily spawns one LspClient per language/root, opens documents
// on demand, caches diagnostics, and exposes semantic queries to tools.

import path from 'node:path';
import { type LspClient, type LspClientOptions, createClient } from './client.js';
import type { Diagnostic, Location, Position } from './protocol.js';
import type { ServerRegistry } from './server-registry.js';

export type LspManagerOptions = {
  cwd: string;
  env?: Readonly<Record<string, string>>;
  registry?: ServerRegistry;
  clientOptions?: Partial<LspClientOptions>;
  spawnClient?: (opts: LspClientOptions) => LspClient;
  enabled?: boolean;
};

export type DocumentOpen = {
  uri: string;
  text: string;
};

export class LspManager {
  private readonly opts: LspManagerOptions;
  private readonly clients = new Map<string, LspClient>();
  private readonly documents = new Map<string, DocumentOpen>();
  private readonly diagnosticsByUri = new Map<string, Diagnostic[]>();

  constructor(opts: LspManagerOptions) {
    this.opts = opts;
  }

  get enabled(): boolean {
    return this.opts.enabled ?? true;
  }

  private keyFor(languageId: string): string {
    return `${this.opts.cwd}::${languageId}`;
  }

  private async clientFor(file: string): Promise<LspClient | null> {
    if (!this.enabled) return null;
    const server = this.opts.registry?.lookup(file);
    if (!server) return null;
    const key = this.keyFor(server.languageId);
    const existing = this.clients.get(key);
    if (existing) return existing;

    const rootUri = pathToUri(this.opts.cwd);
    const clientOptions: LspClientOptions = {
      command: server.command,
      ...(server.args !== undefined ? { args: server.args } : {}),
      cwd: this.opts.cwd,
      ...(this.opts.env !== undefined ? { env: this.opts.env } : {}),
      rootUri,
      ...this.opts.clientOptions,
    };

    const client = this.opts.spawnClient
      ? this.opts.spawnClient(clientOptions)
      : createClient(clientOptions);
    this.clients.set(key, client);
    try {
      await client.initialize();
    } catch (err) {
      this.clients.delete(key);
      throw err;
    }
    return client;
  }

  async openDocument(file: string, text: string): Promise<void> {
    const client = await this.clientFor(file);
    if (!client) return;
    const uri = pathToUri(file);
    const server = this.opts.registry?.lookup(file);
    const languageId = server?.languageId ?? 'plaintext';
    client.openDocument(uri, languageId, text);
    this.documents.set(uri, { uri, text });
  }

  async updateDocument(file: string, text: string): Promise<void> {
    const client = await this.clientFor(file);
    if (!client) return;
    const uri = pathToUri(file);
    const existing = this.documents.get(uri);
    const version = (existing ? 1 : 0) + 1;
    client.changeDocument(uri, text, version);
    this.documents.set(uri, { uri, text });
  }

  async diagnostics(file: string): Promise<Diagnostic[]> {
    const uri = pathToUri(file);
    const cached = this.diagnosticsByUri.get(uri);
    if (cached) return cached;
    const client = await this.clientFor(file);
    if (!client) return [];
    // Wait briefly for the server to publish diagnostics after didOpen.
    await new Promise((r) => setTimeout(r, 150));
    const diags = client.diagnostics(uri);
    this.diagnosticsByUri.set(uri, diags);
    return diags;
  }

  async definition(file: string, position: Position): Promise<Location[]> {
    const client = await this.clientFor(file);
    if (!client) return [];
    return client.definition(pathToUri(file), position);
  }

  async references(file: string, position: Position): Promise<Location[]> {
    const client = await this.clientFor(file);
    if (!client) return [];
    return client.references(pathToUri(file), position);
  }

  async close(): Promise<void> {
    for (const client of this.clients.values()) {
      await client.shutdown().catch(() => {});
      client.close();
    }
    this.clients.clear();
    this.documents.clear();
    this.diagnosticsByUri.clear();
  }
}

export function pathToUri(p: string): string {
  const abs = path.resolve(p);
  const slashed = abs.split(path.sep).join('/');
  if (slashed.startsWith('/')) return `file://${slashed}`;
  return `file:///${slashed}`;
}
