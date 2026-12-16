// Who gets into a space and what its owner alone may do, against a real
// Postgres (tests/db/postgres.ts) and through the procedures the pages call.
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
} from "../../../../tests/db/postgres";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn<(jobId: string) => Promise<void>>(),
  resolveModel: vi.fn<() => Promise<object>>(),
}));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/cron/dispatch-now", () => ({
  dispatchCronJobNow: mocks.dispatch,
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(() => Promise.resolve()),
}));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolveModel,
  claudeKeySourceFor: () => null,
}));

import type * as Db from "~/server/clients/db";
import type { createTRPCContext } from "~/server/api/trpc";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

let postgres: TestPostgres;
let db: typeof Db.db;
let as: Awaited<ReturnType<typeof callers>>;

// Only the procedures used here: the whole router loads every model provider.
async function callers() {
  const { createCallerFactory, router } = await import("~/server/api/trpc");
  const { create: createSpace } =
    await import("~/server/api/routers/office/spaces/create");
  const { invite } = await import("~/server/api/routers/office/spaces/invite");
  const { previewInvite } =
    await import("~/server/api/routers/office/spaces/previewInvite");
  const { acceptInvite } =
    await import("~/server/api/routers/office/spaces/acceptInvite");
  const { revokeInvite } =
    await import("~/server/api/routers/office/spaces/revokeInvite");
  const { removeMember } =
    await import("~/server/api/routers/office/spaces/removeMember");
  const { get } = await import("~/server/api/routers/office/spaces/get");
  const { getOffice } =
    await import("~/server/api/routers/office/spaces/getOffice");
  const { getLog } = await import("~/server/api/routers/office/spaces/getLog");
  const { getSmokeBreaks } =
    await import("~/server/api/routers/office/spaces/getSmokeBreaks");
  const { setSettings } =
    await import("~/server/api/routers/office/spaces/setSettings");
  const { runSmokeBreakNow } =
    await import("~/server/api/routers/office/spaces/runSmokeBreakNow");
  const create = createCallerFactory(
    router({
      create: createSpace,
      invite,
      previewInvite,
      acceptInvite,
      revokeInvite,
      removeMember,
      get,
      getOffice,
      getLog,
      getSmokeBreaks,
      setSettings,
      runSmokeBreakNow,
    }),
  );
  return async (id: string) => {
    const user = await db.user.findUniqueOrThrow({ where: { id } });
    const session = { user } as Partial<Session> as Session;
    return create({ headers: new Headers(), session });
  };
}

beforeAll(async () => {
  postgres = await startPostgres();
  // The client reads it when it is imported.
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  as = await callers();
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.resolveModel.mockResolvedValue({});
  await db.user.deleteMany();
  for (const name of ["Ana", "Bob", "Cleo", "Dan"]) {
    const id = name.toLowerCase();
    await db.user.create({
      data: {
        id,
        name: `${name} Example`,
        email: `${id}@example.test`,
        instances: { create: [{ id: `agent-${id}` }] },
      },
    });
  }
  await db.officeSpace.create({
    data: {
      id: "team",
      name: "Team",
      ownerUserId: "ana",
      smokeBreakEnabled: false,
      members: {
        create: [{ userId: "ana", role: "owner" }, { userId: "bob" }],
      },
    },
  });
});

const space = { spaceId: "team" };
const codeOf = (url: string) => url.split("/").at(-1) ?? "";
const link = async (maxUses = 1) =>
  codeOf((await (await as("ana")).invite({ ...space, maxUses })).url);
const join = async (userId: string, code: string) =>
  (await as(userId)).acceptInvite({ code });
const preview = async (userId: string, code: string) =>
  (await as(userId)).previewInvite({ code });
const members = async () =>
  (
    await db.officeSpaceMember.findMany({
      where: space,
      orderBy: { userId: "asc" },
    })
  ).map((member) => member.userId);
const uses = async () =>
  (await db.officeSpaceInvite.findFirstOrThrow()).useCount;
const gone = { code: "NOT_FOUND" };

describe("making a space", () => {
  // Each has its own room for files, out of the one everybody shares.
  it("works five times for each person, the company's space aside", async () => {
    await db.officeSpace.create({
      data: { name: "Everyone", ownerUserId: "ana", company: true },
    });
    const ana = await as("ana");
    // "Team" is the first.
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) => ana.create({ name: `Space ${i}` })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4);
    await expect(ana.create({ name: "One more" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "One person can own at most 5 spaces.",
    });
    expect(await db.officeSpace.count({ where: { ownerUserId: "ana" } })).toBe(
      6,
    );
    await (await as("bob")).create({ name: "Bob's" });
  });
});

describe("an invite link", () => {
  it("lets in one person whose email nobody knows or verified", async () => {
    const code = await link();
    expect(await preview("cleo", code)).toMatchObject({
      ok: true,
      spaceName: "Team",
      invitedBy: "Ana Example",
      email: null,
      emailMatches: true,
      needsVerifiedEmail: false,
      alreadyMember: false,
    });
    expect(await join("cleo", code)).toEqual({
      spaceId: "team",
      spaceName: "Team",
    });
    expect(await members()).toEqual(["ana", "bob", "cleo"]);

    expect(await preview("dan", code)).toMatchObject({ reason: "used" });
    await expect(join("dan", code)).rejects.toMatchObject(gone);
    expect(await members()).toEqual(["ana", "bob", "cleo"]);
  });

  it("is for as many people as the owner said", async () => {
    const code = await link(2);
    await join("cleo", code);
    await join("dan", code);
    expect(await uses()).toBe(2);
    expect((await (await as("ana")).get(space)).invites).toEqual([]);
  });

  it("lets in no more than that when several join at once", async () => {
    const code = await link();
    const results = await Promise.allSettled([
      join("cleo", code),
      join("dan", code),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await members()).toHaveLength(3);
    expect(await uses()).toBe(1);
  });

  it("isn't used up by somebody who is in already", async () => {
    const code = await link();
    expect(await preview("bob", code)).toMatchObject({ alreadyMember: true });
    await join("bob", code);
    expect(await uses()).toBe(0);

    await Promise.all([join("cleo", code), join("cleo", code)]);
    expect(await uses()).toBe(1);
    // Used up, but it still leads them to their space.
    expect(await preview("cleo", code)).toMatchObject({ alreadyMember: true });
    await join("cleo", code);
  });

  it("is kept as a hash and shown to nobody afterwards", async () => {
    const code = await link();
    const row = await db.officeSpaceInvite.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain(code);
    const { invites } = await (await as("ana")).get(space);
    expect(invites).toEqual([
      expect.objectContaining({
        email: null,
        codeHint: code.slice(-4),
        maxUses: 1,
        useCount: 0,
      }),
    ]);
    expect((await (await as("bob")).get(space)).invites).toEqual([]);
  });

  it("stops after seven days", async () => {
    const code = await link();
    const { expiresAt } = await db.officeSpaceInvite.findFirstOrThrow();
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
    await db.officeSpaceInvite.updateMany({ data: { expiresAt: new Date() } });
    expect(await preview("cleo", code)).toMatchObject({ reason: "expired" });
    await expect(join("cleo", code)).rejects.toMatchObject(gone);
  });

  it("stops when the owner withdraws it", async () => {
    const code = await link();
    const { id } = await db.officeSpaceInvite.findFirstOrThrow();
    await expect(
      (await as("bob")).revokeInvite({ ...space, inviteId: id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await (await as("ana")).revokeInvite({ ...space, inviteId: id });
    expect(await preview("cleo", code)).toMatchObject({ reason: "revoked" });
    await expect(join("cleo", code)).rejects.toMatchObject(gone);
  });

  it("is made by the owner only", async () => {
    const make = async (userId: string) =>
      (await as(userId)).invite({ ...space, maxUses: 1 });
    await expect(make("bob")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(make("dan")).rejects.toMatchObject(gone);
    expect(await db.officeSpaceInvite.count()).toBe(0);
  });

  it("never opens the company space", async () => {
    const code = await link();
    await db.officeSpace.update({
      where: { id: "team" },
      data: { company: true },
    });
    expect(await preview("cleo", code)).toMatchObject({ reason: "unknown" });
    await expect(join("cleo", code)).rejects.toMatchObject(gone);
  });

  it("can't be guessed at by trying many", async () => {
    await db.user.create({
      data: { id: "eve", name: "Eve", email: "eve@example.test" },
    });
    const eve = await as("eve");
    const tryOne = () => eve.previewInvite({ code: "join_aaaaaaaaaaaaaaaa" });
    for (let n = 0; n < 40; n++) {
      const refused = await tryOne().then(
        () => false,
        (error: { code?: string }) => error.code === "TOO_MANY_REQUESTS",
      );
      if (refused) return;
    }
    throw new Error("40 tries went through");
  });
});

describe("removing a member", () => {
  it("ends every invite that could bring them back", async () => {
    const open = await link(5);
    const byEmail = (email: string, invitedBy = "ana") =>
      db.officeSpaceInvite.create({
        data: {
          ...space,
          email,
          invitedBy,
          codeHash: email,
          codeHint: "abcd",
          expiresAt: new Date(Date.now() + 1_000_000),
        },
      });
    await byEmail("bob@example.test");
    await byEmail("dan@example.test", "bob");
    await byEmail("cleo@example.test");

    await (await as("ana")).removeMember({ ...space, userId: "bob" });
    await expect(join("bob", open)).rejects.toMatchObject(gone);
    expect(await members()).toEqual(["ana"]);
    const left = await db.officeSpaceInvite.findMany({
      where: { revokedAt: null },
    });
    expect(left.map((invite) => invite.email)).toEqual(["cleo@example.test"]);
  });

  it("leaves the links alone when there is nobody to remove", async () => {
    await link();
    await expect(
      (await as("ana")).removeMember({ ...space, userId: "dan" }),
    ).rejects.toMatchObject(gone);
    expect(
      await db.officeSpaceInvite.count({ where: { revokedAt: null } }),
    ).toBe(1);
  });
});

describe("email addresses", () => {
  beforeEach(async () => {
    await db.officeSmokeBreak.create({
      data: {
        ...space,
        instanceId: "agent-ana",
        dayKey: "2026-12-14",
        trigger: "manual",
        status: "succeeded",
        participants: [],
        emailTo: "ana@example.test, bob@example.test",
      },
    });
    // As the log was written when invites were tied to an email.
    await db.officeSpaceEvent.create({
      data: {
        ...space,
        kind: "invited",
        label: "Ana invited cleo@example.test",
      },
    });
  });

  // Everything the space's page asks for.
  const sentTo = async (userId: string) => {
    const caller = await as(userId);
    const all = JSON.stringify([
      await caller.get(space),
      await caller.getOffice(space),
      await caller.getLog(space),
      (await caller.getSmokeBreaks(space)).breaks,
    ]);
    return [...new Set(all.match(/[a-z]+@example\.test/g))].sort();
  };

  it("go to the space's owner, and to a member only their own", async () => {
    await join("cleo", await link());
    expect(await sentTo("cleo")).toEqual(["cleo@example.test"]);
    expect(await sentTo("bob")).toEqual(["bob@example.test"]);
    expect(await sentTo("ana")).toEqual([
      "ana@example.test",
      "bob@example.test",
      "cleo@example.test",
    ]);
    const log = await (await as("bob")).getLog(space);
    expect(log.map((event) => event.label)).toContain("Ana invited someone");
  });
});

it("tells only the owner why a smoke break failed", async () => {
  const why = "Anthropic refused your API key.";
  await db.officeSmokeBreak.create({
    data: {
      ...space,
      instanceId: "agent-ana",
      dayKey: "2026-12-14",
      trigger: "manual",
      status: "failed",
      participants: [],
      error: why,
      notes: { quiet: { bot_1: why } },
    },
  });
  const night = async (userId: string) =>
    (await (await as(userId)).getSmokeBreaks(space)).breaks[0];
  expect(await night("ana")).toMatchObject({
    error: why,
    quiet: { bot_1: why },
  });
  expect(await night("bob")).toMatchObject({
    error: "only Ana can see why.",
    quiet: { bot_1: "no answer" },
  });
});

describe("an invite from before links, tied to an email", () => {
  const old = "join_an-invite-from-before";
  beforeEach(async () => {
    const { hashInviteCode } = await import("./invite-code");
    await db.officeSpaceInvite.create({
      data: {
        ...space,
        email: "cleo@example.test",
        codeHash: hashInviteCode(old),
        codeHint: "fore",
        invitedBy: "bob",
        expiresAt: new Date(Date.now() + 1_000_000),
      },
    });
  });
  const verify = (id: string) =>
    db.user.update({ where: { id }, data: { emailVerified: true } });

  it("lets in the account with that email, once", async () => {
    await verify("cleo");
    expect(await preview("cleo", old)).toMatchObject({
      email: "cleo@example.test",
      emailMatches: true,
      needsVerifiedEmail: false,
    });
    await join("cleo", old);
    expect(await members()).toEqual(["ana", "bob", "cleo"]);
    const invite = await db.officeSpaceInvite.findFirstOrThrow();
    expect(invite).toMatchObject({ acceptedBy: "cleo", useCount: 1 });
    expect(invite.acceptedAt).not.toBeNull();
  });

  it("refuses everybody else, and that account until the email is verified", async () => {
    await verify("dan");
    await expect(join("dan", old)).rejects.toMatchObject({
      code: "FORBIDDEN",
      // Not whose email it is.
      message: expect.not.stringContaining("cleo@") as string,
    });
    expect(await preview("dan", old)).toMatchObject({
      email: null,
      emailMatches: false,
    });
    expect(await preview("cleo", old)).toMatchObject({
      needsVerifiedEmail: true,
    });
    await expect(join("cleo", old)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await members()).toEqual(["ana", "bob"]);
  });
});

describe("free time", () => {
  const refusal = {
    code: "FORBIDDEN",
    message: "Only Ana can start a smoke break. It runs on their AI key.",
  };

  it("is started by the owner only", async () => {
    await expect(
      (await as("bob")).runSmokeBreakNow(space),
    ).rejects.toMatchObject(refusal);
    expect(mocks.dispatch).not.toHaveBeenCalled();
    await (await as("ana")).runSmokeBreakNow(space);
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
  });

  it("is switched on for every night by the owner only", async () => {
    const turnOn = async (userId: string) =>
      (await as(userId)).setSettings({ ...space, smokeBreakEnabled: true });
    await expect(turnOn("bob")).rejects.toMatchObject(refusal);
    expect(await db.cronJob.count()).toBe(0);
    await turnOn("ana");
    expect(await db.cronJob.count({ where: { enabled: true } })).toBe(1);
  });

  it("leaves the email with the ideas to each member", async () => {
    const bob = await as("bob");
    await bob.setSettings({ ...space, emailIdeas: false });
    expect((await bob.get(space)).emailIdeas).toBe(false);
  });
});
