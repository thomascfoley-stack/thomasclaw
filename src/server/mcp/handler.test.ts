import { beforeEach, describe, expect, it, vi } from "vitest";

// The MCP endpoint end to end (handler -> token -> server -> tools) over real
// JSON-RPC requests, with the database and HydraDB faked. The point: a token
// only ever reaches its own user's instance and collection, whatever the
// request body says.

const mocks = vi.hoisted(() => ({
  findToken: vi.fn(),
  hydraQuery: vi.fn(),
  searchMemories: vi.fn(),
  storeMemory: vi.fn(),
  listBuckets: vi.fn(),
  recordActivity: vi.fn(),
  requireCompanyMembership: vi.fn(),
  searchSpace: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/clients/db", () => ({
  db: { oauthAccessToken: { findUnique: mocks.findToken } },
}));
vi.mock("~/server/auth", () => ({ userPassesSignInGate: () => true }));
vi.mock("~/server/clients/hydradb", () => ({
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraQuery: mocks.hydraQuery,
}));
vi.mock("~/server/api/routers/trustclaw/agent/tools/hydra-memory", () => ({
  MAX_MEMORY_CHARS: 8000,
  requireMemoryLayer: () => undefined,
  effectiveBucket: (tag: string | undefined, known: ReadonlySet<string>) =>
    tag && known.has(tag) ? tag : "general",
  searchMemories: mocks.searchMemories,
  storeMemory: mocks.storeMemory,
}));
vi.mock("~/server/api/routers/trustclaw/bucket-service", () => ({
  listInstanceBuckets: mocks.listBuckets,
}));
vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivity: mocks.recordActivity,
}));
vi.mock("~/server/office/spaces/company", () => ({
  requireCompanyMembership: mocks.requireCompanyMembership,
}));
vi.mock("~/server/office/spaces/search", () => ({
  searchSpace: mocks.searchSpace,
}));

import { handleMcpRequest } from "./handler";

const USERS = {
  tok_a: { id: "user_a", email: "a@hydradb.com", instance: "inst_a" },
  tok_b: { id: "user_b", email: "b@example.com", instance: "inst_b" },
} as const;
type Token = keyof typeof USERS;

function isToken(value: string): value is Token {
  return value in USERS;
}

let nextId = 1;

function rpc(
  token: Token | null,
  method: string,
  params: Record<string, string | number | boolean | Record<string, string | number | boolean>> = {},
  httpMethod = "POST",
): Request {
  return new Request("http://localhost:3000/api/mcp", {
    method: httpMethod,
    headers: {
      host: "localhost:3000",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(httpMethod === "POST"
      ? { body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }) }
      : {}),
  });
}

type RpcResult = {
  serverInfo?: { name: string; title?: string };
  instructions?: string;
  tools?: { name: string; description?: string; annotations?: Record<string, boolean> }[];
  content?: { type: string; text: string }[];
  isError?: boolean;
};

async function result(res: Response): Promise<RpcResult> {
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result?: RpcResult; error?: { message: string } };
  expect(body.error).toBeUndefined();
  return body.result ?? {};
}

async function callTool(
  token: Token,
  name: string,
  args: Record<string, string | number | boolean>,
): Promise<RpcResult> {
  return result(await handleMcpRequest(rpc(token, "tools/call", { name, arguments: args })));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findToken.mockImplementation(
    ({ where }: { where: { accessToken: string } }) => {
      const token = where.accessToken;
      if (!isToken(token)) return Promise.resolve(null);
      const u = USERS[token];
      return Promise.resolve({
        clientId: "client_1",
        accessTokenExpiresAt: new Date(Date.now() + 60_000),
        client: { name: "Claude", disabled: false },
        user: {
          id: u.id,
          email: u.email,
          emailVerified: true,
          name: null,
          instances: [{ id: u.instance }],
        },
      });
    },
  );
  mocks.hydraQuery.mockResolvedValue({
    hits: [{ content: "hit", title: "Doc", sourceId: "d1", sourceType: "app_knowledge" }],
  });
  mocks.searchMemories.mockResolvedValue([]);
  mocks.storeMemory.mockResolvedValue("mem_1");
  mocks.listBuckets.mockResolvedValue([
    { slug: "general", label: "General", description: null },
    { slug: "sales", label: "Sales", description: null },
  ]);
  mocks.requireCompanyMembership.mockResolvedValue({ space: { id: "space_co" } });
  mocks.searchSpace.mockResolvedValue([]);
});

describe("auth", () => {
  it("answers 401 with the protected resource metadata pointer without a token", async () => {
    const res = await handleMcpRequest(rpc(null, "initialize"));
    expect(res.status).toBe(401);
    const header = res.headers.get("www-authenticate") ?? "";
    expect(header).toContain(
      'resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/api/mcp"',
    );
    expect(header).not.toContain("error=");
    expect(res.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");
  });

  it("answers 401 invalid_token for an unknown token", async () => {
    const req = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: { host: "localhost:3000", authorization: "Bearer tok_unknown" },
      body: "{}",
    });
    const res = await handleMcpRequest(req);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(mocks.hydraQuery).not.toHaveBeenCalled();
  });

  it("serves only POST once authenticated", async () => {
    const res = await handleMcpRequest(rpc("tok_a", "", {}, "GET"));
    expect(res.status).toBe(405);
  });
});

describe("what Claude is told", () => {
  it("is called claw and doesn't name the service behind memory", async () => {
    const hello = await result(
      await handleMcpRequest(
        rpc("tok_b", "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        }),
      ),
    );
    expect(hello.serverInfo).toMatchObject({ name: "claw", title: "Claw" });
    const { tools = [] } = await result(await handleMcpRequest(rpc("tok_b", "tools/list")));
    const words = [hello.instructions, ...tools.map((t) => t.description)].join("\n");
    expect(words).not.toMatch(/HydraDB/);
  });
});

describe("tools", () => {
  it("lists the company brain only for employees, with read/write annotations", async () => {
    const forA = await result(await handleMcpRequest(rpc("tok_a", "tools/list")));
    const forB = await result(await handleMcpRequest(rpc("tok_b", "tools/list")));
    const names = (r: RpcResult) => (r.tools ?? []).map((t) => t.name).sort();
    expect(names(forA)).toEqual([
      "list_memory_buckets",
      "save_memory",
      "search_company_brain",
      "search_knowledge",
      "search_memories",
    ]);
    expect(names(forB)).not.toContain("search_company_brain");
    const save = forB.tools?.find((t) => t.name === "save_memory");
    expect(save?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    const search = forB.tools?.find((t) => t.name === "search_knowledge");
    expect(search?.annotations).toMatchObject({ readOnlyHint: true });
  });

  it("scopes knowledge search to the token's collection, ignoring any collection in the arguments", async () => {
    await callTool("tok_a", "search_knowledge", {
      query: "pricing",
      collection: "col_inst_b",
      instanceId: "inst_b",
    });
    await callTool("tok_b", "search_knowledge", { query: "pricing" });
    expect(mocks.hydraQuery).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ collection: "col_inst_a", type: "knowledge" }),
    );
    expect(mocks.hydraQuery).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ collection: "col_inst_b" }),
    );
  });

  it("scopes memory search to the token's instance, by bucket or across all", async () => {
    await callTool("tok_b", "search_memories", { query: "q", bucket: "Sales" });
    expect(mocks.searchMemories).toHaveBeenCalledWith(
      expect.objectContaining({ instanceId: "inst_b", buckets: ["sales"] }),
    );
    expect(mocks.listBuckets).toHaveBeenCalledWith("inst_b");

    await callTool("tok_a", "search_memories", { query: "q" });
    expect(mocks.hydraQuery).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "col_inst_a", type: "memory" }),
    );

    const unknown = await callTool("tok_a", "search_memories", { query: "q", bucket: "nope" });
    expect(unknown.isError).toBe(true);
  });

  it("saves a memory to the token's instance with connector provenance and records the activity", async () => {
    const saved = await callTool("tok_b", "save_memory", {
      content: "Prefers morning meetings",
      bucket: "sales",
    });
    expect(saved.isError).toBeFalsy();
    expect(mocks.storeMemory).toHaveBeenCalledTimes(1);
    expect(mocks.storeMemory.mock.calls[0]).toMatchObject([
      "inst_b",
      "Prefers morning meetings",
      "sales",
      {
        metadata: {
          origin: "mcp_connector",
          source: "mcp:Claude",
          authorized_by: "user_b",
        },
      },
    ]);
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      "inst_b",
      expect.objectContaining({ kind: "memory" }),
    );
  });

  it("never saves into an unknown bucket", async () => {
    const res = await callTool("tok_a", "save_memory", { content: "x", bucket: "missing" });
    expect(res.isError).toBe(true);
    expect(mocks.storeMemory).not.toHaveBeenCalled();
  });

  it("searches the company brain as the token's user", async () => {
    await callTool("tok_a", "search_company_brain", { query: "roadmap" });
    expect(mocks.requireCompanyMembership).toHaveBeenCalledWith(
      expect.objectContaining({ id: "user_a", email: "a@hydradb.com" }),
    );
    expect(mocks.searchSpace).toHaveBeenCalledWith(
      expect.objectContaining({ membership: { space: { id: "space_co" } } }),
    );
  });
});
