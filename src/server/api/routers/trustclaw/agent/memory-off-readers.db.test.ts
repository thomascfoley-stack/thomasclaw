// What reads a person's messages later on, next to the runs themselves, against
// a real Postgres: none of it sees a turn that had memory turned off.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  startPostgres,
  type TestPostgres,
} from "../../../../../../tests/db/postgres";
import type { createTRPCContext } from "~/server/api/trpc";
import type * as Db from "~/server/clients/db";

vi.mock("server-only", () => ({}));
vi.mock("~/server/auth", () => ({ auth: {} }));

// On a busy machine the first queries take seconds.
vi.setConfig({ testTimeout: 30_000 });

let postgres: TestPostgres;
let db: typeof Db.db;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000);
const PRIVATE = "No, that's wrong. My surgery is on Monday. Don't save this.";

beforeEach(async () => {
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "user-ann",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
    },
  });
  await db.conversation.create({
    data: { id: "work", instanceId: "ann", title: "Work", isAgent: true },
  });
  const said: [string, "user" | "assistant", string, boolean?][] = [
    ["asked", "user", "No, that's wrong. Compare teas."],
    ["answered", "assistant", "Sencha wins."],
    ["private", "user", PRIVATE, true],
    ["comfort", "assistant", "Good luck with the surgery.", true],
  ];
  for (const [i, [id, role, text, memoryOff = false]] of said.entries()) {
    await db.message.create({
      data: {
        id,
        instanceId: "ann",
        conversationId: "work",
        role,
        content: [{ type: "text", text }],
        createdAt: ago(30 - i),
        memoryOff,
      },
    });
  }
});

describe("a turn with memory turned off", () => {
  it("isn't talked about in free time, nor is a task that said so", async () => {
    for (const [id, prompt] of [
      ["news", "Read the news."],
      ["health", "Don’t save this. Look up my surgery."],
    ]) {
      await db.cronJob.create({
        data: {
          id,
          instanceId: "ann",
          expression: "0 9 * * *",
          prompt: prompt!,
          timezone: "UTC",
          runs: {
            create: {
              instanceId: "ann",
              status: "succeeded",
              trigger: "schedule",
              startedAt: ago(5),
              resultText: `Result of ${id}`,
            },
          },
        },
      });
    }
    const { gatherContext } =
      await import("~/server/office/smoke-break/context");
    const { briefing } = await gatherContext({
      instanceId: "ann",
      radar: false,
    });
    expect(briefing).toContain("Compare teas.");
    expect(briefing).toContain("Result of news");
    expect(briefing).not.toContain("surgery");
    expect(briefing).not.toContain("Result of health");
  });

  it("isn't in the weekly review", async () => {
    const { loadScorecardInput } = await import("~/server/agents/review/load");
    const { input } = await loadScorecardInput({
      instanceId: "ann",
      conversationId: "work",
      start: ago(60),
      end: ago(0),
      timezone: "UTC",
    });
    expect(input.thread).toMatchObject([
      { role: "user", text: "No, that's wrong. Compare teas." },
      { role: "assistant" },
    ]);
  });

  it("isn't shown in the office, which others can look into", async () => {
    const { loadOffice } = await import("~/server/office/load-office");
    const desk = async () => {
      const { bots } = await loadOffice("user-ann", new Date(), {
        ensureJob: false,
      });
      return bots.find((bot) => bot.name === "Work")!;
    };
    expect((await desk()).currentTask).toBe("Sencha wins.");
    expect(JSON.stringify(await desk())).not.toContain("surgery");

    // While it is being answered, the one before isn't what it works on.
    await db.conversation.update({
      where: { id: "work" },
      data: { activeRunStartedAt: new Date() },
    });
    expect((await desk()).currentTask).toBe("Working on a reply");
  });

  it("doesn't name a thread", async () => {
    const { createCallerFactory, router } = await import("~/server/api/trpc");
    const { startThread } = await import("../startThread");
    const caller = createCallerFactory(router({ startThread }))({
      headers: new Headers(),
      session: { user: { id: "user-ann" } } as NonNullable<
        Awaited<ReturnType<typeof createTRPCContext>>["session"]
      >,
    });
    const about = async (messageId: string) =>
      (await caller.startThread({ conversationId: "work", messageId })).title;
    expect(await about("answered")).toBe("Sencha wins.");
    expect(await about("private")).toBe("Thread");
  });

  it("isn't in the name of a chat that a search returns", async () => {
    await db.conversation.update({
      where: { id: "work" },
      data: { title: "Don't save this. My surgery is on Monday." },
    });
    const { searchPastChats } = await import("./past-chats");
    const found = await searchPastChats("ann", { query: "teas", limit: 5 });
    expect(found).toHaveLength(1);
    expect(found[0]!.title).toMatch(/^Chat \(/);
  });
});
