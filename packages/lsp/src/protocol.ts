// Minimal LSP protocol types used by the Helion LSP client.

export type LspMessage =
  | {
      jsonrpc: '2.0';
      id: number | string;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: { code: number; message: string; data?: unknown };
    }
  | {
      jsonrpc: '2.0';
      id: null;
      method: string;
      params?: unknown;
    };

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };

export type Location = {
  uri: string;
  range: Range;
};

export type DiagnosticSeverity = 1 | 2 | 3 | 4;

export type Diagnostic = {
  range: Range;
  severity?: DiagnosticSeverity;
  code?: string | number;
  source?: string;
  message: string;
};

export type PublishDiagnosticsParams = {
  uri: string;
  version?: number;
  diagnostics: Diagnostic[];
};

export type InitializeResult = {
  capabilities?: {
    textDocumentSync?: number | { openClose?: boolean; change?: number };
    hoverProvider?: boolean;
    definitionProvider?: boolean;
    referencesProvider?: boolean;
    [key: string]: unknown;
  };
  serverInfo?: { name?: string; version?: string };
};

export const SEVERITY_LABEL: Record<DiagnosticSeverity, string> = {
  1: 'error',
  2: 'warning',
  3: 'info',
  4: 'hint',
};

export function formatDiagnostic(d: Diagnostic): string {
  const sev = d.severity !== undefined ? SEVERITY_LABEL[d.severity] : 'diagnostic';
  const loc = `L${d.range.start.line + 1}:${d.range.start.character + 1}`;
  const code = d.code !== undefined ? ` [${String(d.code)}]` : '';
  return `${sev} ${loc}${code}: ${d.message}`;
}

export function formatLocation(loc: Location): string {
  const uri = loc.uri;
  const line = loc.range.start.line + 1;
  const character = loc.range.start.character + 1;
  return `${uri}:${line}:${character}`;
}
