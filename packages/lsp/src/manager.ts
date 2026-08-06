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
  version: number;
};

export class LspManager {
  private readonly opts: LspManagerOptions;
  private readonly clients = new Map<string, LspClient>();
  private readonly pendingClients = new Map<string, Promise<LspClient | null>>();
  private readonly documents = new Map<string, DocumentOpen>();
  private readonly openedOnClient = new Set<string>();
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
    // De-duplicate concurrent creates for the same language so we don't spawn
    // two LSP processes and leak one.
    const inflight = this.pendingClients.get(key);
    if (inflight) return inflight;
    const promise = this.createClient(key, server.command, server.args);
    this.pendingClients.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pendingClients.delete(key);
    }
  }

  private async createClient(
    key: string,
    command: string,
    args: string[] | undefined,
  ): Promise<LspClient | null> {
    const rootUri = pathToUri(this.opts.cwd);
    const clientOptions: LspClientOptions = {
      command,
      ...(args !== undefined ? { args } : {}),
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
      if (this.clients.get(key) === client) this.clients.delete(key);
      client.close();
      throw err;
    }
    return client;
  }

  async openDocument(file: string, text: string): Promise<void> {
    const client = await this.clientFor(file);
    if (!client) return;
    const uri = pathToUri(file);
    this.ensureOpenOnClient(client, file, uri, text);
    this.documents.set(uri, { uri, text, version: 1 });
    this.diagnosticsByUri.delete(uri);
  }

  async updateDocument(file: string, text: string): Promise<void> {
    const client = await this.clientFor(file);
    if (!client) return;
    const uri = pathToUri(file);
    const existing = this.documents.get(uri);
    this.ensureOpenOnClient(client, file, uri, text);
    const version = (existing?.version ?? 0) + 1;
    client.changeDocument(uri, text, version);
    this.documents.set(uri, { uri, text, version });
    // Stale diagnostics for the old revision must not be served.
    this.diagnosticsByUri.delete(uri);
  }

  async diagnostics(file: string): Promise<Diagnostic[]> {
    const uri = pathToUri(file);
    const cached = this.diagnosticsByUri.get(uri);
    if (cached) return cached;
    const client = await this.clientFor(file);
    if (!client) return [];
    // The server may never have seen this document — ensure didOpen first,
    // otherwise it cannot produce diagnostics.
    const doc = this.documents.get(uri);
    if (doc) this.ensureOpenOnClient(client, file, uri, doc.text);
    await this.waitForDiagnostics(client, uri);
    const diags = client.diagnostics(uri);
    this.diagnosticsByUri.set(uri, diags);
    return diags;
  }

  private ensureOpenOnClient(client: LspClient, file: string, uri: string, text: string): void {
    if (this.openedOnClient.has(uri)) return;
    const server = this.opts.registry?.lookup(file);
    const languageId = server?.languageId ?? 'plaintext';
    client.openDocument(uri, languageId, text);
    this.openedOnClient.add(uri);
  }

  // Resolve once the server publishes diagnostics for this uri (or timeout),
  // replacing the fixed-sleep race.
  private waitForDiagnostics(client: LspClient, uri: string, timeoutMs = 2_000): Promise<void> {
    if (client.diagnostics(uri).length > 0) return Promise.resolve();
    return new Promise((resolve) => {
      const handler = (params: unknown): void => {
        const p = params as { uri?: string; diagnostics?: Diagnostic[] };
        if (p.uri === uri && (p.diagnostics?.length ?? 0) > 0) {
          clearTimeout(timer);
          client.off('textDocument/publishDiagnostics', handler);
          resolve();
        }
      };
      const timer = setTimeout(() => {
        client.off('textDocument/publishDiagnostics', handler);
        resolve();
      }, timeoutMs);
      client.on('textDocument/publishDiagnostics', handler);
    });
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
