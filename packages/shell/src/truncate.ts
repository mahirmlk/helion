const DEFAULT_MAX_BYTES = 1_000_000;
const TRUNCATION_MARKER = '\n... [truncated, {n} bytes omitted] ...\n';

export function truncate(text: string, maxBytes: number = DEFAULT_MAX_BYTES): string {
  if (maxBytes <= 0) return text;
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const truncated = text.slice(0, maxBytes);
  const omitted = Buffer.byteLength(text, 'utf8') - maxBytes;
  return `${truncated}${TRUNCATION_MARKER.replace('{n}', String(omitted))}`;
}

export function truncatePair(
  stdout: string,
  stderr: string,
  maxBytes: number = DEFAULT_MAX_BYTES,
): { stdout: string; stderr: string } {
  const half = Math.floor(maxBytes / 2);
  return { stdout: truncate(stdout, half), stderr: truncate(stderr, half) };
}
