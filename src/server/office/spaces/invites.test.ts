import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  inviteFindUnique: vi.fn(),
  inviteUpdateMany: vi.fn(),
  inviteCreate: vi.fn(),
  memberFindFirst: vi.fn(),
  memberUpsert: vi.fn(),
  userFindUnique: vi.fn(),
  eventCreate: vi.fn(),
  nodeEnv: { value: "production" },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    officeSpaceInvite: {
      findUnique: mocks.inviteFindUnique,
      updateMany: mocks.inviteUpdateMany,
      create: mocks.inviteCreate,
    },
    officeSpaceMember: {
      findFirst: mocks.memberFindFirst,
      upsert: mocks.memberUpsert,
    },
    user: { findUnique: mocks.userFindUnique },
    officeSpaceEvent: { create: mocks.eventCreate },
    composioClawInstance: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}));
vi.mock("~/env", () => ({
  env: {
    get NODE_ENV() {
      return mocks.nodeEnv.value;
    },
    HYDRADB_COLLECTION: undefined,
    HYDRADB_API_KEY: undefined,
    HYDRADB_DATABASE: undefined,
  },
}));

import { acceptInvite, createInvite } from "./invites";
import { hashInviteCode } from "./invite-code";

const membership = {
  space: { id: "space1", name: "GTM", ownerUserId: "thomas", smokeBreakEnabled: true, company: false },
  userId: "thomas",
  role: "owner" as const,
  emailIdeas: true,
};
const now = new Date("2026-10-29T10:00:00Z");

function openInvite(overrides: Record<string, unknown> = {}) {
  return {
    id: "inv1",
    spaceId: "space1",
    email: "aditya@hydradb.com",
    expiresAt: new Date("2026-11-05T10:00:00Z"),
    acceptedAt: null,
    revokedAt: null,
    invitedBy: "thomas",
    space: {
      name: "GTM",
      members: [{ userId: "thomas", role: "owner", user: { name: "Thomas H" } }],
      _count: { seats: 2 },
    },
    ...overrides,
  };
}

describe("createInvite", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => "mockReset" in m && m.mockReset());
    mocks.memberFindFirst.mockResolvedValue(null);
    mocks.userFindUnique.mockResolvedValue({ name: "Thomas H" });
    mocks.inviteUpdateMany.mockResolvedValue({ count: 0 });
    mocks.inviteCreate.mockResolvedValue({});
  });

  it("stores only the hash, lowercases the email and expires in 7 days", async () => {
    const result = await createInvite({
      membership,
      email: " Aditya@HydraDB.com ",
      now,
    });
    expect(result.email).toBe("aditya@hydradb.com");
    expect(result.code.startsWith("join_")).toBe(true);
    expect(result.expiresAt.toISOString()).toBe("2026-11-05T10:00:00.000Z");
    const created = mocks.inviteCreate.mock.calls[0]?.[0] as {
      data: { codeHash: string; email: string };
    };
    expect(created.data.codeHash).toBe(hashInviteCode(result.code));
    expect(created.data.codeHash).not.toContain(result.code);
  });

  it("refuses someone who is already a member", async () => {
    mocks.memberFindFirst.mockResolvedValue({ id: "m1" });
    await expect(
      createInvite({ membership, email: "aditya@hydradb.com", now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("acceptInvite", () => {
  const aditya = {
    id: "aditya",
    email: "Aditya@hydradb.com",
    emailVerified: true,
    name: "Aditya K",
  };
  beforeEach(() => {
    Object.values(mocks).forEach((m) => "mockReset" in m && m.mockReset());
    mocks.nodeEnv.value = "production";
    mocks.inviteUpdateMany.mockResolvedValue({ count: 1 });
    mocks.memberUpsert.mockResolvedValue({});
    mocks.eventCreate.mockResolvedValue({});
  });

  it("adds the invited email as a member and spends the code", async () => {
    mocks.inviteFindUnique.mockResolvedValue(openInvite());
    const result = await acceptInvite({ code: "join_abcdefghijklmnop", user: aditya, now });
    expect(result).toEqual({ spaceId: "space1", spaceName: "GTM" });
    expect(mocks.inviteUpdateMany).toHaveBeenCalledWith({
      where: { id: "inv1", acceptedAt: null, revokedAt: null },
      data: { acceptedAt: now, acceptedBy: "aditya" },
    });
    expect(mocks.memberUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { spaceId: "space1", userId: "aditya", role: "member" },
      }),
    );
  });

  it("refuses another account's email", async () => {
    mocks.inviteFindUnique.mockResolvedValue(openInvite());
    await expect(
      acceptInvite({
        code: "join_abcdefghijklmnop",
        user: { ...aditya, email: "eve@hydradb.com" },
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.memberUpsert).not.toHaveBeenCalled();
  });

  it("refuses an unverified email outside development", async () => {
    mocks.inviteFindUnique.mockResolvedValue(openInvite());
    await expect(
      acceptInvite({
        code: "join_abcdefghijklmnop",
        user: { ...aditya, emailVerified: false },
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.nodeEnv.value = "development";
    await expect(
      acceptInvite({
        code: "join_abcdefghijklmnop",
        user: { ...aditya, emailVerified: false },
        now,
      }),
    ).resolves.toMatchObject({ spaceId: "space1" });
  });

  it("refuses expired, used and revoked codes", async () => {
    for (const row of [
      openInvite({ expiresAt: new Date("2026-10-01T00:00:00Z") }),
      openInvite({ acceptedAt: new Date("2026-10-28T00:00:00Z") }),
      openInvite({ revokedAt: new Date("2026-10-28T00:00:00Z") }),
      null,
    ]) {
      mocks.inviteFindUnique.mockResolvedValue(row);
      await expect(
        acceptInvite({ code: "join_abcdefghijklmnop", user: aditya, now }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(mocks.memberUpsert).not.toHaveBeenCalled();
  });

  it("is single use even under a race: a lost claim adds nobody", async () => {
    mocks.inviteFindUnique.mockResolvedValue(openInvite());
    mocks.inviteUpdateMany.mockResolvedValue({ count: 0 });
    await expect(
      acceptInvite({ code: "join_abcdefghijklmnop", user: aditya, now }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.memberUpsert).not.toHaveBeenCalled();
  });
});
