// fetch() for an address a user typed, such as an MCP server's. Same guard as
// fetchPublicPage (web-fetch.ts): every hop must be public, and the socket's
// own DNS lookup checks again. Unlike that one it takes any method and streams
// the answer, so event streams stay open. It sets no time limit: the caller's
// signal ends it.
import {
  Agent as HttpAgent,
  request as httpRequest,
  type IncomingMessage,
} from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import {
  assertPublicUrl,
  safeLookup,
  toHeaders,
  WebFetchError,
} from "./web-fetch";

const MAX_REDIRECTS = 5;
const REDIRECTS = [301, 302, 303, 307, 308];
const NO_BODY = [204, 205, 304];
// As fetch does, these don't follow a redirect to another site.
const OWN_SITE_HEADERS = ["authorization", "proxy-authorization", "cookie"];

// Own connection pools: a socket the rest of the app opened has not been
// through the address check.
const httpAgent = new HttpAgent({ keepAlive: true, timeout: 5_000 });
const httpsAgent = new HttpsAgent({ keepAlive: true, timeout: 5_000 });

// Replaced only in tests, which run their servers on this machine.
export type AddressGuard = {
  check: (url: URL) => Promise<void>;
  lookup: LookupFunction;
};

const publicOnly: AddressGuard = {
  check: (url) => assertPublicUrl(url, { anyPort: true }),
  lookup: safeLookup,
};

function send(
  url: URL,
  options: {
    method: string;
    headers: Headers;
    body: Buffer | undefined;
    signal: AbortSignal | undefined;
    lookup: LookupFunction;
  },
): Promise<IncomingMessage> {
  const secure = url.protocol === "https:";
  return new Promise((resolve, reject) => {
    const req = (secure ? httpsRequest : httpRequest)(
      url,
      {
        method: options.method,
        headers: Object.fromEntries(options.headers),
        signal: options.signal,
        lookup: options.lookup,
        agent: secure ? httpsAgent : httpAgent,
      },
      resolve,
    );
    req.on("error", reject);
    req.end(options.body);
  });
}

// We ask for plain bytes, but some servers compress anyway.
function decompressor(encoding: string | undefined) {
  switch (encoding?.toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return createGunzip();
    case "deflate":
      return createInflate();
    case "br":
      return createBrotliDecompress();
    default:
      return null;
  }
}

function toResponse(res: IncomingMessage): Response {
  const init = {
    status: res.statusCode,
    statusText: res.statusMessage,
    headers: toHeaders(res.headers),
  };
  if (NO_BODY.includes(res.statusCode ?? 0)) {
    res.resume();
    return new Response(null, init);
  }
  const decoder = decompressor(res.headers["content-encoding"]);
  // A broken stream reaches the reader; the callback only keeps it from being
  // an uncaught error as well.
  const body = decoder ? pipeline(res, decoder, () => undefined) : res;
  return new Response(
    Readable.toWeb(body) as NodeReadableStream<Uint8Array> &
      ReadableStream<Uint8Array>,
    init,
  );
}

export function createPublicFetch(guard: AddressGuard = publicOnly) {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    // Request does fetch's own work on the method, headers and body.
    const request = new Request(input, { ...init, signal: null });
    const signal = init?.signal ?? undefined;
    const headers = new Headers(request.headers);
    headers.set("accept-encoding", "identity");
    // Node sets these from the body. One typed by hand could cut the body short
    // and garble the next request on the same, shared connection.
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    if (!headers.has("user-agent")) headers.set("user-agent", "Claw/1.0");
    let method = request.method;
    let body = request.body
      ? Buffer.from(await request.arrayBuffer())
      : undefined;
    let url = new URL(request.url);

    for (let hop = 0; ; hop++) {
      await guard.check(url);
      const res = await send(url, {
        method,
        headers,
        body,
        signal,
        lookup: guard.lookup,
      });
      const status = res.statusCode ?? 0;
      const location = REDIRECTS.includes(status) && res.headers.location;
      if (!location) return toResponse(res);
      res.destroy();
      if (hop >= MAX_REDIRECTS) throw new WebFetchError("Too many redirects.");

      const next = new URL(location, url);
      if (status === 303 || (status < 303 && method === "POST")) {
        method = "GET";
        body = undefined;
        headers.delete("content-type");
      }
      if (next.origin !== url.origin) {
        for (const name of OWN_SITE_HEADERS) headers.delete(name);
      }
      url = next;
    }
  };
}

export const publicFetch = createPublicFetch();
