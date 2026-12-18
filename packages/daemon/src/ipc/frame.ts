// MessagePack frame codec for the sidecar transport.
//
// A frame is `[u32 BE payload length][msgpack bytes]`. The length prefix lets
// both Node (sidecar) and Rust/tokio (Tauri) split a bytestream into discrete
// messages without depending on the msgpack extension type for frameing.
//
// The TS side encodes with `@msgpack/msgpack`; the Rust side decodes with
// `rmpv`. Only JSON-safe values (AgentEvent / StdinMessage) cross the wire.

import { decode, encode } from '@msgpack/msgpack';

const HEADER_BYTES = 4;

/** Max single frame payload (16 MiB) — larger length claims are protocol errors. */
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_VALUE_DEPTH = 64;
const MAX_CONTAINER_ENTRIES = 100_000;
const MAX_MSGPACK_STRING_BYTES = MAX_FRAME_BYTES;

function decodePayload(payload: Buffer): unknown {
  const value = decode(payload, {
    maxArrayLength: MAX_CONTAINER_ENTRIES,
    maxMapLength: MAX_CONTAINER_ENTRIES,
    maxStrLength: MAX_MSGPACK_STRING_BYTES,
    maxBinLength: MAX_FRAME_BYTES,
    maxExtLength: MAX_FRAME_BYTES,
  });
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (pending.length > 0) {
    const entry = pending.pop();
    if (!entry) continue;
    if (entry.depth > MAX_VALUE_DEPTH)
      throw new RangeError('messagepack frame exceeds maximum nesting depth');
    if (Array.isArray(entry.value)) {
      for (const child of entry.value) pending.push({ value: child, depth: entry.depth + 1 });
    } else if (
      entry.value !== null &&
      typeof entry.value === 'object' &&
      !ArrayBuffer.isView(entry.value)
    ) {
      for (const child of Object.values(entry.value as Record<string, unknown>)) {
        pending.push({ value: child, depth: entry.depth + 1 });
      }
    }
  }
  return value;
}

export type FrameHandler = (value: unknown) => void;

/** Recursively drop `undefined` so `@msgpack/msgpack` never throws on it. */
export function toMsgpack(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toMsgpack);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) out[key] = toMsgpack(val);
    }
    return out;
  }
  return value;
}

/** Encode one value as a length-prefixed MessagePack frame. */
export function encodeFrame(value: unknown): Buffer {
  const payload = Buffer.from(encode(toMsgpack(value), { maxDepth: MAX_VALUE_DEPTH }));
  if (payload.length === 0 || payload.length > MAX_FRAME_BYTES) {
    throw new RangeError(`messagepack frame payload exceeds ${MAX_FRAME_BYTES} bytes`);
  }
  const header = Buffer.allocUnsafe(HEADER_BYTES);
  header.writeUInt32BE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

/** Decode an entire frame buffer (header + payload). */
export function decodeFrame(buffer: Buffer): { value: unknown; used: number } {
  if (buffer.length < HEADER_BYTES) {
    throw new Error('messagepack frame is missing its length header');
  }
  const len = buffer.readUInt32BE(0);
  if (len === 0 || len > MAX_FRAME_BYTES) {
    throw new Error('messagepack frame is empty or oversized');
  }
  if (buffer.length < HEADER_BYTES + len) {
    throw new Error('messagepack frame is truncated');
  }
  const value = decodePayload(buffer.subarray(HEADER_BYTES, HEADER_BYTES + len));
  return { value, used: HEADER_BYTES + len };
}

/** Splits a bytestream into frames; calls `onFrame` for each complete message. */
export function createFrameStream(
  onFrame: FrameHandler,
  onError: (error: Error) => void = () => {},
): {
  push(chunk: Buffer): void;
  reset(): void;
  end(): void;
} {
  let pending: Buffer = Buffer.alloc(0);
  let failed = false;
  return {
    push(chunk: Buffer): void {
      if (failed) return;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      while (pending.length >= HEADER_BYTES) {
        const len = pending.readUInt32BE(0);
        if (len > MAX_FRAME_BYTES) {
          failed = true;
          pending = Buffer.alloc(0);
          onError(new RangeError(`messagepack frame exceeds ${MAX_FRAME_BYTES} bytes`));
          return;
        }
        if (pending.length < HEADER_BYTES + len) break;
        try {
          const value = decodePayload(pending.subarray(HEADER_BYTES, HEADER_BYTES + len));
          onFrame(value);
        } catch (error) {
          failed = true;
          pending = Buffer.alloc(0);
          onError(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        pending = pending.subarray(HEADER_BYTES + len);
      }
    },
    end(): void {
      if (failed || pending.length === 0) return;
      failed = true;
      const truncated =
        pending.length < HEADER_BYTES
          ? 'messagepack frame ended inside its length header'
          : 'messagepack frame ended before its declared payload was complete';
      pending = Buffer.alloc(0);
      onError(new Error(truncated));
    },
    reset(): void {
      pending = Buffer.alloc(0);
      failed = false;
    },
  };
}
