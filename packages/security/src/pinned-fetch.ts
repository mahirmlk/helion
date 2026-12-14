import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { IncomingMessage, RequestOptions } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { type FetchLike, type UrlGuardOptions, assertAllowedUrl, isBlockedHost } from './ssrf.js';

export type PinnedFetchOptions = {
  resolve?: (hostname: string) => Promise<LookupAddress[]>;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  guard?: UrlGuardOptions;
};

const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Resolve, validate, and pin every outbound connection to its checked IP. */
export function pinnedFetch(options: PinnedFetchOptions = {}): FetchLike {
  const resolve = options.resolve ?? resolveHost;
  const maxRequestBytes = options.maxRequestBytes ?? MAX_REQUEST_BYTES;
  const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const guard = options.guard ?? {};
  return async (input, init) => {
    const overrideUrl = (init as (RequestInit & { url?: string }) | undefined)?.url;
    const source = overrideUrl ?? input;
    const request = new Request(source, init);
    const url = new URL(request.url);
    assertAllowedUrl(url, 'request target', guard);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('request URL must use HTTP or HTTPS');
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolve(hostname);
    if (addresses.length === 0 || addresses.some(({ address }) => isBlockedHost(address, guard))) {
      throw new Error(`DNS target for ${hostname} is not allowed`);
    }
    const body = await readRequestBody(request, maxRequestBytes);
    return sendPinnedRequest(url, request, addresses, body, maxResponseBytes);
  };
}

async function resolveHost(hostname: string): Promise<LookupAddress[]> {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  return addresses;
}

async function readRequestBody(request: Request, limit: number): Promise<Uint8Array | undefined> {
  if (request.body === null) return undefined;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error(`request body exceeds ${limit} bytes`);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function sendPinnedRequest(
  url: URL,
  request: Request,
  addresses: LookupAddress[],
  body: Uint8Array | undefined,
  maxResponseBytes: number,
): Promise<Response> {
  const selected = addresses[0];
  if (!selected) throw new Error('DNS lookup returned no dialable address');
  const pinnedLookup: LookupFunction = (_hostname, lookupOptions, callback) => {
    if (typeof lookupOptions === 'object' && lookupOptions.all) {
      callback(null, addresses);
    } else {
      callback(null, selected.address, selected.family);
    }
  };
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name] = value;
  });
  const requestOptions: RequestOptions = {
    method: request.method,
    headers,
    lookup: pinnedLookup,
    ...(url.protocol === 'https:' ? { servername: hostnameForTls(url) } : {}),
    signal: request.signal,
  };
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = transport(url, requestOptions, resolve);
    outgoing.once('error', reject);
    if (body !== undefined) outgoing.write(body);
    outgoing.end();
  });
  const responseHeaders = new Headers();
  for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
    const name = incoming.rawHeaders[index];
    const value = incoming.rawHeaders[index + 1];
    if (name !== undefined && value !== undefined) responseHeaders.append(name, value);
  }
  const status = incoming.statusCode ?? 502;
  const hasNoBody = request.method === 'HEAD' || status === 204 || status === 205 || status === 304;
  if (hasNoBody) {
    incoming.resume();
  }
  const responseBody = hasNoBody
    ? null
    : responseBodyStream(incoming, responseHeaders, maxResponseBytes);
  return new Response(responseBody, {
    status,
    ...(incoming.statusMessage === undefined ? {} : { statusText: incoming.statusMessage }),
    headers: responseHeaders,
  });
}

function responseBodyStream(
  response: IncomingMessage,
  headers: Headers,
  limit: number,
): ReadableStream<Uint8Array> {
  const isEventStream = headers.get('content-type')?.toLowerCase().startsWith('text/event-stream');
  const iterator: AsyncIterator<unknown> = response[Symbol.asyncIterator]();
  let total = 0;
  let eventBytes = 0;
  let lineBytes = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next: IteratorResult<unknown> = await iterator.next();
        if (next.done) {
          controller.close();
          return;
        }
        const chunk =
          typeof next.value === 'string' ? new TextEncoder().encode(next.value) : next.value;
        if (!(chunk instanceof Uint8Array)) {
          controller.error(new Error('HTTP response stream yielded a non-byte chunk'));
          return;
        }
        if (!isEventStream) {
          total += chunk.byteLength;
          if (total > limit) {
            const error = new Error(`response body exceeds ${limit} bytes`);
            response.destroy(error);
            controller.error(error);
            return;
          }
        } else {
          for (const byte of chunk) {
            eventBytes += 1;
            if (eventBytes > limit) {
              const error = new Error(`response event exceeds ${limit} bytes`);
              response.destroy(error);
              controller.error(error);
              return;
            }
            if (byte === 0x0a) {
              if (lineBytes === 0) eventBytes = 0;
              lineBytes = 0;
            } else if (byte !== 0x0d) {
              lineBytes += 1;
            }
          }
        }
        controller.enqueue(chunk);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      response.destroy(reason instanceof Error ? reason : undefined);
    },
  });
}

function hostnameForTls(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}
