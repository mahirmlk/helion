// Streaming Edit Application (zero-latency writes).
//
// The `edit` tool's arguments arrive as incremental JSON deltas
// ({ tool_call_delta }). Instead of waiting for the whole call to finish before
// touching the filesystem, this module scans the streamed JSON and detects a
// complete `search`/`replace` pair (path + old + new) as soon as all three are
// available. A host can apply each block to a `SpeculativeVfs` for ghost
// previews, then commit once.

// A minimal streaming scanner for a top-level JSON object that extracts the
// keys we care about as they stream. It is NOT a general JSON parser — it is
// intentionally scoped to the `edit` / `write` tool argument shape:
//
//   { "path": "...", "old": "...", "new": "...", "replace_all": true }
//   { "path": "...", "content": "..." }
//
// It understands key strings, string values with `\"`/`\\`/`\n` escapes,
// boolean/number/null literals (ignored except `replace_all`), and nested
// objects/arrays (skipped to matching close). It does NOT validate the JSON.

const EDIT_STRING_KEYS = new Set(['path', 'old', 'new', 'content']);

type ValueKind = 'string' | 'literal' | 'object' | 'array';

export type StreamedEditArgs =
  | { kind: 'replace'; path: string; old: string; new: string; replace_all?: boolean }
  | { kind: 'create'; path: string; content: string };

export class StreamingEditParser {
  private buf = '';

  /** Feed a chunk of streamed argument JSON. */
  feed(delta: string): void {
    this.buf += delta;
  }

  /** True once `path` + (`old` & `new`) or `content` have fully arrived. */
  hasCompleteEdit(): boolean {
    const a = scanObject(this.buf);
    if (typeof a.path !== 'string' || a.path.length === 0) return false;
    if (typeof a.content === 'string') return true;
    return typeof a.old === 'string' && typeof a.new === 'string';
  }

  /**
   * Best-effort snapshot of the currently-parsed, complete search/replace (or
   * create) block. Returns null if it is not yet complete.
   */
  snapshotArgs(): StreamedEditArgs | null {
    const a = scanObject(this.buf);
    if (typeof a.path !== 'string' || a.path.length === 0) return null;
    if (typeof a.content === 'string') {
      return { kind: 'create', path: a.path, content: a.content };
    }
    if (typeof a.old !== 'string' || typeof a.new !== 'string') return null;
    return {
      kind: 'replace',
      path: a.path,
      old: a.old,
      new: a.new,
      ...(typeof a.replace_all === 'boolean' ? { replace_all: a.replace_all } : {}),
    };
  }

  /** Whether the buffer ended mid-object (a revision may still arrive). */
  get incomplete(): boolean {
    const trimmed = this.buf.trim();
    if (trimmed.length === 0) return false;
    return !trimmed.endsWith('}');
  }

  /** Discards buffered arguments (e.g. on cancellation). */
  discard(): void {
    this.buf = '';
  }
}

type ScannedArgs = Record<string, string | boolean>;

/**
 * Scans a (possibly partial) top-level JSON object and returns the keys that
 * have streamed to completion. Re-parses from scratch each call; argument
 * streams for a single edit are short, so this is cheap and trivially correct.
 */
export function scanObject(text: string): ScannedArgs {
  const args: ScannedArgs = {};
  const n = text.length;

  const skipWs = (start: number): number => {
    let j = start;
    while (j < n && (text[j] === ' ' || text[j] === '\n' || text[j] === '\t' || text[j] === '\r'))
      j++;
    return j;
  };

  let j = skipWs(0);
  if (text[j] !== '{') return args;
  j = skipWs(j + 1);

  while (j < n) {
    const c = text[j];
    if (c === '}') break;
    if (c !== '"') {
      j++;
      continue;
    }

    // Read key.
    let key = '';
    j++;
    while (j < n) {
      const kc = text[j];
      if (kc === '"') break;
      if (kc === '\\' && j + 1 < n) {
        key += text[j + 1];
        j += 2;
        continue;
      }
      key += kc;
      j++;
    }
    if (j >= n) break;
    j = skipWs(j + 1);
    if (text[j] !== ':') continue;
    j = skipWs(j + 1);

    const kind = peekValueKind(text[j]);
    if (kind === 'string') {
      const r = readString(text, j);
      if (r.next === -1) break; // unterminated — keep streaming
      if (EDIT_STRING_KEYS.has(key)) args[key] = r.value;
      j = r.next;
    } else if (kind === 'literal') {
      const r = readLiteral(text, j);
      if (!r.doneLiteral) break;
      if (key === 'replace_all') args[key] = r.value === 'true';
      j = r.next;
    } else {
      const next = skipNested(text, j, kind);
      if (next === -1) break;
      j = next;
    }
    j = skipWs(j);
    if (text[j] === ',') j = skipWs(j + 1);
  }

  return args;
}

function peekValueKind(c: string | undefined): ValueKind {
  if (c === '"') return 'string';
  if (c === '{') return 'object';
  if (c === '[') return 'array';
  return 'literal';
}

function readString(text: string, start: number): { value: string; next: number } {
  let j = start + 1;
  let value = '';
  while (j < text.length) {
    const c = text[j];
    if (c === '\\') {
      if (j + 1 >= text.length) return { value, next: -1 };
      const e = text[j + 1];
      switch (e) {
        case 'n':
          value += '\n';
          j += 2;
          continue;
        case 't':
          value += '\t';
          j += 2;
          continue;
        case 'r':
          value += '\r';
          j += 2;
          continue;
        case 'f':
          value += '\f';
          j += 2;
          continue;
        case 'b':
          value += '\b';
          j += 2;
          continue;
        case '/':
          value += '/';
          j += 2;
          continue;
        case '"':
          value += '"';
          j += 2;
          continue;
        case '\\':
          value += '\\';
          j += 2;
          continue;
        case 'u': {
          const hex = text.slice(j + 2, j + 6);
          if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
            value += String.fromCharCode(Number.parseInt(hex, 16));
            j += 6;
          } else {
            // Unterminated `\uXXXX` — keep streaming.
            return { value, next: -1 };
          }
          continue;
        }
        default:
          value += e;
          j += 2;
          continue;
      }
    }
    if (c === '"') return { value, next: j + 1 };
    value += c;
    j++;
  }
  return { value, next: -1 };
}

function readLiteral(
  text: string,
  start: number,
): { value: string; next: number; doneLiteral: boolean } {
  let j = start;
  while (
    j < text.length &&
    text[j] !== ',' &&
    text[j] !== '}' &&
    text[j] !== ' ' &&
    text[j] !== '\n' &&
    text[j] !== '\t' &&
    text[j] !== '\r'
  ) {
    j++;
  }
  const raw = text.slice(start, j);
  if (raw.length === 0) return { value: '', next: j, doneLiteral: false };
  const done =
    raw === 'true' ||
    raw === 'false' ||
    raw === 'null' ||
    /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(raw);
  return { value: raw, next: j, doneLiteral: done };
}

function skipNested(text: string, start: number, kind: 'object' | 'array'): number {
  const open = kind === 'object' ? '{' : '[';
  const close = kind === 'object' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  let j = start;
  while (j < text.length) {
    const c = text[j];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === open) {
      depth++;
    } else if (c === close) {
      depth--;
      if (depth === 0) return j + 1;
    }
    j++;
  }
  return -1;
}
