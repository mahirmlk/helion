const DEFAULT_MAX_BYTES = 1_000_000;
const TRUNCATION_MARKER = '\n... [truncated, {n} bytes omitted] ...\n';

export function truncate(text: string, maxBytes: number = DEFAULT_MAX_BYTES): string {
  // A non-positive cap would disable truncation entirely (an LLM-controlled
  // `0` bypass). Treat it as "use the default cap" instead of "no cap".
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES;
  return truncateToCap(text, Math.floor(cap));
}

export function truncatePair(
  stdout: string,
  stderr: string,
  maxBytes: number = DEFAULT_MAX_BYTES,
): { stdout: string; stderr: string } {
  const cap = Math.floor(Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES);
  const stdoutBytes = Buffer.byteLength(stdout, 'utf8');
  const stderrBytes = Buffer.byteLength(stderr, 'utf8');
  if (stdoutBytes + stderrBytes <= cap) return { stdout, stderr };

  let stdoutBudget = Math.min(stdoutBytes, Math.floor(cap / 2));
  let stderrBudget = Math.min(stderrBytes, cap - stdoutBudget);
  let remaining = cap - stdoutBudget - stderrBudget;
  const extraStdout = Math.min(remaining, stdoutBytes - stdoutBudget);
  stdoutBudget += extraStdout;
  remaining -= extraStdout;
  stderrBudget += Math.min(remaining, stderrBytes - stderrBudget);

  return {
    stdout: truncateToCap(stdout, stdoutBudget),
    stderr: truncateToCap(stderr, stderrBudget),
  };
}

function truncateToCap(text: string, cap: number): string {
  if (cap <= 0) return '';
  const totalBytes = Buffer.byteLength(text, 'utf8');
  if (totalBytes <= cap) return text;

  const marker = TRUNCATION_MARKER.replace('{n}', String(totalBytes));
  const markerBytes = Buffer.byteLength(marker, 'utf8');
  if (markerBytes >= cap) {
    const compactMarker = cap >= 3 ? '…' : '';
    return `${utf8Prefix(text, cap - Buffer.byteLength(compactMarker, 'utf8'))}${compactMarker}`;
  }

  const prefix = utf8Prefix(text, cap - markerBytes);
  const omittedBytes = totalBytes - Buffer.byteLength(prefix, 'utf8');
  return `${prefix}${TRUNCATION_MARKER.replace('{n}', String(omittedBytes))}`;
}

function utf8Prefix(text: string, maxBytes: number): string {
  const prefix: string[] = [];
  let bytes = 0;
  for (const character of text) {
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (bytes + characterBytes > maxBytes) break;
    prefix.push(character);
    bytes += characterBytes;
  }
  return prefix.join('');
}
