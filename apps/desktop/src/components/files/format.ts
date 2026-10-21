export function basename(path: string): string {
  const norm = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export function toRelative(cwd: string, path: string): string {
  const normalizedCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedPath = path.replace(/\\/g, '/');
  if (normalizedCwd.length > 0 && normalizedPath.startsWith(`${normalizedCwd}/`)) {
    return normalizedPath.slice(normalizedCwd.length + 1);
  }
  return normalizedPath;
}

export function fullPath(cwd: string, relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  if (cwd.length === 0) return normalized;
  return `${cwd.replace(/[\\/]+$/, '')}/${normalized}`;
}

export function formatModified(modifiedMs: unknown): string | null {
  if (typeof modifiedMs !== 'number' || !Number.isFinite(modifiedMs) || modifiedMs <= 0)
    return null;
  const delta = Date.now() - modifiedMs;
  if (delta < 60_000) return 'just now';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  if (delta < 7 * 86_400_000) return `${Math.floor(delta / 86_400_000)}d ago`;
  const date = new Date(modifiedMs);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}
