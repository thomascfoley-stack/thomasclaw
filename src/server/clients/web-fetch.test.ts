import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

const dns = vi.hoisted(() => ({
  lookup:
    vi.fn<
      (host: string) => Promise<Array<{ address: string; family: number }>>
    >(),
}));
vi.mock("node:dns/promises", () => ({ lookup: dns.lookup }));

import {
  fetchPublicPage,
  htmlToText,
  isPrivateAddress,
  nodeTransport,
  safeLookup,
  WebFetchError,
  type RawResponse,
} from "./web-fetch";

type TransportCall = [
  url: URL,
  headers: Record<string, string>,
  timeoutMs: number,
];
const transport = vi.fn<(...args: TransportCall) => Promise<RawResponse>>();

beforeEach(() => {
  transport.mockReset();
  dns.lookup.mockReset();
  dns.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

function page(
  body: string,
  type = "text/html; charset=utf-8",
  status = 200,
  extra: Record<string, string> = {},
): RawResponse {
  return {
    status,
    headers: new Headers({ "content-type": type, ...extra }),
    body: new Uint8Array(new TextEncoder().encode(body)),
  };
}

function redirect(location: string, status = 302): RawResponse {
  return { status, headers: new Headers({ location }), body: new Uint8Array() };
}

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:10.0.0.1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each([
    "93.184.216.34",
    "8.8.8.8",
    "172.32.0.1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows %s", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe("htmlToText", () => {
  it("keeps the title and readable text, drops scripts and chrome", () => {
    const { title, text } = htmlToText(`
      <html><head><title>Pricing &amp; Plans</title><style>.x{}</style></head>
      <body>
        <nav>Home | About</nav>
        <h1>Plans</h1>
        <p>Starter is <b>$29</b>.</p>
        <ul><li>Pro</li><li>Enterprise</li></ul>
        <script>alert("x")</script>
        <footer>© 2026</footer>
      </body></html>`);

    expect(title).toBe("Pricing & Plans");
    expect(text).toContain("# Plans");
    expect(text).toContain("Starter is $29 .");
    expect(text).toContain("- Pro");
    expect(text).toContain("- Enterprise");
    expect(text).not.toContain("alert");
    expect(text).not.toContain("Home | About");
    expect(text).not.toContain("©");
  });

  it("decodes numeric entities and leaves unknown ones alone", () => {
    expect(htmlToText("<p>&#8364;5 &#x2014; &bogus;</p>").text).toBe(
      "€5 — &bogus;",
    );
  });

  it("decodes the letters and signs that editors write by name", () => {
    expect(
      htmlToText(
        "<title>Caf&eacute; M&uuml;ller</title><p>&Uuml;ber gr&uuml;ne &Eacute;tudes, &szlig; &Ntilde; &yuml;: &euro;79 &amp; &pound;5 &frac12; m&sup2; &copy;&nbsp;&AMP; &alpha;&Omega;&sigmaf; Donau&shy;dampf &bogus1;</p>",
      ),
    ).toEqual({
      title: "Café Müller",
      text: "Über grüne Études, ß Ñ ÿ: €79 & £5 ½ m² © & αΩς Donaudampf &bogus1;",
    });
  });

  it("takes time in proportion to the page, whatever is left open in it", () => {
    const started = Date.now();
    for (const piece of ["<!--", "<script ", "<title>", "<a <", "&#"]) {
      htmlToText(piece.repeat(1_000_000));
    }
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("fetchPublicPage", () => {
  it("returns extracted text for an HTML page", async () => {
    transport.mockResolvedValueOnce(
      page("<title>Docs</title><main><p>Hello world</p></main>"),
    );
    const result = await fetchPublicPage("https://example.com/docs", transport);
    expect(result).toMatchObject({
      kind: "text",
      title: "Docs",
      text: "Hello world",
      finalUrl: "https://example.com/docs",
    });
    expect(transport.mock.calls[0]![1]).toMatchObject({
      "Accept-Encoding": "identity",
    });
  });

  it("says when a page has more text than is returned", async () => {
    transport.mockResolvedValueOnce(page("<p>Short</p>"));
    expect(
      await fetchPublicPage("https://example.com/a", transport),
    ).toMatchObject({ clipped: false });
    transport.mockResolvedValueOnce(page(`<p>${"word ".repeat(70_000)}</p>`));
    const long = await fetchPublicPage("https://example.com/b", transport);
    expect(long).toMatchObject({ clipped: true });
  });

  it("returns a PDF as a file, with its text still in it", async () => {
    transport.mockResolvedValueOnce(page("%PDF-1.7", "application/pdf"));
    const result = await fetchPublicPage(
      "https://example.com/files/deck.pdf",
      transport,
    );
    expect(result).toMatchObject({
      kind: "file",
      fileName: "deck.pdf",
      mimeType: "application/pdf",
    });
  });

  it.each([
    ["ftp://example.com/file", "Only http and https"],
    ["https://user:pw@example.com/", "embedded credentials"],
    ["https://example.com:8080/", "standard web ports"],
    ["http://localhost/admin", "isn't publicly reachable"],
    ["http://127.0.0.1/", "isn't publicly reachable"],
    ["http://[::1]/", "isn't publicly reachable"],
    ["not a url", "valid link"],
  ])("rejects %s", async (url, message) => {
    await expect(fetchPublicPage(url, transport)).rejects.toThrow(message);
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects hosts that resolve to a private address", async () => {
    dns.lookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
    await expect(
      fetchPublicPage("https://intranet.example.com/", transport),
    ).rejects.toThrow(WebFetchError);
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects a public host with any private address in its records", async () => {
    dns.lookup.mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(
      fetchPublicPage("https://mixed.example.com/", transport),
    ).rejects.toThrow("isn't publicly reachable");
  });

  it("re-checks redirect targets before following them", async () => {
    transport.mockResolvedValueOnce(
      redirect("http://169.254.169.254/latest/meta-data"),
    );
    await expect(
      fetchPublicPage("https://example.com/go", transport),
    ).rejects.toThrow("isn't publicly reachable");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("follows a safe relative redirect", async () => {
    transport
      .mockResolvedValueOnce(redirect("/new", 301))
      .mockResolvedValueOnce(page("<p>moved</p>", "text/html"));
    const result = await fetchPublicPage("https://example.com/old", transport);
    expect(result).toMatchObject({ finalUrl: "https://example.com/new" });
  });

  it("stops after too many redirects", async () => {
    transport.mockResolvedValue(redirect("/loop"));
    await expect(
      fetchPublicPage("https://example.com/loop", transport),
    ).rejects.toThrow("Too many redirects");
  });

  it("shares one time budget across all redirect hops", async () => {
    transport.mockResolvedValueOnce(redirect("/next"));
    transport.mockResolvedValueOnce(page("<p>ok</p>"));
    await fetchPublicPage("https://example.com/a", transport);
    const [first, second] = transport.mock.calls.map((c) => c[2]);
    expect(first).toBeLessThanOrEqual(15_000);
    expect(second).toBeLessThanOrEqual(first!);
  });

  it("refuses content types it can't turn into knowledge", async () => {
    transport.mockResolvedValueOnce(page("PK...", "application/zip"));
    await expect(
      fetchPublicPage("https://example.com/a.zip", transport),
    ).rejects.toThrow("upload the file instead");
  });

  it("reports non-2xx answers", async () => {
    transport.mockResolvedValueOnce(page("nope", "text/html", 404));
    await expect(
      fetchPublicPage("https://example.com/missing", transport),
    ).rejects.toThrow("answered 404");
  });

  it("propagates the transport's own refusals", async () => {
    transport.mockRejectedValueOnce(
      new WebFetchError("That page is too large to ingest (over 8 MB)."),
    );
    await expect(
      fetchPublicPage("https://example.com/big", transport),
    ).rejects.toThrow("too large");
  });
});

describe("safeLookup (the socket's own DNS)", () => {
  function run(host: string, all: boolean) {
    return new Promise<{
      err: Error | null;
      address: unknown;
      family?: number;
    }>((resolve) => {
      safeLookup(host, { all }, (err, address, family) =>
        resolve({ err, address, family }),
      );
    });
  }

  it("hands the socket a public address", async () => {
    await expect(run("example.com", false)).resolves.toEqual({
      err: null,
      address: "93.184.216.34",
      family: 4,
    });
  });

  it("returns every address when the socket asks for all", async () => {
    const { err, address } = await run("example.com", true);
    expect(err).toBeNull();
    expect(address).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("refuses at connect time when DNS now answers with a private IP (rebinding)", async () => {
    dns.lookup.mockResolvedValueOnce([{ address: "10.0.0.7", family: 4 }]);
    const { err } = await run("rebind.example.com", false);
    expect(err).toBeInstanceOf(WebFetchError);
    expect(err?.message).toContain("isn't publicly reachable");
  });

  it("refuses a name that doesn't resolve", async () => {
    dns.lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    const { err } = await run("nope.invalid", false);
    expect(err).toBeInstanceOf(WebFetchError);
  });
});

describe("nodeTransport (real sockets, local server)", () => {
  // IP-literal hosts skip DNS, so the transport can reach this loopback
  // server directly; fetchPublicPage's own pre-check is what refuses such
  // URLs in production, and is covered above.
  let server: Server;
  let base: string;
  const routes = new Map<string, (res: ServerResponse) => void>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const handler = routes.get(req.url ?? "");
      if (handler) handler(res);
      else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("decodes a gzip body even though we asked for identity", async () => {
    routes.set("/gz", (res) => {
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-encoding": "gzip",
      });
      res.end(gzipSync(Buffer.from("hello compressed")));
    });
    const out = await nodeTransport(new URL(`${base}/gz`), {}, 5000);
    expect(new TextDecoder().decode(out.body)).toBe("hello compressed");
    expect(out.status).toBe(200);
  });

  it("caps the inflated size of a compressed body (zip bomb)", async () => {
    routes.set("/bomb", (res) => {
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-encoding": "gzip",
      });
      res.end(gzipSync(Buffer.alloc(9 * 1024 * 1024)));
    });
    await expect(
      nodeTransport(new URL(`${base}/bomb`), {}, 5000),
    ).rejects.toThrow("too large");
  });

  it("stops reading a body past the size cap", async () => {
    routes.set("/big", (res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(Buffer.alloc(9 * 1024 * 1024));
    });
    await expect(
      nodeTransport(new URL(`${base}/big`), {}, 5000),
    ).rejects.toThrow("too large");
  });

  it("decodes an empty gzip-labelled body (e.g. a redirect) without failing", async () => {
    routes.set("/empty", (res) => {
      res.writeHead(302, { location: "/x", "content-encoding": "gzip" }).end();
    });
    const out = await nodeTransport(new URL(`${base}/empty`), {}, 5000);
    expect(out.status).toBe(302);
  });

  it("gives up at the per-hop timeout", async () => {
    routes.set("/slow", () => {
      // Never answers.
    });
    await expect(
      nodeTransport(new URL(`${base}/slow`), {}, 200),
    ).rejects.toThrow("took too long");
  });

  it("does not follow redirects itself", async () => {
    routes.set("/r", (res) => {
      res.writeHead(302, { location: "http://10.0.0.1/" }).end();
    });
    const out = await nodeTransport(new URL(`${base}/r`), {}, 5000);
    expect(out.status).toBe(302);
    expect(out.headers.get("location")).toBe("http://10.0.0.1/");
  });
});
