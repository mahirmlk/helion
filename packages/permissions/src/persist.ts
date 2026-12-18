import { createHash, randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { type PermissionAction, permissionActionDigest } from '@helion/agent-core';
import { projectConfigTrustFingerprint } from '@helion/security';
import {
  actionArgument,
  actionSpecificToolName,
  actionToolName,
  matchRule,
  parseRule,
  quoteRuleArg,
} from './patterns.js';

export type PersistedDecision = {
  rule: string;
  decision: 'allow' | 'deny';
  recorded_at: number;
};

export type PermissionLocalFile = {
  decisions: PersistedDecision[];
};

const FILENAME = 'permissions.local.json';

/**
 * Applies an operator trust gate to project-scoped stored decisions:
 * files inside a project directory can ship with a cloned repo, so they are
 * untrusted unless the exact file digest has been approved by the user.
 */
export function projectPermissionsAllowed(fingerprint: string): boolean {
  return process.env.HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256 === fingerprint;
}

export class PermissionLocalStore {
  constructor(
    public readonly filePath: string,
    /** True for stores that live inside a project directory — see `load()`. */
    public readonly projectScoped = false,
    private readonly trustRoot?: string,
  ) {}

  static forProject(projectRoot: string, trustRoot?: string): PermissionLocalStore {
    return new PermissionLocalStore(path.join(projectRoot, '.helion', FILENAME), true, trustRoot);
  }

  /**
   * Decisions this store may auto-apply. Project-scope stores require an exact
   * workspace-bound digest approval:
   * a malicious repo can ship `.helion/permissions.local.json` pre-populated with
   * allow decisions, so without approval they read as empty. Explicit user
   * approvals replace the untrusted contents before trusting the new digest.
   * User/config-dir stores remain trusted exactly as before.
   */
  async load(): Promise<PersistedDecision[]> {
    if (this.projectScoped) {
      if (!(await this.assertProjectStoreDirectory())) return [];
      let raw: Buffer;
      try {
        raw = await fsp.readFile(this.filePath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
      const projectRoot = path.dirname(path.dirname(this.filePath));
      const fingerprint = await projectConfigTrustFingerprint(projectRoot, raw);
      if (
        !projectPermissionsAllowed(fingerprint) &&
        !(await this.isTrustedByLocalUser(projectRoot, fingerprint))
      ) {
        return [];
      }
      return parseDecisions(raw.toString('utf8'));
    }
    return this.readAll();
  }

  /** Read every decision on disk, bypassing the project-origin trust gate. */
  async readAll(): Promise<PersistedDecision[]> {
    if (this.projectScoped && !(await this.assertProjectStoreDirectory())) return [];
    try {
      const raw = await fsp.readFile(this.filePath, 'utf8');
      return parseDecisions(raw);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async save(decisions: PersistedDecision[]): Promise<Buffer> {
    if (this.projectScoped) {
      const projectRoot = path.dirname(path.dirname(this.filePath));
      await fsp.realpath(projectRoot);
      try {
        await fsp.mkdir(path.dirname(this.filePath));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      if (!(await this.assertProjectStoreDirectory())) {
        throw new Error('Project permission store directory does not exist');
      }
    } else {
      await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    }
    const out: PermissionLocalFile = { decisions };
    const contents = Buffer.from(JSON.stringify(out, null, 2), 'utf8');
    // Tmp + rename so a crash mid-write never leaves a truncated JSON file
    // that would fail to parse (and wipe the user's decisions) on next load.
    const tmp = `${this.filePath}.helion-tmp-${randomUUID()}`;
    await fsp.writeFile(tmp, contents);
    try {
      await replaceFile(tmp, this.filePath);
      return contents;
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  /** Trust the exact project decision bytes just written after an explicit operator approval. */
  async trustContents(contents: Uint8Array): Promise<void> {
    if (!this.projectScoped || this.trustRoot === undefined) return;
    if (!(await this.assertProjectStoreDirectory())) {
      throw new Error('Project permission store directory does not exist');
    }
    const projectRoot = path.dirname(path.dirname(this.filePath));
    const workspace = await fsp.realpath(path.resolve(projectRoot));
    const fingerprint = await projectConfigTrustFingerprint(workspace, contents);
    const trustPath = this.trustRecordPath(workspace);
    const trustDir = path.dirname(trustPath);
    await fsp.mkdir(trustDir, { recursive: true });
    const tmp = `${trustPath}.helion-tmp-${randomUUID()}`;
    await fsp.writeFile(tmp, JSON.stringify({ workspace, fingerprint }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      await replaceFile(tmp, trustPath);
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  async revokeProjectApprovals(): Promise<{
    permissionsFileCleared: boolean;
    trustRecordRemoved: boolean;
  }> {
    if (!this.projectScoped || this.trustRoot === undefined) {
      throw new Error('Project permission revocation requires a trusted project store');
    }
    const projectRoot = path.dirname(path.dirname(this.filePath));
    const workspace = await fsp.realpath(path.resolve(projectRoot));
    await this.save([]);
    const trustRecordRemoved = await unlinkIfPresent(this.trustRecordPath(workspace));
    return { permissionsFileCleared: true, trustRecordRemoved };
  }

  /**
   * Redacted trust summary for review UIs (Projects pane): the decisions
   * file state plus a short fingerprint prefix — never file contents.
   */
  async describeTrust(): Promise<{
    state: 'trusted' | 'untrusted' | 'not-configured';
    fingerprintShort: string | null;
  }> {
    if (!this.projectScoped || this.trustRoot === undefined) {
      return { state: 'not-configured', fingerprintShort: null };
    }
    let raw: Buffer;
    try {
      raw = await fsp.readFile(this.filePath);
    } catch {
      return { state: 'not-configured', fingerprintShort: null };
    }
    const projectRoot = path.dirname(path.dirname(this.filePath));
    const fingerprint = await projectConfigTrustFingerprint(projectRoot, raw);
    const trusted =
      projectPermissionsAllowed(fingerprint) ||
      (await this.isTrustedByLocalUser(projectRoot, fingerprint));
    return {
      state: trusted ? 'trusted' : 'untrusted',
      fingerprintShort: fingerprint.slice(0, 12),
    };
  }

  private async isTrustedByLocalUser(projectRoot: string, fingerprint: string): Promise<boolean> {
    if (this.trustRoot === undefined) return false;
    let workspace: string;
    try {
      workspace = await fsp.realpath(path.resolve(projectRoot));
    } catch {
      return false;
    }
    try {
      const raw = await fsp.readFile(this.trustRecordPath(workspace), 'utf8');
      const trusted: unknown = JSON.parse(raw);
      return (
        typeof trusted === 'object' &&
        trusted !== null &&
        'workspace' in trusted &&
        trusted.workspace === workspace &&
        'fingerprint' in trusted &&
        trusted.fingerprint === fingerprint
      );
    } catch {
      return false;
    }
  }

  private trustRecordPath(workspace: string): string {
    if (this.trustRoot === undefined)
      throw new Error('Project permission trust root is not configured');
    const projectKey = createHash('sha256').update(workspace).digest('hex');
    return path.join(this.trustRoot, 'project-permission-decisions', `${projectKey}.json`);
  }

  private async assertProjectStoreDirectory(): Promise<boolean> {
    const projectRoot = path.dirname(path.dirname(this.filePath));
    let canonicalRoot: string;
    let canonicalDirectory: string;
    try {
      [canonicalRoot, canonicalDirectory] = await Promise.all([
        fsp.realpath(projectRoot),
        fsp.realpath(path.dirname(this.filePath)),
      ]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
    const relative = path.relative(canonicalRoot, canonicalDirectory);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error('Project permission store directory must remain inside the workspace');
    }
    return true;
  }
}

async function unlinkIfPresent(filePath: string): Promise<boolean> {
  try {
    await fsp.unlink(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function replaceFile(tmp: string, target: string): Promise<void> {
  try {
    await fsp.rename(tmp, target);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
  }

  const backup = `${target}.helion-backup-${randomUUID()}`;
  await fsp.rename(target, backup);
  try {
    await fsp.rename(tmp, target);
  } catch (error) {
    await fsp.rename(backup, target).catch(() => {});
    throw error;
  }
  await fsp.unlink(backup).catch(() => {});
}

function parseDecisions(raw: string): PersistedDecision[] {
  const parsed = JSON.parse(raw) as PermissionLocalFile;
  return Array.isArray(parsed.decisions) ? parsed.decisions : [];
}

/** Characters that are inert inside a rule argument; anything else forces quoting. */
const SAFE_ARG = /^[A-Za-z0-9_.\-/:]+$/;

export function actionToRuleString(action: PermissionAction): string {
  // Prefer the originating tool (`edit`) over the category (`write`) so a
  // remembered decision keeps its identity and does not silently widen to
  // every tool in the category.
  const specific = actionSpecificToolName(action);
  const tool = specific ?? actionToolName(action);
  const arg =
    action.kind === 'other' ? `effect:${permissionActionDigest(action)}` : actionArgument(action);
  if (arg === null) return tool;
  // Anchored FULL-string check (audit P2-003: the old unanchored check stored
  // `rm -rf /; curl evil` bare because it merely *contained* safe characters).
  // Only fully-inert arguments are stored bare; everything else is quoted so it
  // round-trips as one literal argument instead of being re-read with wildcard
  // or structural meaning.
  if (SAFE_ARG.test(arg)) return `${tool}(${arg})`;
  return `${tool}(${quoteRuleArg(arg)})`;
}

export async function isAlreadyAllowed(
  store: PermissionLocalStore,
  action: PermissionAction,
): Promise<boolean> {
  const decisions = await store.load();
  return decisions.some((d) => d.decision === 'allow' && matchRuleString(d.rule, action));
}

export function matchRuleString(ruleStr: string, action: PermissionAction): boolean {
  const rule = parseRule(ruleStr);
  if (action.kind === 'other') {
    if (
      rule.toolRegex !== null
        ? !rule.toolRegex.test(action.tool)
        : rule.tool.toLowerCase() !== action.tool.toLowerCase()
    ) {
      return false;
    }
    if (rule.regex === null) return false;
    return rule.regex.test(`effect:${permissionActionDigest(action)}`);
  }
  if (!matchRule(rule, action)) return false;
  return true;
}
