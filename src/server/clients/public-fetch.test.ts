import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPublicFetch, publicFetch } from "./public-fetch";
import {
  assertPublicUrl,
  PrivateAddressError,
  safeLookup,
} from "./web-fetch";

// Servers run on this machine, so "*.test" names stand in for public ones.
// Every other address goes through the real guard.
const testLookup: LookupFunction = (host, options, callback) => {
  if (!host.endsWith(".test")) return safeLookup(host, options, callback);
  if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(null, "127.0.0.1", 4);
};
const testFetch = createPublicFetch({
  check: (url) =>
    url.hostname.endsWith(".test")
      ? Promise.resolve()
      : assertPublicUrl(url, { anyPort: true }),
  lookup: testLookup,
});

const servers: Server[] = [];
async function serve(listener: RequestListener): Promise<number> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

describe("publicFetch", () => {
  it("never reaches this machine or a private network", async () => {
    const hit = vi.fn<RequestListener>((_req, res) => res.end("secret"));
    const port = await serve(hit);
    for (const host of ["127.0.0.1", "localhost", "[::1]", "127.1"]) {
      await expect(publicFetch(`http://${host}:${port}/mcp`)).rejects.toThrow(
        PrivateAddressError,
      );
    }
    for (const host of ["169.254.169.254", "10.0.0.1", "db.internal"]) {
      await expect(publicFetch(`https://${host}/mcp`)).rejects.toThrow(
        PrivateAddressError,
      );
    }
    expect(hit).not.toHaveBeenCalled();
  });

  it("keeps mail and login ports shut", async () => {
    await expect(publicFetch("https://93.184.216.34:25/")).rejects.toThrow(
      "standard web ports",
    );
  });

  it("does not follow a redirect to a private address", async () => {
    const hit = vi.fn<RequestListener>((_req, res) => res.end("secret"));
    const inside = await serve(hit);
    for (const status of [302, 307]) {
      const port = await serve((_req, res) => {
        res.writeHead(status, { location: `http://127.0.0.1:${inside}/` });
        res.end();
      });
      await expect(
        testFetch(`http://mcp.test:${port}/`, { method: "POST", body: "{}" }),
      ).rejects.toThrow(PrivateAddressError);
    }
    expect(hit).not.toHaveBeenCalled();
  });

  it("stops after a few redirects", async () => {
    const port = await serve((_req, res) => {
      res.writeHead(302, { location: "/again" });
      res.end();
    });
    await expect(testFetch(`http://mcp.test:${port}/`)).rejects.toThrow(
      "Too many redirects",
    );
  });

  it("repeats a 307 in full, without the token on another site", async () => {
    const seen: string[] = [];
    const record: RequestListener = (req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        seen.push(
          `${req.method} ${req.url} ${body} ${req.headers.authorization ?? "-"}`,
        );
        res.end("done");
      });
    };
    const other = await serve(record);
    const port = await serve((req, res) => {
      if (req.url === "/same") return record(req, res);
      const location =
        req.url === "/a" ? "/same" : `http://other.test:${other}/b`;
      res.writeHead(307, { location });
      res.end();
    });
    const init = {
      method: "POST",
      // A length typed by hand is dropped, or only "h" would arrive.
      headers: { Authorization: "Bearer t", "Content-Length": "1" },
      body: "hi",
    };
    const res = await testFetch(`http://mcp.test:${port}/a`, init);
    expect(await res.text()).toBe("done");
    await testFetch(`http://mcp.test:${port}/elsewhere`, init);
    expect(seen).toEqual(["POST /same hi Bearer t", "POST /b hi -"]);
  });

  it("hands over a stream as it arrives and closes it on abort", async () => {
    const closed = vi.fn();
    const port = await serve((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      res.on("close", closed);
    });
    const controller = new AbortController();
    const res = await testFetch(`http://mcp.test:${port}/`, {
      signal: controller.signal,
    });
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe("data: one\n\n");
    expect(closed).not.toHaveBeenCalled();

    controller.abort();
    await expect(reader.read()).rejects.toThrow();
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  });

  it("reads compressed and empty answers", async () => {
    const port = await serve((req, res) => {
      if (req.url === "/empty") return res.writeHead(204).end();
      res.writeHead(200, { "content-encoding": "gzip" });
      res.end(gzipSync("plain"));
    });
    const zipped = await testFetch(`http://mcp.test:${port}/`);
    expect(await zipped.text()).toBe("plain");
    const empty = await testFetch(`http://mcp.test:${port}/empty`);
    expect(empty.status).toBe(204);
  });
});
