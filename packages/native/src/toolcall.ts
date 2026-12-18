// Streaming, incremental tool-call parser.
//
// Replaces the fragile regex from provider-prompted:
//
//   /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/g
//
// which breaks on:
//   - nested JSON with `}` inside strings
//   - streaming partial responses
//   - markdown code fences wrapping the JSON
//
// This module is a small state machine that can be fed chunks as they arrive
// and emits complete tool calls as soon as the closing tag lands. It is the
// Supported TypeScript implementation of `parse_tool_calls`.

export type ParsedToolCall = {
  id: string;
  name: string;
  arguments: unknown;
  rawJson: string;
};

export type ToolCallParseIssue = {
  rawJson: string;
  reason: 'invalid_json' | 'invalid_shape' | 'missing_name';
};

export const TOOL_CALL_OPEN = '<tool_call>';
export const TOOL_CALL_CLOSE = '</tool_call>';

type State =
  | { kind: 'scan' }
  | { kind: 'open'; buf: string }
  | {
      kind: 'json';
      depth: number;
      inString: boolean;
      escaped: boolean;
      buf: string;
      tagCandidate: string;
    }
  | { kind: 'close'; rawJson: string; buf: string; pendingWs: string };

export class ToolCallStreamParser {
  private state: State = { kind: 'scan' };
  private readonly calls: ParsedToolCall[] = [];
  private readonly issues: ToolCallParseIssue[] = [];
  private nextId = 0;
  private proseBuf = '';

  /** Feed a chunk of streamed text; returns the calls completed by this chunk. */
  feed(chunk: string): ParsedToolCall[] {
    const start = this.calls.length;
    for (let i = 0; i < chunk.length; i++) {
      this.step(chunk[i] ?? '');
    }
    return this.calls.slice(start);
  }

  /** Returns the prose text consumed since the last `takeProse` call. */
  takeProse(): string {
    const out = this.proseBuf;
    this.proseBuf = '';
    return out;
  }

  /** Returns the calls completed since the last call to `feed`/`take`. */
  take(): ParsedToolCall[] {
    const out = [...this.calls];
    this.calls.length = 0;
    return out;
  }

  takeIssues(): ToolCallParseIssue[] {
    const out = [...this.issues];
    this.issues.length = 0;
    return out;
  }

  /** True when the stream ended in the middle of a tool-call block. */
  hasIncomplete(): boolean {
    return this.state.kind === 'open' || this.state.kind === 'json' || this.state.kind === 'close';
  }

  /** Parses a complete text buffer and resets state; returns all calls found. */
  parse(text: string): ParsedToolCall[] {
    this.reset();
    this.feed(text);
    return [...this.calls];
  }

  reset(): void {
    this.state = { kind: 'scan' };
    this.calls.length = 0;
    this.issues.length = 0;
    this.nextId = 0;
    this.proseBuf = '';
  }

  private step(ch: string): void {
    switch (this.state.kind) {
      case 'scan':
        if (ch === '<' && TOOL_CALL_OPEN.startsWith('<')) {
          this.state = { kind: 'open', buf: ch };
        } else {
          // A '<' not followed by the tag is ordinary text.
          this.proseBuf += ch;
          this.state = { kind: 'scan' };
        }
        break;

      case 'open': {
        const buf = this.state.buf + ch;
        if (buf === TOOL_CALL_OPEN) {
          this.state = {
            kind: 'json',
            depth: 0,
            inString: false,
            escaped: false,
            buf: '',
            tagCandidate: '',
          };
        } else if (TOOL_CALL_OPEN.startsWith(buf)) {
          this.state = { kind: 'open', buf };
        } else {
          // Not the tag — treat as plain text and re-scan.
          this.proseBuf += buf;
          this.state = { kind: 'scan' };
        }
        break;
      }

      case 'json': {
        const s = this.state;
        if (s.inString) {
          if (s.escaped) {
            s.escaped = false;
          } else if (ch === '\\') {
            s.escaped = true;
          } else if (ch === '"') {
            s.inString = false;
          }
          s.buf += ch;
          break;
        }
        // At depth zero, a tag may close a malformed non-object payload or
        // begin a fresh call. Hold it aside until the full tag is known.
        if (s.tagCandidate !== '') {
          const candidate = s.tagCandidate + ch;
          if (candidate === TOOL_CALL_OPEN) {
            this.state = {
              kind: 'json',
              depth: 0,
              inString: false,
              escaped: false,
              buf: '',
              tagCandidate: '',
            };
          } else if (candidate === TOOL_CALL_CLOSE) {
            this.emit(s.buf);
            this.state = { kind: 'scan' };
          } else if (
            TOOL_CALL_OPEN.startsWith(candidate) ||
            TOOL_CALL_CLOSE.startsWith(candidate)
          ) {
            s.tagCandidate = candidate;
          } else {
            // Not a new call — fold the lookahead back into the current JSON.
            s.buf += candidate;
            s.tagCandidate = '';
          }
          break;
        }
        switch (ch) {
          case '"':
            s.inString = true;
            s.buf += ch;
            break;
          case '{':
            s.depth += 1;
            s.buf += ch;
            break;
          case '}':
            s.depth -= 1;
            s.buf += ch;
            if (s.depth === 0) {
              this.state = { kind: 'close', rawJson: s.buf, buf: '', pendingWs: '' };
            } else if (s.depth < 0) {
              // Unbalanced `}` — abandon this block.
              this.state = { kind: 'scan' };
            }
            break;
          case '<':
            if (s.depth === 0) {
              s.tagCandidate = ch;
            } else {
              s.buf += ch;
            }
            break;
          default:
            s.buf += ch;
            break;
        }
        break;
      }

      case 'close': {
        const s = this.state;
        const buf = s.buf + ch;
        if (buf === TOOL_CALL_CLOSE) {
          this.emit(s.rawJson);
          this.state = { kind: 'scan' };
        } else if (TOOL_CALL_CLOSE.startsWith(buf)) {
          this.state = { kind: 'close', rawJson: s.rawJson, buf, pendingWs: s.pendingWs };
        } else if (s.buf === '' && isWs(ch)) {
          // Whitespace before the closing tag is not prose yet.
          this.state = { kind: 'close', rawJson: s.rawJson, buf: '', pendingWs: s.pendingWs + ch };
        } else {
          // Anything that isn't the closing tag (e.g. trailing prose) ends the block.
          this.emit(s.rawJson);
          this.proseBuf += s.pendingWs + buf;
          this.state = { kind: 'scan' };
        }
        break;
      }
    }
  }

  private emit(rawJson: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      this.issues.push({ rawJson, reason: 'invalid_json' });
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.issues.push({ rawJson, reason: 'invalid_shape' });
      return;
    }
    const obj = parsed as { name?: unknown; arguments?: unknown };
    if (typeof obj.name !== 'string' || obj.name.length === 0) {
      this.issues.push({ rawJson, reason: 'missing_name' });
      return;
    }
    this.calls.push({
      id: `ptc_${this.nextId++}`,
      name: obj.name,
      arguments: obj.arguments ?? {},
      rawJson,
    });
  }
}

/** Parse a complete buffer (one-shot convenience). */
export function parseToolCalls(text: string): ParsedToolCall[] {
  return parseToolCallsWithIssues(text).calls;
}

/** Parse complete calls and retain malformed blocks for caller feedback. */
export function parseToolCallsWithIssues(text: string): {
  calls: ParsedToolCall[];
  issues: ToolCallParseIssue[];
} {
  const parser = new ToolCallStreamParser();
  parser.feed(text);
  return { calls: parser.take(), issues: parser.takeIssues() };
}

/** True when the text contains an unclosed `<tool_call>` block. */
export function hasIncompleteToolCall(text: string): boolean {
  const parser = new ToolCallStreamParser();
  parser.feed(text);
  return parser.hasIncomplete();
}

/** Remove all complete `<tool_call>...</tool_call>` blocks from text. */
export function stripToolCalls(text: string): string {
  const parser = new ToolCallStreamParser();
  parser.feed(text);
  const calls = parser.take();
  let out = text;
  for (let i = 0; i < calls.length; i++) {
    const start = out.indexOf(TOOL_CALL_OPEN);
    const end = out.indexOf(TOOL_CALL_CLOSE, start) + TOOL_CALL_CLOSE.length;
    if (start >= 0 && end > start) {
      out = out.slice(0, start) + out.slice(end);
    }
  }
  return out.trim();
}

/**
 * Validates a parsed call against a tool's JSON Schema. Returns a reason string
 * when invalid, or null when valid.
 */
export function validateToolCallSchema(
  name: string,
  args: unknown,
  parameters: {
    type?: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  },
): string | null {
  if (parameters.type !== 'object') return null;
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return `arguments do not match schema for ${name}`;
  }
  const obj = args as Record<string, unknown>;
  const required = parameters.required ?? [];
  for (const key of required) {
    if (!(key in obj)) return `missing required argument: ${key}`;
  }
  const props = (parameters.properties ?? {}) as Record<string, { type?: string }>;
  for (const [k, v] of Object.entries(obj)) {
    const prop = props[k];
    if (!prop) {
      if (parameters.additionalProperties === false) {
        return `unexpected argument: ${k}`;
      }
      continue;
    }
    if (!typeMatches(prop.type, v)) return `argument "${k}" has the wrong type`;
  }
  return null;
}

function isWs(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r';
}

function typeMatches(expected: string | undefined, value: unknown): boolean {
  if (expected === undefined) return true;
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
    case 'integer':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}
