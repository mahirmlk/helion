import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import type { PermissionAction, PermissionScope } from './types.js';

export type ActionGrant = {
  id: string;
  workspaceId: string;
  runId: string;
  actionDigest: string;
  policyVersion: string;
  scope: PermissionScope;
  expiresAt: number;
};

export class ActionAuthorizationLedger {
  private readonly grants = new Map<string, { grant: ActionGrant; consumed: boolean }>();

  constructor(
    private readonly workspaceId: string,
    private readonly runId: string,
    private readonly policyVersion: () => string,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 30_000,
  ) {}

  issue(action: PermissionAction, scope: PermissionScope): ActionGrant {
    const grant: ActionGrant = {
      id: randomBytes(24).toString('hex'),
      workspaceId: this.workspaceId,
      runId: this.runId,
      actionDigest: permissionActionDigest(action),
      policyVersion: this.policyVersion(),
      scope,
      expiresAt: this.now() + this.ttlMs,
    };
    this.grants.set(grant.id, { grant, consumed: false });
    return grant;
  }

  consumeNext(action: PermissionAction): boolean {
    const digest = permissionActionDigest(action);
    const version = this.policyVersion();
    for (const entry of this.grants.values()) {
      const grant = entry.grant;
      if (entry.consumed || grant.actionDigest !== digest) continue;
      if (
        grant.workspaceId !== this.workspaceId ||
        grant.runId !== this.runId ||
        grant.expiresAt <= this.now() ||
        grant.policyVersion !== version
      ) {
        entry.consumed = true;
        return false;
      }
      entry.consumed = true;
      return true;
    }
    return false;
  }

  revoke(grantId: string): void {
    const entry = this.grants.get(grantId);
    if (entry) entry.consumed = true;
  }

  revokeAll(): void {
    for (const entry of this.grants.values()) entry.consumed = true;
  }
}

export function permissionActionDigest(action: PermissionAction): string {
  const normalized = normalizeAction(action);
  return createHash('sha256').update(stableJson(normalized)).digest('hex');
}

export function permissionArgumentsDigest(args: unknown): string {
  return createHash('sha256').update(stableJson(args)).digest('hex');
}

function normalizeAction(action: PermissionAction): unknown {
  switch (action.kind) {
    case 'file_read':
    case 'file_write':
      return {
        ...action,
        path: normalizePath(action.path),
      };
    case 'shell':
      return {
        ...action,
        cwd: normalizePath(action.cwd),
      };
    case 'network': {
      let url = action.url;
      try {
        url = new URL(url).toString();
      } catch {}
      return { ...action, url };
    }
    case 'subagent':
      return action;
    case 'other':
      return action.argsDigest === undefined
        ? action
        : {
            kind: action.kind,
            tool: action.tool,
            ...(action.origin ? { origin: action.origin } : {}),
            ...(action.source ? { source: action.source } : {}),
            argsDigest: action.argsDigest,
          };
  }
}

function normalizePath(value: string): string {
  const resolved = path.resolve(value).replaceAll('\\', '/');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`;
}
