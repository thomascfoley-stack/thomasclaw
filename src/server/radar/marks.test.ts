import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));

import {
  accountWhere,
  feedSignalWhere,
} from "~/server/api/routers/radar/query-helpers";
import {
  markAccounts,
  matchCompanyList,
  parseCompanyList,
  unmarkAccount,
} from "./marks";
import { fakeDb } from "./testing/fake-db";
import { str } from "./testing/fixtures";

const ACTOR = { userId: "user_1", email: "thomas@hydradb.com" };
const NOW = new Date("2026-10-28T12:00:00Z");

beforeEach(() => {
  fakeDb.reset();
});

function company(name: string, extra: Record<string, string | null> = {}) {
  return fakeDb.seed("radarCompany", {
    name,
    tier: "hot",
    lastSignalAt: new Date("2026-10-27T00:00:00Z"),
    ...extra,
  });
}

describe("markAccounts", () => {
  it("hides the account from the queue and feed, stops unposted signals, and logs a note", async () => {
    const acme = company("Acme");
    const other = company("Other Co");
    const queued = fakeDb.seed("radarSignal", {
      companyId: acme.id,
      status: "ready",
      publishedAt: null,
      publishClaimToken: null,
    });
    const posted = fakeDb.seed("radarSignal", {
      companyId: acme.id,
      status: "ready",
      publishedAt: new Date("2026-10-20T00:00:00Z"),
      publishClaimToken: "pub_x",
    });

    const res = await markAccounts({
      companyIds: [str(acme.id), "missing"],
      mark: "in_crm",
      note: " Deal open ",
      source: "bulk",
      actor: ACTOR,
      now: NOW,
    });
    expect(res).toEqual({ marked: [acme.id], skipped: 1 });
    expect(acme).toMatchObject({
      markedAs: "in_crm",
      markedAt: NOW,
      markedByEmail: ACTOR.email,
      markNote: "Deal open",
      markSource: "bulk",
    });
    expect(queued.publishClaimToken).toBe("skipped:marked");
    expect(posted.publishClaimToken).toBe("pub_x");
    expect(fakeDb.tables.radarAction).toHaveLength(1);
    expect(fakeDb.tables.radarAction[0]).toMatchObject({
      companyId: acme.id,
      kind: "note",
      summary: "Marked In CRM: Deal open",
    });

    const asOf = { asOf: NOW, scanId: "scan_1", scanStartedAt: NOW };
    expect(
      accountWhere({ ...asOf, window: "all", icpOnly: false }),
    ).toMatchObject({
      excludedAs: null,
      markedAs: null,
    });
    expect(other.markedAs).toBeNull();
    const where = feedSignalWhere({
      ...asOf,
      window: "all",
      icpOnly: false,
      filter: "signals",
    });
    expect(JSON.stringify(where)).toContain("markedAs");
    const ownTimeline = feedSignalWhere({
      ...asOf,
      window: "all",
      icpOnly: false,
      companyId: str(acme.id),
    });
    expect(JSON.stringify(ownTimeline)).not.toContain("markedAs");
  });

  it("records the CRM record per account for HubSpot matches", async () => {
    const acme = company("Acme");
    await markAccounts({
      companyIds: [str(acme.id)],
      mark: "in_crm",
      note: null,
      source: "crm_match",
      actor: ACTOR,
      crmRefs: new Map([[str(acme.id), "hubspot:42"]]),
    });
    expect(acme).toMatchObject({
      crmRef: "hubspot:42",
      markSource: "crm_match",
    });
  });

  it("never marks an excluded company (competitor, self, investor)", async () => {
    const rival = company("Pinecone", { excludedAs: "competitor" });
    const res = await markAccounts({
      companyIds: [str(rival.id)],
      mark: "not_a_fit",
      note: null,
      source: "manual",
      actor: ACTOR,
    });
    expect(res.marked).toEqual([]);
    expect(rival.markedAs).toBeNull();
  });
});

describe("unmarkAccount", () => {
  it("clears the mark and any done state so the account returns", async () => {
    const acme = company("Acme");
    await markAccounts({
      companyIds: [str(acme.id)],
      mark: "acted_on",
      note: null,
      source: "manual",
      actor: ACTOR,
    });
    acme.triageStatus = "done";
    expect(
      await unmarkAccount({ companyId: str(acme.id), actor: ACTOR }),
    ).toEqual({
      ok: true,
      was: "acted_on",
    });
    expect(acme).toMatchObject({
      markedAs: null,
      markNote: null,
      triageStatus: null,
    });
    expect(
      await unmarkAccount({ companyId: str(acme.id), actor: ACTOR }),
    ).toEqual({
      ok: true,
      was: null,
    });
    expect(await unmarkAccount({ companyId: "missing", actor: ACTOR })).toEqual(
      { ok: false },
    );
  });
});

describe("company lists", () => {
  it("parses names, domains and LinkedIn URLs, one per line or comma", () => {
    expect(
      parseCompanyList(
        "Acme Inc\nhttps://www.Example.com/about, linkedin.com/company/Foo-Bar/\n\nacme inc;www.example.com",
      ),
    ).toEqual([
      { kind: "name", raw: "Acme Inc", key: "acme" },
      {
        kind: "domain",
        raw: "https://www.Example.com/about",
        key: "example.com",
      },
      {
        kind: "linkedin",
        raw: "linkedin.com/company/Foo-Bar/",
        key: "foo-bar",
      },
    ]);
  });

  it("matches accounts by LinkedIn page, domain, domain label and name, and lists the rest", async () => {
    const acme = company("Acme, Inc.", { universalName: "acme-corp" });
    const beta = company("Beta Labs", { domain: "betalabs.io" });
    const gamma = company("Gamma");
    company("Delta", { markedAs: "customer" });
    const res = await matchCompanyList(
      "linkedin.com/company/acme-corp\nbetalabs.io\ngamma.com\nDelta\nNobody Here",
    );
    expect(res.matches.map((m) => [m.companyId, m.matchedBy])).toEqual([
      [acme.id, "linkedin.com/company/acme-corp"],
      [beta.id, "betalabs.io"],
      [gamma.id, "gamma.com"],
      [fakeDb.tables.radarCompany[3]?.id, "Delta"],
    ]);
    expect(res.matches[3]?.markedAs).toBe("customer");
    expect(res.unmatched).toEqual(["Nobody Here"]);
  });
});
