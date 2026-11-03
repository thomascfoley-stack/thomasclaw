import { beforeEach, describe, expect, it, vi } from "vitest";

// The company brain: employees join on their first visit (with no smoke-break
// email until they opt in), nobody else does, and the space is created once,
// owned by the oldest employee account.

type SpaceRow = { id: string };
type UserRow = { id: string; email: string; emailVerified: boolean };

const mocks = vi.hoisted(() => ({
  spaceFindFirst: vi.fn<(args: object) => Promise<SpaceRow | null>>(),
  spaceCreate: vi.fn<
    (args: {
      data: {
        name: string;
        company: boolean;
        ownerUserId: string;
        smokeBreakEnabled: boolean;
      };
    }) => Promise<SpaceRow>
  >(),
  memberCreateMany:
    vi.fn<
      (args: {
        data: {
          spaceId: string;
          userId: string;
          role: string;
          emailIdeas: boolean;
        }[];
        skipDuplicates: boolean;
      }) => Promise<{ count: number }>
    >(),
  userFindMany: vi.fn<(args: object) => Promise<UserRow[]>>(),
  logSpaceEvent:
    vi.fn<
      (spaceId: string, event: { kind: string; label: string }) => Promise<void>
    >(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    officeSpace: { findFirst: mocks.spaceFindFirst, create: mocks.spaceCreate },
    officeSpaceMember: { createMany: mocks.memberCreateMany },
    user: { findMany: mocks.userFindMany },
  },
}));
vi.mock("~/server/company/access", () => ({
  companyName: () => "HydraDB",
  isCompanyMember: (user: { email: string; emailVerified: boolean } | null) =>
    Boolean(user?.emailVerified && user.email.endsWith("@hydradb.com")),
}));
vi.mock("./log", () => ({
  firstName: (name: string | null | undefined) =>
    name?.split(" ")[0] ?? "Someone",
  logSpaceEvent: mocks.logSpaceEvent,
}));
vi.mock("./access", () => ({ findSpaceMembership: vi.fn() }));
vi.mock("./search", () => ({ searchSpace: vi.fn() }));

const ana = {
  id: "ana",
  email: "ana@hydradb.com",
  emailVerified: true,
  name: "Ana Diaz",
};

async function load() {
  vi.resetModules();
  return import("./company");
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.logSpaceEvent.mockResolvedValue(undefined);
  mocks.memberCreateMany.mockResolvedValue({ count: 1 });
});

describe("ensureCompanyMembership", () => {
  it("leaves non-employees out without touching the database", async () => {
    const { ensureCompanyMembership } = await load();
    expect(
      await ensureCompanyMembership({ ...ana, email: "eve@example.com" }),
    ).toBeNull();
    expect(
      await ensureCompanyMembership({ ...ana, emailVerified: false }),
    ).toBeNull();
    expect(await ensureCompanyMembership(null)).toBeNull();
    expect(mocks.spaceFindFirst).not.toHaveBeenCalled();
  });

  it("creates the space once, owned by the oldest employee, smoke break off", async () => {
    const { ensureCompanyMembership } = await load();
    mocks.spaceFindFirst.mockResolvedValue(null);
    mocks.userFindMany.mockResolvedValue([
      { id: "outsider", email: "x@example.com", emailVerified: true },
      { id: "thomas", email: "thomas@hydradb.com", emailVerified: true },
      { id: "ana", email: "ana@hydradb.com", emailVerified: true },
    ]);
    mocks.spaceCreate.mockResolvedValue({ id: "co" });

    expect(await ensureCompanyMembership(ana)).toBe("co");
    expect(mocks.spaceCreate).toHaveBeenCalledTimes(1);
    const created = mocks.spaceCreate.mock.calls[0]?.[0].data;
    expect(created).toMatchObject({
      name: "HydraDB",
      company: true,
      ownerUserId: "thomas",
      smokeBreakEnabled: false,
    });
    expect(mocks.memberCreateMany).toHaveBeenCalledWith({
      data: [
        { spaceId: "co", userId: "ana", role: "member", emailIdeas: false },
      ],
      skipDuplicates: true,
    });
    expect(mocks.logSpaceEvent).toHaveBeenCalledWith(
      "co",
      expect.objectContaining({ kind: "joined", label: "Ana joined" }),
    );

    // Cached afterwards: no more queries for the same member.
    mocks.memberCreateMany.mockClear();
    expect(await ensureCompanyMembership(ana)).toBe("co");
    expect(mocks.memberCreateMany).not.toHaveBeenCalled();
    expect(mocks.spaceCreate).toHaveBeenCalledTimes(1);
  });

  it("joins the existing space and logs only a real join", async () => {
    const { ensureCompanyMembership } = await load();
    mocks.spaceFindFirst.mockResolvedValue({ id: "co" });
    mocks.memberCreateMany.mockResolvedValue({ count: 0 });
    expect(await ensureCompanyMembership(ana)).toBe("co");
    expect(mocks.spaceCreate).not.toHaveBeenCalled();
    expect(mocks.logSpaceEvent).not.toHaveBeenCalled();
  });

  it("uses the winner's space when two first visits race", async () => {
    const { ensureCompanyMembership } = await load();
    mocks.spaceFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "winner" });
    mocks.userFindMany.mockResolvedValue([]);
    mocks.spaceCreate.mockRejectedValue(new Error("unique violation"));
    expect(await ensureCompanyMembership(ana)).toBe("winner");
  });
});

describe("companyOnlyRule", () => {
  it("explains why the company brain has no invites, removals or leaving", async () => {
    const { companyOnlyRule } = await load();
    expect(companyOnlyRule("invite")).toMatch(
      /joins the company brain on their own/,
    );
    expect(companyOnlyRule("remove")).toMatch(/follows the HydraDB account/);
    expect(companyOnlyRule("leave")).toMatch(/always your choice/);
  });
});
