// Fetches a user-supplied public URL for knowledge ingestion.
//
// The server fetches on the user's behalf, so this is an SSRF surface: every
// hop (including redirects) must resolve only to public addresses, only
// http(s) on the default ports is allowed, and the body is size- and
// time-capped. The address check runs inside the socket's own DNS lookup
// (safeLookup), so the address that was validated is the address connected
// to - a DNS answer that flips to an internal IP between check and connect
// (rebinding) is refused at connect time.
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
// Total across every redirect hop, so the slowest chain still leaves room for
// the HydraDB write inside the request's time limit.
const FETCH_TOTAL_MS = 25_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
// Plenty for a long article; keeps one page from dominating the index.
const MAX_TEXT_CHARS = 300_000;
const USER_AGENT = "Claw/1.0 (knowledge ingestion)";

export class WebFetchError extends Error {}

export class PrivateAddressError extends WebFetchError {
  constructor() {
    super("That address isn't publicly reachable.");
  }
}

export type FetchedPage =
  | {
      kind: "text";
      finalUrl: string;
      title: string;
      text: string;
      // The page has more than this.
      clipped: boolean;
    }
  | {
      kind: "file";
      finalUrl: string;
      title: string;
      fileName: string;
      mimeType: string;
      file: Blob;
    };

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family === 6) return isPrivateIpv6(address);
  // Not an IP literal at all - refuse rather than guess.
  return true;
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  const [a = 0, b = 0, c = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPrivateIpv6(address: string): boolean {
  const lower = address.toLowerCase();
  // IPv4-mapped (::ffff:10.0.0.1) - judge by the embedded v4 address.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  return (
    lower === "::" ||
    lower === "::1" ||
    /^f[cd]/.test(lower) ||
    /^fe[89ab]/.test(lower) ||
    lower.startsWith("ff") ||
    lower.startsWith("64:ff9b:") ||
    lower.startsWith("2001:db8:") ||
    lower.startsWith("::ffff:")
  );
}

// anyPort: also ports from 1024 up, which MCP servers use. The low ones (mail,
// remote login) stay shut.
export async function assertPublicUrl(
  url: URL,
  { anyPort = false } = {},
): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WebFetchError("Only http and https links can be ingested.");
  }
  if (url.username || url.password) {
    throw new WebFetchError("Links with embedded credentials aren't allowed.");
  }
  const highPort = anyPort && Number(url.port) >= 1024;
  if (!["", "80", "443"].includes(url.port) && !highPort) {
    throw new WebFetchError("Only standard web ports (80/443) are allowed.");
  }

  // URL keeps IPv6 literals bracketed.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  ) {
    throw new PrivateAddressError();
  }

  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => {
        throw new WebFetchError(`Couldn't resolve ${host}.`);
      });

  if (
    addresses.length === 0 ||
    addresses.some((a) => isPrivateAddress(a.address))
  ) {
    throw new PrivateAddressError();
  }
}

const TOO_LARGE = "That page is too large to ingest (over 8 MB).";

// DNS for the socket itself: refuse to hand back any private address, so the
// connection can only go where the check allowed.
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, verbatim: true }).then(
    (addresses) => {
      if (
        addresses.length === 0 ||
        addresses.some((a) => isPrivateAddress(a.address))
      ) {
        callback(new PrivateAddressError(), "", 4);
        return;
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        const [first] = addresses;
        callback(null, first!.address, first!.family);
      }
    },
    () => callback(new WebFetchError(`Couldn't resolve ${hostname}.`), "", 4),
  );
};

export interface RawResponse {
  status: number;
  headers: Headers;
  body: Uint8Array<ArrayBuffer>;
}

// One HTTP hop. Injectable so tests don't open sockets.
export type Transport = (
  url: URL,
  headers: Record<string, string>,
  timeoutMs: number,
) => Promise<RawResponse>;

export function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

function decode(body: Buffer, encoding: string | null): Buffer {
  // Redirects and empty responses can still carry a Content-Encoding header.
  if (body.length === 0) return body;
  // We ask for identity, but some servers compress anyway. Cap the inflated
  // size too, or a small compressed body could expand without limit.
  const opts = { maxOutputLength: MAX_BODY_BYTES };
  try {
    switch (encoding?.toLowerCase()) {
      case "gzip":
      case "x-gzip":
        return gunzipSync(body, opts);
      case "deflate":
        return inflateSync(body, opts);
      case "br":
        return brotliDecompressSync(body, opts);
      default:
        return body;
    }
  } catch (err) {
    if (err instanceof RangeError) throw new WebFetchError(TOO_LARGE);
    throw new WebFetchError("Couldn't decode that page.");
  }
}

export const nodeTransport: Transport = (url, headers, timeoutMs) =>
  new Promise<RawResponse>((resolve, reject) => {
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(
      url,
      { method: "GET", headers, lookup: safeLookup },
      (res) => {
        const declared = Number(res.headers["content-length"] ?? "0");
        if (declared > MAX_BODY_BYTES) {
          res.destroy();
          reject(new WebFetchError(TOO_LARGE));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BODY_BYTES) {
            res.destroy();
            reject(new WebFetchError(TOO_LARGE));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          clearTimeout(timer);
          try {
            const headersOut = toHeaders(res.headers);
            const body = decode(
              Buffer.concat(chunks),
              headersOut.get("content-encoding"),
            );
            resolve({
              status: res.statusCode ?? 0,
              headers: headersOut,
              body: new Uint8Array(body),
            });
          } catch (err) {
            reject(
              err instanceof WebFetchError
                ? err
                : new WebFetchError("Couldn't read that page."),
            );
          }
        });
        res.on("error", () =>
          reject(new WebFetchError(`Couldn't read ${url.hostname}.`)),
        );
      },
    );
    const timer = setTimeout(
      () =>
        req.destroy(
          new WebFetchError(`${url.hostname} took too long to answer.`),
        ),
      timeoutMs,
    );
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(
        err instanceof WebFetchError
          ? err
          : new WebFetchError(`Couldn't reach ${url.hostname}.`),
      );
    });
    req.end();
  });

export async function fetchPublicPage(
  rawUrl: string,
  transport: Transport = nodeTransport,
): Promise<FetchedPage> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new WebFetchError("That doesn't look like a valid link.");
  }

  const deadline = Date.now() + FETCH_TOTAL_MS;
  for (let hop = 0; ; hop++) {
    await assertPublicUrl(url);
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new WebFetchError(`${url.hostname} took too long to answer.`);
    }

    // Every hop goes through the pinned transport; redirects are followed by
    // this loop, never automatically, so each target is re-checked first.
    const res = await transport(
      url,
      {
        "User-Agent": USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,text/plain,text/markdown,application/pdf;q=0.9,*/*;q=0.5",
        "Accept-Encoding": "identity",
      },
      Math.min(FETCH_TIMEOUT_MS, remaining),
    );

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new WebFetchError("The link redirected nowhere.");
      if (hop >= MAX_REDIRECTS) throw new WebFetchError("Too many redirects.");
      url = new URL(location, url);
      continue;
    }

    if (res.status < 200 || res.status >= 300) {
      throw new WebFetchError(`${url.hostname} answered ${res.status}.`);
    }

    const mimeType = (res.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const bytes = res.body;
    const finalUrl = url.toString();
    // "" for a trailing slash, which must fall back too.
    const lastSegment = url.pathname.split("/").pop() ?? "";

    if (mimeType === "application/pdf") {
      const fileName = decodeURIComponent(
        lastSegment.length > 0 ? lastSegment : "document.pdf",
      );
      return {
        kind: "file",
        finalUrl,
        title: fileName,
        fileName: fileName.toLowerCase().endsWith(".pdf")
          ? fileName
          : `${fileName}.pdf`,
        mimeType,
        file: new Blob([bytes], { type: mimeType }),
      };
    }

    const body = new TextDecoder().decode(bytes);

    if (mimeType === "text/html" || mimeType === "application/xhtml+xml") {
      const { title, text } = htmlToText(body);
      return {
        kind: "text",
        finalUrl,
        title: title || url.hostname,
        text: text.slice(0, MAX_TEXT_CHARS),
        clipped: text.length > MAX_TEXT_CHARS,
      };
    }

    if (
      mimeType.startsWith("text/") ||
      mimeType === "application/json" ||
      mimeType === ""
    ) {
      return {
        kind: "text",
        finalUrl,
        title: lastSegment.length > 0 ? lastSegment : url.hostname,
        text: body.slice(0, MAX_TEXT_CHARS),
        clipped: body.length > MAX_TEXT_CHARS,
      };
    }

    throw new WebFetchError(
      `Can't ingest ${mimeType} content from a link - upload the file instead.`,
    );
  }
}

// Left out with everything in them.
const HIDDEN_TAGS = new Set(
  "script style noscript svg template iframe head title nav footer".split(" "),
);
// A new line where one of these ends.
const BLOCK_TAGS = new Set(
  "p div section article header main aside li tr h1 h2 h3 h4 h5 h6 blockquote pre table ul ol".split(
    " ",
  ),
);

// Goes through the page once, from front to back: a page made to be slow (a
// million tags that never end) costs no more than an ordinary one.
function withoutTags(html: string): string {
  const out: string[] = [];
  const neverClosed = new Set<string>();
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    const close = open < 0 ? -1 : html.indexOf(">", open + 1);
    if (close < 0) break;
    out.push(html.slice(at, open));
    at = close + 1;

    const comment = html.startsWith("<!--", open);
    const [, slash, word = ""] =
      /^<(\/?)([a-z][a-z0-9-]*)/i.exec(
        html.slice(open, Math.min(close, open + 40)),
      ) ?? [];
    const name = comment ? "!--" : word.toLowerCase();
    if (
      (comment || (!slash && HIDDEN_TAGS.has(name))) &&
      !neverClosed.has(name)
    ) {
      const end = comment ? /-->/g : new RegExp(`</${name}\\s*>`, "gi");
      end.lastIndex = comment ? open + 4 : at;
      if (end.test(html)) at = end.lastIndex;
      else neverClosed.add(name);
      out.push(" ");
    } else if (slash) {
      out.push(BLOCK_TAGS.has(name) ? "\n" : " ");
    } else if (/^h[1-6]$/.test(name)) {
      out.push(`\n${"#".repeat(Number(name[1]))} `);
    } else if (name === "li") {
      out.push("\n- ");
    } else {
      out.push(name === "br" || name === "hr" ? "\n" : " ");
    }
  }
  out.push(html.slice(at));
  return out.join("");
}

function titleOf(html: string): string {
  const open = html.search(/<title[\s>]/i);
  const start = open < 0 ? -1 : html.indexOf(">", open) + 1;
  if (start <= 0) return "";
  const length = html.slice(start).search(/<\/title/i);
  return length < 0 ? "" : html.slice(start, start + length);
}

// Readable text from HTML. Not a sanitizer: the output is only ever indexed
// as plain text, never rendered, so a rough structural pass is enough.
export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(titleOf(html)).replace(/\s+/g, " ").trim();
  const text = decodeEntities(withoutTags(html))
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, text };
}

// Names of characters that follow each other in Unicode, from the first one on.
const inOrder = (first: string, names: string): [string, string][] =>
  names
    .split(" ")
    .map((name, i) => [name, String.fromCodePoint(first.codePointAt(0)! + i)]);

// The ones an editor writes for what people type: every letter of Western
// Europe, Greek, and the usual signs.
const NAMED_ENTITIES = new Map<string, string>([
  ...inOrder(
    "¡",
    "iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml",
  ),
  ...inOrder(
    "Α",
    "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho",
  ),
  ...inOrder("Σ", "Sigma Tau Upsilon Phi Chi Psi Omega"),
  ...inOrder(
    "α",
    "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega",
  ),
  ...Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ensp: " ",
    emsp: " ",
    thinsp: " ",
    // Where a word may be broken.
    shy: "",
    OElig: "Œ",
    oelig: "œ",
    Scaron: "Š",
    scaron: "š",
    Yuml: "Ÿ",
    euro: "€",
    trade: "™",
    bull: "•",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    rsquo: "’",
    lsquo: "‘",
    sbquo: "‚",
    rdquo: "”",
    ldquo: "“",
    bdquo: "„",
    rsaquo: "›",
    lsaquo: "‹",
    larr: "←",
    rarr: "→",
    minus: "−",
    le: "≤",
    ge: "≥",
    ne: "≠",
    asymp: "≈",
    infin: "∞",
  }),
]);

export function decodeEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z\d]*);/gi,
    (match, body: string) => {
      if (body.startsWith("#")) {
        const code =
          body[1] === "x" || body[1] === "X"
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      // Their case says which letter it is (Uuml, uuml); a few are also written
      // in capitals only (AMP).
      return (
        NAMED_ENTITIES.get(body) ??
        NAMED_ENTITIES.get(body.toLowerCase()) ??
        match
      );
    },
  );
}
