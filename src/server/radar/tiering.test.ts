import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);

import { fakeDb, type FakeRow } from "./testing/fake-db";
import { competitorId, seedCompetitors, seedRep } from "./testing/fixtures";
import { resetEnv } from "./testing/harness";
import { recomputeTiers, stampPublishable } from "./tiering";

const DAY = 86_400_000;
const asOf = new Date("2026-10-13T15:00:00Z");
const ago = (days: number) => new Date(asOf.getTime() - days * DAY);

let counter = 0;
function signal(company: FakeRow, data: FakeRow): FakeRow {
  counter += 1;
  return fakeDb.seed("radarSignal", {
    repId: "rep_1",
    competitorId: competitorId("pinecone"),
    kind: "reaction",
    externalId: `ext${counter}`,
    postUrl: "https://www.linkedin.com/posts/x",
    actionUrl: "https://www.linkedin.com/posts/x",
    actedAt: ago(1),
    authorType: "person",
    companyId: company.id,
    status: "ready",
    qualityVerdict: "signal",
    readyAt: ago(1),
    firstSeenScanId: "scan_1",
    firstSeenAt: ago(1),
    ...data,
  });
}

function company(name: string, data: FakeRow = {}): FakeRow {
  return fakeDb.seed("radarCompany", {
    name,
    universalName: name.toLowerCase(),
    ...data,
  });
}

beforeEach(() => {
  fakeDb.reset();
  resetEnv();
  seedCompetitors();
});

describe("recomputeTiers", () => {
  it("tiers companies and writes previousTier / tierChangedAt on change", async () => {
    const hot = company("Hot Co", { tier: "warm" });
    signal(hot, { authorPersonId: "p1" });
    signal(hot, { authorPersonId: "p2" });
    const sup = company("Super Co");
    signal(sup, { authorPersonId: "p3" });
    signal(sup, { authorPersonId: "p4", competitorId: competitorId("qdrant") });

    const res = await recomputeTiers(asOf);

    expect(res.tierChanges).toBe(2);
    expect(hot).toMatchObject({
      tier: "hot",
      previousTier: "warm",
      tierChangedAt: asOf,
      people30d: 2,
      signals30d: 2,
      lastSignalAt: ago(1),
    });
    expect(sup).toMatchObject({
      tier: "super",
      competitors30d: ["Pinecone", "Qdrant"],
    });
  });

  it("writes only rows that changed", async () => {
    const c = company("Steady Co");
    signal(c, { authorPersonId: "p1" });
    await recomputeTiers(asOf);
    const update = vi.spyOn(fakeDb.radarCompany, "update");
    const res = await recomputeTiers(asOf);
    expect(res.companiesUpdated).toBe(0);
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("windows on actedAt (30 days, start exclusive) and ignores unseen or non-ready rows", async () => {
    const c = company("Edge Co");
    signal(c, { authorPersonId: "p1", actedAt: ago(30) }); // exactly 30 d: out
    signal(c, {
      authorPersonId: "p2",
      actedAt: new Date(ago(30).getTime() + 1),
    }); // in
    signal(c, { authorPersonId: "p3", status: "excluded" });
    signal(c, {
      authorPersonId: "p4",
      firstSeenAt: new Date(asOf.getTime() + 1),
    }); // seen after asOf
    await recomputeTiers(asOf);
    expect(c).toMatchObject({
      tier: "warm",
      signals30d: 1,
      people30d: 1,
      firstSignalAt: ago(30),
    });
  });

  it("cools a company with no recent signals and the sweep clears alertedTier", async () => {
    const c = company("Old Co", {
      tier: "hot",
      alertedTier: "hot",
      alertedAt: ago(40),
    });
    signal(c, { authorPersonId: "p1", actedAt: ago(45) });
    const res = await recomputeTiers(asOf);
    expect(res.cooled).toBe(1);
    expect(c).toMatchObject({
      tier: "cooled",
      previousTier: "hot",
      alertedTier: null,
    });
  });

  it("keeps alertedTier on a dip inside the alert window", async () => {
    const c = company("Dip Co", {
      tier: "hot",
      alertedTier: "hot",
      alertedAt: ago(5),
    });
    signal(c, { authorPersonId: "p1" });
    await recomputeTiers(asOf);
    expect(c).toMatchObject({ tier: "warm", alertedTier: "hot" });
  });

  it("never undoes an alert confirmed concurrently (stale alertedTier read)", async () => {
    const c = company("Race Co", { tier: "hot", alertedTier: null });
    signal(c, { authorPersonId: "p1" });
    signal(c, { authorPersonId: "p2" });
    signal(c, { authorPersonId: "p3" }); // signals30d changes -> row is written
    const original = fakeDb.radarCompany.findMany;
    const spy = vi
      .spyOn(fakeDb.radarCompany, "findMany")
      .mockImplementationOnce(async (args) => {
        const rows = await original(args);
        // publishEscalations confirms "Race Co -> Hot" after our read.
        c.alertedTier = "hot";
        c.alertedAt = asOf;
        return rows;
      });
    await recomputeTiers(asOf);
    spy.mockRestore();
    expect(c).toMatchObject({ tier: "hot", signals30d: 3, alertedTier: "hot" });
  });

  it("does not reset alertedTier while an escalation claim is open", async () => {
    const c = company("Claimed Co", {
      tier: "hot",
      alertedTier: "hot",
      alertedAt: ago(40),
      alertClaimToken: "esc_open",
    });
    signal(c, { authorPersonId: "p1", actedAt: ago(20) });
    await recomputeTiers(asOf);
    expect(c.tier).toBe("warm");
    expect(c.alertedTier).toBe("hot");
  });

  it("marks ICP buyers and the rep's newest signal", async () => {
    const rep = seedRep({ n: 1, competitorSlug: "pinecone" });
    const buyer = fakeDb.seed("radarPerson", {
      personKey: "id:b1",
      isIcpBuyer: true,
      isTechnical: true,
    });
    const c = company("Buyer Co");
    signal(c, { repId: rep.id, authorPersonId: buyer.id, actedAt: ago(2) });
    signal(c, { repId: rep.id, authorPersonId: "p9", actedAt: ago(3) });
    await recomputeTiers(asOf);
    expect(c).toMatchObject({ hasIcpBuyer: true, icpBuyers30d: 1 });
    expect(rep.lastSignalAt).toEqual(ago(2));
  });

  it("a CEO signal alone is Warm; a corroborated CEO lead makes it Super", async () => {
    const c = company("Ceo Co");
    signal(c, { authorPersonId: "p1", repIsCeo: true });
    await recomputeTiers(asOf);
    expect(c.tier).toBe("warm");

    const ceo = seedRep({ n: 7, competitorSlug: "pinecone", isCeo: true });
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: c.id,
      ceoRepId: ceo.id,
      ceoActedAt: ago(1),
      status: "corroborated",
      expiresAt: new Date(asOf.getTime() + 29 * DAY),
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
    });
    await recomputeTiers(asOf);
    expect(c).toMatchObject({
      tier: "super",
      previousTier: "warm",
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
    });
  });

  it("a company Super through a lead whose rep engagement is older than the window still gets first/lastSignalAt, so the dashboard lists it", async () => {
    const c = company("Lead Only Co");
    // The trigger counts (ready + signal); a lead whose trigger does not
    // count never makes Super (see the next test).
    const ceoSignal = signal(c, {
      authorPersonId: "p1",
      repIsCeo: true,
      actedAt: ago(2),
      firstSeenAt: ago(2),
    });
    const repSignal = signal(c, {
      authorPersonId: "p2",
      actedAt: ago(40),
      firstSeenAt: ago(40),
      status: "excluded",
      excludedReason: "non_technical_author",
      readyAt: null,
    });
    const ceo = seedRep({ n: 9, competitorSlug: "pinecone", isCeo: true });
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: c.id,
      ceoRepId: ceo.id,
      triggeringSignalId: ceoSignal.id,
      ceoActedAt: ago(2),
      status: "corroborated",
      expiresAt: new Date(asOf.getTime() + 28 * DAY),
      corroboratingSignalIds: [repSignal.id],
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
    });

    await recomputeTiers(asOf);

    expect(c).toMatchObject({
      tier: "super",
      signals30d: 1,
      people30d: 1,
      firstSignalAt: ago(40),
      lastSignalAt: ago(2),
    });
  });

  it("a corroborated lead whose trigger was judged noise never makes Super", async () => {
    const c = company("Noise Lead Co");
    const ceoSignal = signal(c, {
      authorPersonId: "p1",
      repIsCeo: true,
      status: "excluded",
      excludedReason: "noise_congrats",
      qualityVerdict: "noise",
    });
    signal(c, { authorPersonId: "p2" });
    const ceo = seedRep({ n: 10, competitorSlug: "pinecone", isCeo: true });
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: c.id,
      ceoRepId: ceo.id,
      triggeringSignalId: ceoSignal.id,
      ceoActedAt: ago(1),
      status: "corroborated",
      expiresAt: new Date(asOf.getTime() + 28 * DAY),
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
    });
    await recomputeTiers(asOf);
    expect(c.tier).toBe("warm");
  });

  it("a none_found or expired lead never makes a company Super", async () => {
    const c = company("Watched Co");
    signal(c, { authorPersonId: "p1", repIsCeo: true });
    const ceo = seedRep({ n: 8, competitorSlug: "pinecone", isCeo: true });
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: c.id,
      ceoRepId: ceo.id,
      ceoActedAt: ago(1),
      status: "none_found",
      expiresAt: new Date(asOf.getTime() + 29 * DAY),
    });
    await recomputeTiers(asOf);
    expect(c.tier).toBe("warm");
  });
});

describe("stampPublishable", () => {
  it("stamps only ready, non-baseline, unclaimed, unpublished rows", async () => {
    const c = company("Stamp Co");
    const ok = signal(c, {});
    const baseline = signal(c, { isBaseline: true });
    const claimed = signal(c, { publishClaimToken: "pub_x" });
    const excluded = signal(c, { status: "excluded" });
    const future = signal(c, { readyAt: new Date(asOf.getTime() + 1) });
    expect(await stampPublishable(asOf)).toBe(1);
    expect(ok.publishableAt).toEqual(asOf);
    for (const s of [baseline, claimed, excluded, future])
      expect(s.publishableAt).toBeNull();
  });
});
