// Structured diagnostics extraction for shell (bash tool) output.
//
// Compiler, linter, and toolchain output typically carries file:line:col
// locations. This module parses those lines into a compact, deduplicated list
// the model can act on directly, instead of hunting through raw interleaved
// stdout/stderr. It is deliberately conservative: only lines that match a
// known location shape are captured.

export type ParsedDiagnostic = {
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning' | 'note' | 'info';
  message: string;
};

const MAX_DIAGNOSTICS = 50;

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const SEVERITIES = ['error', 'warning', 'note', 'info'];

// FILE:LINE[:COL][: -] [SEVERITY:] Message   (GCC, rustc, eslint, go vet)
const COLON_RE = /^([^():]+):(\d+)(?::(\d+))?\s*:?\s*(?:(error|warning|note|info)\b\s*:?\s*)?(.+)$/;
// FILE(LINE[,COL]): [SEVERITY:] Message   (tsc pretty, Java)
const PAREN_RE =
  /^([^():]+)\((\d+)(?:,(\d+))?\)\s*:\s*(?:(error|warning|note|info)\b\s*:?\s*)?(.+)$/;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, '');
}

const isPlausiblePath = (part: string): boolean =>
  part.length > 0 &&
  part.length <= 200 &&
  !part.includes(' ') &&
  !part.includes('\\') &&
  !part.startsWith('http') &&
  !part.startsWith('/') &&
  !part.startsWith('?');

function build(
  file: string,
  lineRaw: string,
  colRaw: string | undefined,
  severity: string | undefined,
  messageRaw: string,
): ParsedDiagnostic | null {
  const line = Number(lineRaw);
  const message = messageRaw.trim();
  if (!Number.isInteger(line) || line < 1) return null;
  if (!message || message.length > 2_000) return null;
  const sev =
    (severity as 'error' | 'warning' | 'note' | 'info' | undefined) ??
    (message.startsWith('error') ? 'error' : 'info');
  const column = colRaw === undefined || colRaw === '' ? undefined : Number(colRaw);
  return {
    file,
    line,
    ...(column !== undefined && Number.isInteger(column) && column >= 1 ? { column } : {}),
    severity: sev && SEVERITIES.includes(sev) ? sev : 'info',
    message,
  };
}

export function extractDiagnostics(text: string): ParsedDiagnostic[] {
  const clean = stripAnsi(text);
  const seen = new Set<string>();
  const out: ParsedDiagnostic[] = [];
  for (const rawLine of clean.split(/\r?\n/)) {
    const lineText = rawLine.trim();
    if (!lineText) continue;
    let d: ParsedDiagnostic | null = null;
    const colon = COLON_RE.exec(lineText);
    if (colon && isPlausiblePath(colon[1] ?? '')) {
      d = build(colon[1]!, colon[2]!, colon[3], colon[4], colon[5]!);
    }
    if (!d) {
      const paren = PAREN_RE.exec(lineText);
      if (paren && isPlausiblePath(paren[1] ?? '')) {
        d = build(paren[1]!, paren[2]!, paren[3], paren[4], paren[5]!);
      }
    }
    if (!d) continue;
    const key = `${d.file}:${d.line}:${d.column ?? ''}:${d.severity}:${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  out.sort(
    (a, b) =>
      rankDanger(a) - rankDanger(b) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      (a.column ?? 0) - (b.column ?? 0),
  );
  return out.slice(0, MAX_DIAGNOSTICS);
}

function rankDanger(d: ParsedDiagnostic): number {
  return d.severity === 'error' ? 0 : d.severity === 'warning' ? 1 : 2;
}

export function formatDiagnosticsBlock(diags: ParsedDiagnostic[]): string {
  if (diags.length === 0) return '';
  return `\n[diagnostics_json] ${JSON.stringify(diags)}`;
}
