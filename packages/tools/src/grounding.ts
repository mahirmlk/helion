import {
  type PermissionAction,
  type ToolContext,
  permissionArgumentsDigest,
} from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import { GroundingTracker } from '@helion/fs';
import type { GroundingDiff } from '@helion/fs';

export { GroundingTracker };
export type { GroundingDiff, TrackedFile, FileFingerprint } from '@helion/fs';

/**
 * Throws when the run was cancelled, so every tool stops before doing work
 * the run will never consume. The agent maps the resulting failure onto the
 * run-abort error code; the point is that a cancelled run must not keep
 * walking a tree or mutating a file it is no longer waiting on.
 */
export function assertNotAborted(ctx: ToolContext | undefined): void {
  if (ctx?.abortSignal?.aborted) {
    throw new Error('aborted: the run was cancelled');
  }
}

/** True while the run is cancelled — used between loop iterations. */
export function isAborted(ctx: ToolContext | undefined): boolean {
  return ctx?.abortSignal?.aborted === true;
}

/** Consume the exact action approved for this call at its side-effect boundary. */
export async function authorizeEffect(
  ctx: ToolContext | undefined,
  matches: (action: PermissionAction) => boolean,
  args?: unknown,
): Promise<boolean> {
  if (ctx?.approvedActions === undefined) return false;
  const action = ctx.approvedActions.find(matches);
  if (
    action === undefined ||
    (action.argsDigest !== undefined && permissionArgumentsDigest(args) !== action.argsDigest)
  ) {
    return false;
  }
  return ctx.authorizeEffect?.(action) ?? false;
}

/**
 * Returns the blocking diff when a write/edit on `path` is not grounded, else
 * `null`. Creating a brand-new file needs no prior read; overwriting an
 * existing file or editing it does. A file whose state cannot be stat'ed is
 * never grounded: the gate fails closed.
 */
export function requiresRead(
  tracker: GroundingTracker | undefined,
  fs: FileStore,
  path: string,
): Promise<GroundingDiff | null> {
  if (!tracker) return Promise.resolve(null);
  return checkGrounded(tracker, fs, path);
}

async function checkGrounded(
  tracker: GroundingTracker,
  fs: FileStore,
  path: string,
): Promise<GroundingDiff | null> {
  const exists = await fs.exists(path);
  if (!exists) return null; // creating a new file needs no prior read
  const stat = await fs.stat(path).catch(() => null);
  if (stat === null) return { kind: 'stat_failed', path };
  const diff = tracker.statusFor(path, stat);
  return diff.kind === 'ok' ? null : diff;
}

/**
 * Record that the agent read the file (called by the read tool). The
 * fingerprint observed through the same handle as the content is preferred —
 * `observeRead` — so this stat-based variant is only for callers that read
 * through `fs.read` directly.
 */
export function recordRead(
  tracker: GroundingTracker | undefined,
  fs: FileStore,
  path: string,
): Promise<void> {
  if (!tracker) return Promise.resolve();
  return fs
    .stat(path)
    .then((s) => tracker.recordRead(path, s))
    .catch(() => tracker.recordRead(path, null));
}

/** Record that the agent wrote the file (called by write/edit tools). */
export function recordWrite(
  tracker: GroundingTracker | undefined,
  fs: FileStore,
  path: string,
): Promise<void> {
  if (!tracker) return Promise.resolve();
  return fs
    .stat(path)
    .then((s) => tracker.recordWrite(path, s))
    .catch(() => tracker.recordWrite(path, null));
}
