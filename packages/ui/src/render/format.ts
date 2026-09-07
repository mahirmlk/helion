export function formatTokens(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatCost(usd: number): string {
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 1) return `${Math.floor(ms)}ms`;
  if (totalSeconds < 60) {
    const tenths = Math.floor(ms / 100) % 10;
    return `${totalSeconds}.${tenths}s`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds}s`;
}

function localDateString(epochMs: number): string {
  const d = new Date(epochMs);
  const month = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function formatRelativeTime(epochMs: number, now: number = Date.now()): string {
  if (!Number.isFinite(epochMs) || !Number.isFinite(now)) return 'unknown';
  const diff = now - epochMs;
  if (diff < 0) return localDateString(epochMs);
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return localDateString(epochMs);
}

export function truncate(s: string, maxLen: number, suffix = '\u2026'): string {
  const chars = Array.from(s);
  if (chars.length <= maxLen) return s;
  if (maxLen <= 0) return '';
  if (maxLen <= suffix.length) return chars.slice(0, maxLen).join('');
  return `${chars.slice(0, maxLen - suffix.length).join('')}${suffix}`;
}

export function indent(s: string, prefix: string): string {
  return s
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : line))
    .join('\n');
}
