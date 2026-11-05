import { describe, expect, it } from "vitest";
import { SDR_DEFAULTS, SDR_LINEAR_LABELS } from "../config";
import { FakeLinear } from "../testing/fake-linear";
import { FakeMonaco } from "../testing/fake-monaco";
import { laneHarness } from "../testing/lane-context";
import { MemoryStore } from "../testing/memory-store";
import { runLinkedinOutbound } from "./linkedin-outbound";

function company(fake: FakeMonaco, linear: FakeLinear, name: string, opts: { owner?: string; title?: string; status?: string } = {}) {
  const id = `acct_${name.toLowerCase()}`;
  fake.account({
    id,
    name,
    status: opts.status ?? "Prospecting",
    owner: opts.owner ? { id: opts.owner } : null,
    company: { domain: `${name.toLowerCase()}.com` },
    domains: [`${name.toLowerCase()}.com`],
  });
  fake.contact({
    id: `ct_${name.toLowerCase()}`,
    account_id: id,
    account_name: name,
    first_name: "Pat",
    last_name: name,
    title: opts.title ?? "CTO",
    linkedin_url: `linkedin.com/in/${name.toLowerCase()}`,
  });
  return linear.card({ title: name });
}

describe("LinkedIn outbound lane", () => {
  it("screens cards against Monaco, enrols the good ones and notes every screened card", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    const good = company(fake, linear, "Mutiny");
    const owned = company(fake, linear, "Keeper", { owner: "someone_else" });
    const reserved = company(fake, linear, "Cursor");
    const opp = company(fake, linear, "Tolan");
    fake.opportunities.push({ id: "o1", account_id: "acct_tolan", stage: "Discovery" });
    const noTitle = company(fake, linear, "Jump", { title: "Account Executive" });

    const { ctx, store, report } = laneHarness("linkedin_outbound", { monaco: fake, linear });
    await runLinkedinOutbound(ctx);

    const enrol = fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign");
    expect(enrol).toHaveLength(1);
    expect(enrol[0]?.args.campaign_id).toBe(SDR_DEFAULTS.linkedinCampaignId);
    expect(enrol[0]?.args.contact_ids).toEqual(["ct_mutiny"]);
    expect(enrol[0]?.args.audience_name).toMatch(/^Tier2 LinkedIn 2026-11-04 06:10 /);

    expect(linear.notes(good.id)[0]).toMatch(/^SDR enrolled 2026-11-04: Pat Mutiny, CTO, Agent Native LinkedIn - Thomas \(Monaco\)$/);
    expect(linear.notes(owned.id)).toEqual(["SDR skipped 2026-11-04: account owned by someone else"]);
    expect(linear.notes(opp.id)).toEqual(["SDR skipped 2026-11-04: open opportunity"]);
    expect(linear.notes(noTitle.id)).toEqual(["SDR skipped 2026-11-04: no target title"]);
    expect(linear.notes(reserved.id)).toEqual([]);
    expect(report.counts.passed_reserved_company).toBe(1);
    expect(store.byKind("enrol")[0]).toMatchObject({ issueId: good.id, status: "queued" });
    // Stages stay at To contact: the reply watch moves them.
    expect(good.labelIds).toContain(SDR_LINEAR_LABELS.toContact);
    expect(linear.ops.filter((o) => o === "SdrSetStage")).toHaveLength(0);
  });

  it("does not screen the same cards again on the next run", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    company(fake, linear, "Mutiny");
    company(fake, linear, "Keeper", { owner: "someone_else" });
    const first = laneHarness("linkedin_outbound", { monaco: fake, linear });
    await runLinkedinOutbound(first.ctx);
    const second = laneHarness("linkedin_outbound", { monaco: fake, linear, store: first.store });
    second.ctx.runId = "run_second_000001";
    await runLinkedinOutbound(second.ctx);
    expect(fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign")).toHaveLength(1);
    expect(second.report.counts.screened ?? 0).toBe(0);
    expect(second.report.counts.passed_already_enrolled).toBe(1);
    expect(second.report.counts.passed_recently_skipped).toBe(1);
  });

  it("holds the day at 15 and a run at 5", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    for (const n of ["A1", "B2", "C3", "D4", "E5", "F6", "G7"]) company(fake, linear, `Co${n}`);
    const { ctx } = laneHarness("linkedin_outbound", { monaco: fake, linear });
    await runLinkedinOutbound(ctx);
    const enrol = fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign");
    expect(enrol[0]?.args.contact_ids).toHaveLength(5);

    for (let i = 0; i < 12; i += 1) {
      fake.sequences.push({
        id: `today${i}`,
        contact_id: `p${i}`,
        campaign_id: SDR_DEFAULTS.linkedinCampaignId,
        template_id: null,
        status: "Queued",
        created_at: "2026-11-04T06:20:00-08:00",
        started_at: null,
        responded_at: null,
        meeting_booked_at: null,
        exclusion_info: null,
      });
    }
    const later = laneHarness("linkedin_outbound", { monaco: fake, linear, store: new MemoryStore() });
    await runLinkedinOutbound(later.ctx);
    expect(later.report.lines).toContain("Cap reached: 17 of 15 today.");
  });

  it("notes a Monaco exclusion as a skip with its reason", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    const card = company(fake, linear, "Bolt");
    fake.excluded.add("ct_bolt");
    const { ctx } = laneHarness("linkedin_outbound", { monaco: fake, linear });
    await runLinkedinOutbound(ctx);
    expect(linear.notes(card.id)).toEqual([
      "SDR skipped 2026-11-04: excluded by Monaco (account_in_nurture)",
    ]);
  });

  it("writes nothing in a dry run", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    company(fake, linear, "Mutiny");
    company(fake, linear, "Keeper", { owner: "someone_else" });
    const { ctx, store, report } = laneHarness("linkedin_outbound", { monaco: fake, linear, mode: "dry_run" });
    await runLinkedinOutbound(ctx);
    expect(fake.writes()).toHaveLength(0);
    expect(linear.ops.filter((o) => o === "SdrComment")).toHaveLength(0);
    expect(store.rows.size).toBe(0);
    expect(report.lines.some((l) => l.startsWith("Would enrol Pat Mutiny"))).toBe(true);
  });
});

describe("LinkedIn account matching", () => {
  it("falls back to a normalized name and never guesses between two accounts", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    fake.account({ id: "acct_m", name: "Mutiny, Inc.", company: { domain: "mutinyhq.com" } });
    fake.contact({ id: "ct_m", account_id: "acct_m", account_name: "Mutiny, Inc.", title: "CTO", linkedin_url: "linkedin.com/in/m" });
    linear.card({ title: "Mutiny" });
    fake.account({ id: "acct_g1", name: "Geodis" });
    fake.account({ id: "acct_g2", name: "GEODIS" });
    const geodis = linear.card({ title: "Geodis" });
    const { ctx } = laneHarness("linkedin_outbound", { monaco: fake, linear });
    await runLinkedinOutbound(ctx);
    const enrol = fake.calls.find((c) => c.tool === "enroll_contacts_in_campaign");
    expect(enrol?.args.contact_ids).toEqual(["ct_m"]);
    expect(linear.notes(geodis.id)).toEqual([
      "SDR skipped 2026-11-04: more than one Monaco account matches",
    ]);
  });
});
