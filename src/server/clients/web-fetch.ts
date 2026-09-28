// Fetches a user-supplied public URL for knowledge ingestion.
//
// The server fetches on the user's behalf, so this is an SSRF surface: every
// hop (including redirects) must resolve only to public addresses, only
// http(s) on the default ports is allowed, and the body is size- and
// time-capped. Residual risk: DNS can change between our lookup and fetch's
// own (rebinding). Closing that fully needs a pinned-IP dispatcher; the
// checks here stop the ordinary cases (localhost, RFC 1918, link-local
// metadata endpoints, redirects into them).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
// Plenty for a long article; keeps one page from dominating the index.
const MAX_TEXT_CHARS = 300_000;
const USER_AGENT = "TrustClawBot/1.0 (knowledge ingestion)";

export class WebFetchError extends Error {}

export type FetchedPage =
  | { kind: "text"; finalUrl: string; title: string; text: string }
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

async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WebFetchError("Only http and https links can be ingested.");
  }
  if (url.username || url.password) {
    throw new WebFetchError("Links with embedded credentials aren't allowed.");
  }
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    throw new WebFetchError("Only standard web ports (80/443) are allowed.");
  }

  // URL keeps IPv6 literals bracketed.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  ) {
    throw new WebFetchError("That address isn't publicly reachable.");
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
    throw new WebFetchError("That address isn't publicly reachable.");
  }
}

async function readCapped(res: Response): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    throw new WebFetchError("That page is too large to ingest (over 8 MB).");
  }
  if (!res.body) return new Uint8Array();

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new WebFetchError("That page is too large to ingest (over 8 MB).");
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function fetchPublicPage(rawUrl: string): Promise<FetchedPage> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new WebFetchError("That doesn't look like a valid link.");
  }

  for (let hop = 0; ; hop++) {
    await assertPublicUrl(url);

    let res: Response;
    try {
      res = await fetch(url, {
        // Manual so every redirect target is re-checked before we follow it.
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,text/plain,text/markdown,application/pdf;q=0.9,*/*;q=0.5",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new WebFetchError(`Couldn't reach ${url.hostname}.`);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new WebFetchError("The link redirected nowhere.");
      if (hop >= MAX_REDIRECTS) throw new WebFetchError("Too many redirects.");
      url = new URL(location, url);
      continue;
    }

    if (!res.ok) {
      throw new WebFetchError(`${url.hostname} answered ${res.status}.`);
    }

    const mimeType = (res.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const bytes = await readCapped(res);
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
      };
    }

    throw new WebFetchError(
      `Can't ingest ${mimeType} content from a link - upload the file instead.`,
    );
  }
}

// Readable text from HTML. Not a sanitizer: the output is only ever indexed
// as plain text, never rendered, so a rough structural pass is enough.
export function htmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decodeEntities(titleMatch?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|svg|template|iframe|head|title|nav|footer)\b[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(
      /<h([1-6])\b[^>]*>/gi,
      (_m, level: string) => `\n${"#".repeat(Number(level))} `,
    )
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(
      /<\/(p|div|section|article|header|main|aside|li|tr|h[1-6]|blockquote|pre|table|ul|ol)>/gi,
      "\n",
    )
    .replace(/<[^>]+>/g, " ");

  const text = decodeEntities(stripped)
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, text };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

function decodeEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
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
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    },
  );
}
