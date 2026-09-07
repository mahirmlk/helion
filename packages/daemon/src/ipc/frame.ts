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
  const payload = Buffer.from(encode(toMsgpack(value)));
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
  if (buffer.length < HEADER_BYTES + len) {
    throw new Error('messagepack frame is truncated');
  }
  const value = decode(buffer.subarray(HEADER_BYTES, HEADER_BYTES + len));
  return { value, used: HEADER_BYTES + len };
}

/** Splits a bytestream into frames; calls `onFrame` for each complete message. */
export function createFrameStream(onFrame: FrameHandler): {
  push(chunk: Buffer): void;
  reset(): void;
} {
  let pending: Buffer = Buffer.alloc(0);
  return {
    push(chunk: Buffer): void {
      // Guard against a corrupt/huge length prefix pinning memory forever.
      if (pending.length > MAX_FRAME_BYTES + HEADER_BYTES) {
        pending = Buffer.alloc(0);
      }
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      while (pending.length >= HEADER_BYTES) {
        const len = pending.readUInt32BE(0);
        if (len > MAX_FRAME_BYTES) {
          // Oversized claim — drop this header and resync rather than buffering forever.
          pending = pending.subarray(HEADER_BYTES);
          continue;
        }
        if (pending.length < HEADER_BYTES + len) break;
        try {
          const value = decode(pending.subarray(HEADER_BYTES, HEADER_BYTES + len));
          onFrame(value);
        } catch {
          // Skip malformed frames; keep the stream alive.
        }
        pending = pending.subarray(HEADER_BYTES + len);
      }
    },
    reset(): void {
      pending = Buffer.alloc(0);
    },
  };
}
