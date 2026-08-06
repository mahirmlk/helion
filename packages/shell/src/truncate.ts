const DEFAULT_MAX_BYTES = 1_000_000;
const TRUNCATION_MARKER = '\n... [truncated, {n} bytes omitted] ...\n';

export function truncate(text: string, maxBytes: number = DEFAULT_MAX_BYTES): string {
  // A non-positive cap would disable truncation entirely (an LLM-controlled
  // `0` bypass). Treat it as "use the default cap" instead of "no cap".
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES;
  if (Buffer.byteLength(text, 'utf8') <= cap) return text;
  const truncated = text.slice(0, cap);
  const omitted = Buffer.byteLength(text, 'utf8') - cap;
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
