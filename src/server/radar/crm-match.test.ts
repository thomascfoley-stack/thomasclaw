import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  execute: vi.fn(),
  list: vi.fn(),
  getComposioForUser: vi.fn(),
}));

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: m.getComposioForUser,
}));

import { matchAccountsInHubspot } from "./crm-match";
import { fakeDb } from "./testing/fake-db";

beforeEach(() => {
  fakeDb.reset();
  vi.resetAllMocks();
  m.getComposioForUser.mockResolvedValue({
    composioUserId: "trustclaw_user_1",
    client: {
      tools: { execute: m.execute },
      connectedAccounts: { list: m.list },
    },
  });
  m.list.mockResolvedValue({ items: [{ id: "ca_hub", status: "ACTIVE" }] });
});

function company(name: string, extra: Record<string, string | null> = {}) {
  return fakeDb.seed("radarCompany", {
    name,
    tier: "warm",
    lastSignalAt: new Date("2026-10-27T00:00:00Z"),
    ...extra,
  });
}

describe("matchAccountsInHubspot", () => {
  it("searches open accounts by name and domain and returns confirmed matches", async () => {
    const acme = company("Acme Inc", { domain: "acme.com" });
    company("Unknown Co");
    company("Already", { markedAs: "in_crm" });
    m.execute.mockResolvedValue({
      successful: true,
      data: {
        response_data: {
          results: [
            { id: 42, properties: { name: "ACME", domain: "acme.com" } },
            { id: 7, properties: { name: "Someone Else", domain: null } },
          ],
        },
      },
    });
    const res = await matchAccountsInHubspot("user_1");
    expect(res).toMatchObject({ status: "ok", checked: 2, truncated: false });
    expect(res.status === "ok" && res.matches).toEqual([
      {
        companyId: acme.id,
        name: "Acme Inc",
        tier: "warm",
        crmRef: "hubspot:42",
        crmName: "ACME",
        matchedBy: "name",
      },
    ]);
    const call = m.execute.mock.calls[0];
    expect(call?.[0]).toBe("HUBSPOT_SEARCH_COMPANIES");
    expect(JSON.stringify(call?.[1])).toContain('"operator":"EQ"');
    expect(JSON.stringify(call?.[1])).not.toContain("Already");
  });

  it("says so when HubSpot is not connected", async () => {
    m.list.mockResolvedValue({ items: [] });
    expect(await matchAccountsInHubspot("user_1")).toMatchObject({
      status: "not_connected",
    });
  });

  it("reports a rejected first search as failed", async () => {
    company("Acme");
    m.execute.mockResolvedValue({ successful: false, error: "scope missing" });
    expect(await matchAccountsInHubspot("user_1")).toEqual({
      status: "failed",
      message: "scope missing",
    });
  });
});
