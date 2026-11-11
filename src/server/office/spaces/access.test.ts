import { beforeEach, describe, expect, it, vi } from "vitest";

// The isolation core: an outsider gets NOT_FOUND from the one membership
// check, and the collection name is reachable only through a membership.

const { memberFindUnique } = vi.hoisted(() => ({
  memberFindUnique: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    officeSpaceMember: { findUnique: memberFindUnique },
    user: { findUnique: userFindUnique },
  },
}));
vi.mock("~/env", () => ({ env: { HYDRADB_COLLECTION: "prod" } }));
const { userFindUnique } = vi.hoisted(() => ({
  userFindUnique:
    vi.fn<
      (
        args: object,
      ) => Promise<{ email: string; emailVerified: boolean } | null>
    >(),
}));
vi.mock("~/server/company/access", () => ({
  isCompanyMember: (user: { email: string; emailVerified: boolean } | null) =>
    Boolean(user?.emailVerified && user.email.endsWith("@hydradb.com")),
}));

import {
  findSpaceMembership,
  requireSpaceMember,
  requireSpaceOwner,
  spaceCollection,
  spaceCollectionForJob,
} from "./access";

const space = {
  id: "space1",
  name: "GTM",
  ownerUserId: "thomas",
  smokeBreakEnabled: true,
  company: false,
};

describe("requireSpaceMember", () => {
  beforeEach(() => memberFindUnique.mockReset());

  it("refuses an outsider with NOT_FOUND, not FORBIDDEN", async () => {
    memberFindUnique.mockResolvedValue(null);
    await expect(requireSpaceMember("eve", "space1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(memberFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { spaceId_userId: { spaceId: "space1", userId: "eve" } },
      }),
    );
  });

  it("refuses empty ids without touching the database", async () => {
    expect(await findSpaceMembership("", "space1")).toBeNull();
    expect(await findSpaceMembership("eve", "")).toBeNull();
    expect(memberFindUnique).not.toHaveBeenCalled();
  });

  it("looks the membership up on every call, so removal cuts access next request", async () => {
    memberFindUnique.mockResolvedValueOnce({
      role: "member",
      emailIdeas: true,
      space,
    });
    const first = await requireSpaceMember("aditya", "space1");
    expect(first.role).toBe("member");
    memberFindUnique.mockResolvedValueOnce(null);
    await expect(requireSpaceMember("aditya", "space1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(memberFindUnique).toHaveBeenCalledTimes(2);
  });

  it("treats the space's owner as owner whatever the row says", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: false,
      space,
    });
    const m = await requireSpaceMember("thomas", "space1");
    expect(m.role).toBe("owner");
    expect(() => requireSpaceOwner(m)).not.toThrow();
  });

  it("stops members from owner-only actions", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: true,
      space,
    });
    const m = await requireSpaceMember("aditya", "space1");
    expect(() => requireSpaceOwner(m)).toThrow(/owner/);
  });
});

describe("spaceCollection", () => {
  it("is one collection per space, under the deploy prefix", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: true,
      space,
    });
    const m = await requireSpaceMember("aditya", "space1");
    expect(spaceCollection(m)).toBe("prod_space_space1");
    expect(spaceCollectionForJob({ id: "space1" })).toBe("prod_space_space1");
  });

  it("never matches a user's own collection", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: true,
      space,
    });
    const m = await requireSpaceMember("aditya", "space1");
    expect(spaceCollection(m)).not.toBe("prod_space1");
  });
});

describe("the company brain", () => {
  beforeEach(() => {
    memberFindUnique.mockReset();
    userFindUnique.mockReset();
  });

  it("drops a member who is no longer an employee, on every request", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: false,
      space: { ...space, id: "co", company: true },
    });
    userFindUnique.mockResolvedValueOnce({
      email: "ana@hydradb.com",
      emailVerified: true,
    });
    expect(await findSpaceMembership("ana", "co")).not.toBeNull();
    userFindUnique.mockResolvedValueOnce({
      email: "ana@example.com",
      emailVerified: true,
    });
    expect(await findSpaceMembership("ana", "co")).toBeNull();
  });

  it("doesn't look the user up for an ordinary space", async () => {
    memberFindUnique.mockResolvedValue({
      role: "member",
      emailIdeas: true,
      space,
    });
    expect(await findSpaceMembership("ana", "space1")).not.toBeNull();
    expect(userFindUnique).not.toHaveBeenCalled();
  });
});
