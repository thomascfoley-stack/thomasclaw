import { describe, expect, it } from "vitest";
import { SDR_LANE_CONFIG, SDR_LINEAR_LABELS } from "./config";
import { createLinearClient, LINEAR_DOCUMENTS } from "./linear";
import { FakeLinear } from "./testing/fake-linear";

function client(lane: keyof typeof SDR_LANE_CONFIG, fake: FakeLinear, dryRun = false) {
  return createLinearClient(fake.caller, {
    lane,
    ops: SDR_LANE_CONFIG[lane].linearOps,
    projectId: "p1",
    assigneeEmail: "thomas@hydradb.com",
    dryRun,
  });
}

describe("createLinearClient", () => {
  it("has no document that edits a description or adds a relation", () => {
    const all = Object.values(LINEAR_DOCUMENTS).join("\n");
    expect(all).not.toMatch(/description\s*:/);
    expect(all).not.toMatch(/issueRelation/);
    expect(all).not.toMatch(/issueDelete|projectUpdate\(|projectDelete/);
  });

  it("refuses an operation outside the lane's list", async () => {
    const fake = new FakeLinear();
    await expect(client("email_outbound", fake).viewer()).rejects.toThrow(/not on the/);
    await expect(client("linkedin_outbound", fake).setStage("i", "contacted")).rejects.toThrow(
      /not on the/,
    );
    expect(fake.ops).toHaveLength(0);
  });

  it("moves a card between stage labels only, keeping its other labels", async () => {
    const fake = new FakeLinear();
    const card = fake.card({
      title: "Mutiny",
      labelIds: [SDR_LINEAR_LABELS.direct, SDR_LINEAR_LABELS.toContact, "outreach"],
    });
    await client("reply_watch", fake).setStage(card.id, "contacted");
    expect(card.labelIds.sort()).toEqual(
      [SDR_LINEAR_LABELS.direct, "outreach", SDR_LINEAR_LABELS.contacted].sort(),
    );
  });

  it("refuses writes in a dry run but still reads", async () => {
    const fake = new FakeLinear();
    const card = fake.card({ title: "Mutiny" });
    const watch = client("reply_watch", fake, true);
    await expect(watch.addNote(card.id, "x")).rejects.toThrow(/dry run/);
    expect((await watch.findCard("mutiny")).card?.id).toBe(card.id);
  });

  it("reports an ambiguous company as no card", async () => {
    const fake = new FakeLinear();
    fake.card({ title: "Acme" });
    fake.card({ title: "acme" });
    expect(await client("reply_watch", fake).findCard("Acme")).toEqual({ card: null, matches: 2 });
  });
});
