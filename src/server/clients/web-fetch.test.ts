import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dns = vi.hoisted(() => ({
  lookup: vi.fn<(host: string) => Promise<Array<{ address: string }>>>(),
}));
vi.mock("node:dns/promises", () => ({ lookup: dns.lookup }));

import {
  fetchPublicPage,
  htmlToText,
  isPrivateAddress,
  WebFetchError,
} from "./web-fetch";

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset();
  dns.lookup.mockReset();
  dns.lookup.mockResolvedValue([{ address: "93.184.216.34" }]);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function page(body: string, type = "text/html; charset=utf-8", status = 200) {
  return new Response(body, { status, headers: { "content-type": type } });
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
});

describe("fetchPublicPage", () => {
  it("returns extracted text for an HTML page", async () => {
    fetchMock.mockResolvedValueOnce(
      page("<title>Docs</title><main><p>Hello world</p></main>"),
    );
    const result = await fetchPublicPage("https://example.com/docs");
    expect(result).toMatchObject({
      kind: "text",
      title: "Docs",
      text: "Hello world",
      finalUrl: "https://example.com/docs",
    });
    expect(fetchMock.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("returns a PDF as a file for HydraDB to parse", async () => {
    fetchMock.mockResolvedValueOnce(page("%PDF-1.7", "application/pdf"));
    const result = await fetchPublicPage("https://example.com/files/deck.pdf");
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
    ["not a url", "valid link"],
  ])("rejects %s", async (url, message) => {
    await expect(fetchPublicPage(url)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects hosts that resolve to a private address", async () => {
    dns.lookup.mockResolvedValueOnce([{ address: "10.0.0.5" }]);
    await expect(
      fetchPublicPage("https://intranet.example.com/"),
    ).rejects.toThrow(WebFetchError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a public host with any private address in its records", async () => {
    dns.lookup.mockResolvedValueOnce([
      { address: "93.184.216.34" },
      { address: "127.0.0.1" },
    ]);
    await expect(fetchPublicPage("https://mixed.example.com/")).rejects.toThrow(
      "isn't publicly reachable",
    );
  });

  it("re-checks redirect targets before following them", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      }),
    );
    await expect(fetchPublicPage("https://example.com/go")).rejects.toThrow(
      "isn't publicly reachable",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows a safe redirect", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, { status: 301, headers: { location: "/new" } }),
      )
      .mockResolvedValueOnce(page("<p>moved</p>", "text/html"));
    const result = await fetchPublicPage("https://example.com/old");
    expect(result).toMatchObject({ finalUrl: "https://example.com/new" });
  });

  it("refuses bodies over the size cap", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("x", {
        headers: {
          "content-type": "text/html",
          "content-length": String(9 * 1024 * 1024),
        },
      }),
    );
    await expect(fetchPublicPage("https://example.com/big")).rejects.toThrow(
      "too large",
    );
  });

  it("refuses content types it can't turn into knowledge", async () => {
    fetchMock.mockResolvedValueOnce(page("PK...", "application/zip"));
    await expect(fetchPublicPage("https://example.com/a.zip")).rejects.toThrow(
      "upload the file instead",
    );
  });

  it("reports non-2xx answers", async () => {
    fetchMock.mockResolvedValueOnce(page("nope", "text/html", 404));
    await expect(
      fetchPublicPage("https://example.com/missing"),
    ).rejects.toThrow("answered 404");
  });
});
