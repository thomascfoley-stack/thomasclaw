// What outside agents push, through the two routes and into the built-in
// memory, against a real Postgres (tests/db/postgres.ts).
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type * as Next from "next/server";
import { z } from "zod";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";
import type * as Env from "~/env";
import type * as FeedRoute from "~/app/api/office/feed/route";
import type * as MemoryRoute from "~/app/api/office/memory/route";
import type * as Db from "~/server/clients/db";
import type * as Memory from "~/server/memory";
import type * as Usage from "~/server/memory/usage";
import type * as Pass from "./agent-pass";
import type * as Context from "./smoke-break/context";

// Work after the reply belongs to the shared spaces.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof Next>()),
  after: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivityForUser: vi.fn(),
}));

let postgres: TestPostgres;
let db: typeof Db.db;
let env: typeof Env.env;
let memory: typeof Memory;
let usage: typeof Usage;
let pass: typeof Pass;
let memoryRoute: typeof MemoryRoute;
let feedRoute: typeof FeedRoute;
let context: typeof Context;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("~/server/memory");
  usage = await import("~/server/memory/usage");
  pass = await import("./agent-pass");
  memoryRoute = await import("~/app/api/office/memory/route");
  feedRoute = await import("~/app/api/office/feed/route");
  context = await import("./smoke-break/context");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

const ann = { instanceId: "ann" };
const START = new Date("2026-10-27T09:00:00Z").getTime();
const MINUTE = 60_000;
let token: string;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "user",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
    },
  });
  ({ token } = await pass.createAgentPass({
    userId: "user",
    name: "Grok Bot",
  }));
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  usage.forgetSiteMemoryBytes();
  return () => vi.useRealTimers();
});

const answer = z.object({
  ok: z.literal(true),
  accepted: z.number().optional(),
  dropped: z.number().optional(),
  remembered: z.number().optional(),
  note: z.string().optional(),
});

async function push(
  route: { POST(request: Request): Promise<Response> },
  body: object,
) {
  const response = await route.POST(
    new Request("https://claw.test/api/office", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
  );
  return answer.parse(await response.json());
}
const pushItems = (items: object[]) => push(memoryRoute, { items });

const rows = () =>
  db.memoryItem.findMany({
    orderBy: { id: "asc" },
    select: { id: true, type: true, title: true, auto: true, updatedAt: true },
  });
const find = (query: string) =>
  memory.searchItems(ann, { query, kind: "document", limit: 10 });
const feed = () =>
  db.officeFeed.findUniqueOrThrow({ where: { userId: "user" } });

describe("items from an outside agent", () => {
  it("are found at once, and counted as what was really stored", async () => {
    const result = await pushItems([
      {
        id: "m1",
        bot: "Gus",
        room: "Outbound",
        kind: "message",
        at: "2026-10-27T08:00:00Z",
        author: "Priya",
        text: "Globex wants the pilot in May",
      },
      { text: "no bot" },
    ]);
    expect(result).toEqual({ ok: true, accepted: 1, dropped: 1 });
    expect(await find("globex pilot")).toMatchObject([
      {
        type: "grok_bot_message",
        text: "Grok Bot message, Gus in Outbound, from Priya, 2026-10-27 08:00 UTC.\n\nGlobex wants the pilot in May",
        at: new Date("2026-10-27T08:00:00Z"),
        metadata: { bot: "Gus", room: "Outbound", kind: "message" },
      },
    ]);
    expect((await rows())[0]!.auto).toBe(true);
    expect(await feed()).toMatchObject({ memoryCount: 1 });
  });

  it("write nothing when they are sent again, with or without a time", async () => {
    const items = [
      { id: "m1", bot: "Gus", text: "Sent 81 InMails" },
      { bot: "Gus", text: "Booked two calls" },
    ];
    await pushItems(items);
    const before = await rows();
    vi.setSystemTime(START + 60 * MINUTE);
    expect(await pushItems(items)).toEqual({
      ok: true,
      accepted: 2,
      dropped: 0,
    });
    expect(await rows()).toEqual(before);
    expect(await feed()).toMatchObject({ memoryCount: 2 });
  });

  it("say why when there is no room for them", async () => {
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: 0.000001 });
    expect(await pushItems([{ bot: "Gus", text: "Sent 81 InMails" }])).toEqual({
      ok: true,
      accepted: 0,
      dropped: 1,
      note: `1 of 1 weren't stored. ${memory.LIMIT_MESSAGES.site}`,
    });
    expect(await feed()).toMatchObject({ memoryCount: 0, lastMemoryAt: null });
  });

  it("can't outstay the newer ones with a time in the future", async () => {
    await pushItems([
      { bot: "Gus", at: "2099-01-01T00:00:00Z", text: "Later" },
    ]);
    const [hit] = await find("later");
    expect(hit!.at).toEqual(new Date(START));
  });

  it("say so when the account has no agent", async () => {
    await db.composioClawInstance.deleteMany();
    expect(await pushItems([{ bot: "Gus", text: "Hello" }])).toMatchObject({
      accepted: 0,
      note: expect.stringContaining("no agent yet") as string,
    });
  });
});

describe("bots of a status push", () => {
  const status = (
    activity: { at: string; text: string }[],
    task = "Outbound",
  ) =>
    push(feedRoute, {
      bots: [
        {
          id: "gus",
          name: "Gus",
          team: "GTM",
          status: "working",
          currentTask: task,
          lastActiveAt: new Date().toISOString(),
          recentActivity: activity,
        },
      ],
    });
  const now = () => new Date().toISOString();

  it("and what they did are found", async () => {
    const result = await status([{ at: now(), text: "Loaded 81 InMails" }]);
    expect(result).toMatchObject({ remembered: 1 });
    expect((await find("inmails")).map((hit) => hit.type).sort()).toEqual([
      "office_activity",
      "office_bot",
    ]);
  });

  it("don't write a row for every push of one that changes all the time", async () => {
    for (let i = 0; i < 30; i++) {
      await status([{ at: now(), text: `Step ${i}` }], `Item ${i}`);
      vi.setSystemTime(Date.now() + 10_000);
    }
    expect(await rows()).toHaveLength(2);

    vi.setSystemTime(START + 11 * MINUTE);
    expect(
      await status([{ at: now(), text: "Step 31" }], "Item 31"),
    ).toMatchObject({ remembered: 1 });
    expect(await rows()).toHaveLength(3);
    expect(await find("item")).toMatchObject([{ type: "office_bot" }]);
  });

  it("keep a line that comes back with another time once a day", async () => {
    const line = () => [{ at: now(), text: "Checked the inbox" }];
    expect(await status(line())).toMatchObject({ remembered: 1 });
    vi.setSystemTime(START + 60 * MINUTE);
    expect(await status(line())).toMatchObject({ remembered: 0 });
    vi.setSystemTime(START + 24 * 60 * MINUTE);
    expect(await status(line())).toMatchObject({ remembered: 1 });
    expect(await rows()).toHaveLength(3);
  });

  it("write nothing while nothing changes", async () => {
    const line = [{ at: now(), text: "Checked the inbox" }];
    await status(line);
    const before = await rows();
    vi.setSystemTime(START + 60 * MINUTE);
    expect(await status(line)).toMatchObject({ remembered: 0 });
    expect(await rows()).toEqual(before);
  });

  it("answer with why, when there is no room, and still show on the floor", async () => {
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: 0.000001 });
    expect(await status([{ at: now(), text: "Loaded 81" }])).toMatchObject({
      remembered: 0,
      note: expect.stringContaining(memory.LIMIT_MESSAGES.site) as string,
    });
    expect(await feed()).toMatchObject({ pushCount: 1 });
  });
});

describe("the free-time briefing", () => {
  it("reads memories and knowledge from the built-in memory", async () => {
    await memory.saveMemoryItem(ann, {
      id: "mem_1",
      text: "Our biggest customer is Globex",
      bucket: "sales",
    });
    await memory.saveDocuments(ann, [
      {
        id: "ks_1",
        title: "Pricing.pdf",
        type: "file",
        text: "Competitor Acme charges 20 dollars",
      },
    ]);
    await pushItems([{ bot: "Gus", text: "The launch is blocked on legal" }]);
    const result = await context.gatherContext({
      instanceId: "ann",
      radar: false,
    });
    expect(result.memory).toEqual(["Our biggest customer is Globex"]);
    expect(result.counts).toMatchObject({ memories: 1, knowledge: 2 });
    expect(result.briefing).toContain(
      "- Pricing.pdf: Competitor Acme charges 20 dollars",
    );
    expect(result.briefing).toContain("The launch is blocked on legal");
  });
});
