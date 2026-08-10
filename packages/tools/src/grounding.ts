import type { FileStore } from '@helion/fs';
import { GroundingTracker } from '@helion/fs';
import type { GroundingDiff } from '@helion/fs';

export { GroundingTracker };
export type { GroundingDiff, TrackedFile } from '@helion/fs';

/**
 * Returns the blocking diff when a write/edit on `path` is not grounded, else
 * `null`. Creating a brand-new file needs no prior read; overwriting an
 * existing file or editing it does.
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
  const diskMtime = stat?.mtimeMs ?? null;
  const diff = tracker.statusFor(path, diskMtime);
  return diff.kind === 'ok' ? null : diff;
}

/** Record that the agent read the file (called by the read tool). */
export function recordRead(
  tracker: GroundingTracker | undefined,
  fs: FileStore,
  path: string,
): Promise<void> {
  if (!tracker) return Promise.resolve();
  return fs
    .stat(path)
    .then((s) => tracker.recordRead(path, s.mtimeMs))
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
    .then((s) => tracker.recordWrite(path, s.mtimeMs))
    .catch(() => tracker.recordWrite(path, null));
}
