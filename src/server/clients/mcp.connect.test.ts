import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as PublicFetch from "./public-fetch";

vi.mock("~/server/clients/db", () => ({ db: {} }));
// "mcp.test" is a server on this machine standing in for a public one; every
// other address goes through the real guard.
vi.mock("./public-fetch", async (load) => {
  const actual = await load<typeof PublicFetch>();
  const guard = await import("./web-fetch");
  return {
    ...actual,
    publicFetch: actual.createPublicFetch({
      check: (url) =>
        url.hostname === "mcp.test"
          ? Promise.resolve()
          : guard.assertPublicUrl(url, { anyPort: true }),
      lookup: (_host, options, callback) =>
        options.all
          ? callback(null, [{ address: "127.0.0.1", family: 4 }])
          : callback(null, "127.0.0.1", 4),
    }),
  };
});

import { connectMcpClient, describeMcpFailure, validateMcpServer } from "./mcp";

const servers: Server[] = [];
async function serve(
  listener: (req: IncomingMessage, res: ServerResponse) => unknown,
): Promise<string> {
  const server = createServer((req, res) => void listener(req, res));
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://mcp.test:${(server.address() as AddressInfo).port}/mcp`;
}
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

function pingServer() {
  const mcp = new McpServer({ name: "test", version: "1.0.0" });
  mcp.registerTool("ping", { description: "Ping" }, async () => {
    await new Promise((done) => setTimeout(done, 100));
    return { content: [{ type: "text", text: "pong" }] };
  });
  return mcp;
}

const failure = async (url: string, headers = {}) => {
  try {
    await validateMcpServer(url, headers);
    return "connected";
  } catch (error) {
    return describeMcpFailure(error, Object.keys(headers).length > 0);
  }
};

describe("connectMcpClient through the address guard", () => {
  it("works over Streamable HTTP, token and event stream included", async () => {
    const tokens = new Set<string | undefined>();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => "session-1",
    });
    await pingServer().connect(transport);
    const url = await serve((req, res) => {
      tokens.add(req.headers.authorization);
      return transport.handleRequest(req, res);
    });

    const client = await connectMcpClient(url, { Authorization: "Bearer t" });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
      "ping",
    ]);
    expect(await client.callTool({ name: "ping" })).toMatchObject({
      content: [{ type: "text", text: "pong" }],
    });
    expect([...tokens]).toEqual(["Bearer t"]);
    await client.close();
  });

  it("works with a server that only speaks SSE", async () => {
    let transport: SSEServerTransport | undefined;
    const url = await serve(async (req, res) => {
      if (req.url?.startsWith("/messages")) {
        return transport?.handlePostMessage(req, res);
      }
      if (req.method !== "GET") return res.writeHead(405).end();
      transport = new SSEServerTransport("/messages", res);
      await pingServer().connect(transport);
    });

    const client = await connectMcpClient(url, {});
    expect(await client.callTool({ name: "ping" })).toMatchObject({
      content: [{ type: "text", text: "pong" }],
    });
    await client.close();
  });

  it("refuses a redirect to this machine and never shows its reply", async () => {
    const hit = vi.fn((_req: IncomingMessage, res: ServerResponse) =>
      res.writeHead(400).end("INTERNAL-ONLY secret"),
    );
    const inside = new URL(await serve(hit));
    const url = await serve((_req, res) =>
      res
        .writeHead(307, { location: `http://127.0.0.1:${inside.port}/` })
        .end(),
    );
    expect(await failure(url)).toContain("private network");
    expect(await failure(`http://127.0.0.1:${inside.port}/`)).toContain(
      "private network",
    );
    expect(hit).not.toHaveBeenCalled();
  });

  it("says what went wrong in its own words", async () => {
    const answer = (status: number, type: string, body: string) =>
      serve((_req, res) =>
        res.writeHead(status, { "content-type": type }).end(body),
      );
    const unauthorized = '{"error":"unauthorized"}';
    const noToken = await answer(401, "application/json", unauthorized);
    expect(await failure(noToken)).toBe(
      "This server needs a token. Add it below and try again.",
    );
    expect(await failure(noToken, { Authorization: "Bearer x" })).toBe(
      "This server didn't accept your token or headers. Check them and try again.",
    );

    const page = "<!doctype html><meta name=csrf-token content=abc>";
    const notMcp =
      "That address isn't an MCP server. Check the URL and try again.";
    expect(await failure(await answer(200, "text/html", page))).toBe(notMcp);
    expect(await failure(await answer(405, "text/html", page))).toBe(notMcp);
    expect(
      await failure(await answer(200, "application/json", '{"token":1}')),
    ).toBe(notMcp);
    expect(
      await failure(await answer(200, "application/json", "<token>")),
    ).toBe(notMcp);

    const unreachable = "Couldn't reach that server. Check the URL and try again.";
    expect(await failure(await answer(502, "text/plain", "secret"))).toBe(
      unreachable,
    );
    expect(await failure("http://mcp.test:9/")).toBe(unreachable);
  });
});
