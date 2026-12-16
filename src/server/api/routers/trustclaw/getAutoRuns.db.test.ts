// What accounts from before this release do by themselves after it, from the
// rows and migrations they went through.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as Db from "~/server/clients/db";
import type { createTRPCContext } from "~/server/api/trpc";
import {
  migrationNames,
  migrationSql,
  startPostgres,
  type TestPostgres,
} from "../../../../../tests/db/postgres";

vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn(() => Promise.resolve()),
  cancelScheduledFire: vi.fn(() => Promise.resolve()),
}));

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const FIRST = "20261218090000_cron_job_created_at";
let postgres: TestPostgres;
let db: typeof Db.db;
let autoRuns: (
  who: string,
) => Promise<{ names: string[]; yearly: { id: string; name: string }[] }>;

beforeAll(async () => {
  postgres = await startPostgres({ before: FIRST });
  await postgres.exec(`
    INSERT INTO "user" (id, name, email, "updatedAt")
    SELECT id, id, id || '@example.com', now()
    FROM unnest(ARRAY['quiet', 'busy', 'owner', 'dated', 'new']) id;
    INSERT INTO composio_claw_instance (id, "userId", "createdAt", "updatedAt")
    SELECT id, id, CASE id WHEN 'new' THEN '2027-01-05' ELSE '2026-11-01' END::timestamp, now()
    FROM "user";
    INSERT INTO composio_claw_conversation (id, "instanceId", title, "isAgent", "updatedAt")
    VALUES ('agent', 'busy', 'Scout', true, now());
    INSERT INTO office_space (id, name, "ownerUserId", "updatedAt")
    VALUES ('space', 'Sales', 'owner', now());
    INSERT INTO composio_claw_cron_job
      (id, "instanceId", kind, "spaceId", expression, prompt, enabled, "nextRunAt")
    VALUES
      ('b1', 'busy', 'agent_standup', NULL, '30 8 * * 1-5', 'Morning standup', true, NULL),
      ('b2', 'busy', 'agent_weekly_review', NULL, '0 15 * * 5', 'Weekly review', false, NULL),
      ('o1', 'owner', 'office_space_smoke_break', 'space', '0 1 * * *', 'x', true, NULL),
      ('o2', 'owner', 'office_smoke_break', NULL, '0 1 * * *', 'x', true, NULL),
      ('o3', 'owner', 'agent_standup', NULL, '30 8 * * 1-5', 'x', true, NULL),
      ('d1', 'dated', 'agent', NULL, '0 9 3 2 *', E'Renew the passport\nAll of it', true, '2027-02-03'),
      ('d2', 'dated', 'agent', NULL, '30 15 20 12 *', 'Dentist ${"at the corner ".repeat(9)}', true, '2026-12-20'),
      ('d3', 'dated', 'agent', NULL, '0 9 4 2 *', 'Paused', false, NULL),
      ('d4', 'dated', 'agent', NULL, '0 9 * * 1', 'Every Monday', true, '2026-12-21');
  `);
  for (const name of migrationNames()) {
    if (name >= FIRST) await postgres.exec(migrationSql(name));
  }
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  const { createCallerFactory, router } = await import("~/server/api/trpc");
  const { getAutoRuns } = await import("./getAutoRuns");
  const create = createCallerFactory(router({ getAutoRuns }));
  autoRuns = (who) =>
    create({
      headers: new Headers(),
      session: { user: { id: who } } as Session,
    }).getAutoRuns();
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

describe("the standup and weekly review of an older account", () => {
  const jobsOf = (instanceId: string) =>
    db.cronJob.findMany({
      where: { instanceId },
      select: { kind: true, enabled: true },
      orderBy: { id: "asc" },
    });

  it("don't start with its first agent", async () => {
    const { syncTeamJobs } = await import("~/server/agents/jobs");
    await db.conversation.create({
      data: { instanceId: "quiet", title: "First", isAgent: true },
    });
    expect(await syncTeamJobs("quiet")).toBe(true);
    expect(await jobsOf("quiet")).toEqual([]);
    expect(await autoRuns("quiet")).toEqual({ names: [], yearly: [] });
  });

  it("stay as they are where they run", async () => {
    const { syncTeamJobs } = await import("~/server/agents/jobs");
    expect(
      await db.composioClawInstance.findUnique({
        where: { id: "busy" },
        select: { standupEnabled: true, agentReviewEnabled: true },
      }),
    ).toEqual({ standupEnabled: true, agentReviewEnabled: true });
    await syncTeamJobs("busy");
    expect(await jobsOf("busy")).toEqual([
      { kind: "agent_standup", enabled: true },
      { kind: "agent_weekly_review", enabled: false },
    ]);
  });
});

describe("what an account is told of", () => {
  it("is what runs by itself, spaces included", async () => {
    expect(await autoRuns("busy")).toEqual({
      names: ["Morning standup"],
      yearly: [],
    });
    expect((await autoRuns("owner")).names).toEqual([
      "Morning standup",
      "Smoke break",
      "Smoke break for the Sales space",
    ]);
  });

  it("is its reminders for one date that come back, the next one first", async () => {
    expect(await autoRuns("dated")).toEqual({
      names: [],
      yearly: [
        {
          id: "d2",
          name: "Dentist at the corner at the corner at the corner at the cor…",
        },
        { id: "d1", name: "Renew the passport" },
      ],
    });
    // "Every year" is what was asked for since a task can run just once.
    await db.cronJob.create({
      data: {
        instanceId: "dated",
        expression: "0 9 5 5 *",
        prompt: "Birthday",
      },
    });
    expect((await autoRuns("dated")).yearly).toHaveLength(2);
  });

  it("is nothing when it started with them off", async () => {
    await db.cronJob.create({
      data: {
        instanceId: "new",
        kind: "agent_standup",
        expression: "30 8 * * 1-5",
        prompt: "x",
      },
    });
    expect(await autoRuns("new")).toEqual({ names: [], yearly: [] });
  });
});
