import { describe, expect, it } from "vitest";
import { SDR_DEFAULTS } from "../config";
import { laneHarness } from "../testing/lane-context";
import { FakeMonaco } from "../testing/fake-monaco";
import { MemoryStore } from "../testing/memory-store";
import { runEmailOutbound } from "./email-outbound";

const ME = SDR_DEFAULTS.monacoUserId;

function seed(fake: FakeMonaco, n: number) {
  for (let i = 1; i <= n; i += 1) {
    fake.account({ id: `a${i}`, name: `Company ${i}`, owner: i % 2 ? null : { id: ME } });
    fake.contact({
      id: `c${i}`,
      account_id: `a${i}`,
      account_name: `Company ${i}`,
      email: `cto${i}@company${i}.io`,
      title: "CTO",
      created_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
    });
  }
}

describe("email outbound lane", () => {
  it("enrols up to 10 in one audience, then enqueues and records each in the ledger", async () => {
    const fake = new FakeMonaco();
    seed(fake, 14);
    const { ctx, store, report } = laneHarness("email_outbound", { monaco: fake });
    await runEmailOutbound(ctx);

    const enrolCalls = fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign");
    expect(enrolCalls).toHaveLength(1);
    expect(enrolCalls[0]?.args.campaign_id).toBe(SDR_DEFAULTS.emailCampaignId);
    expect(enrolCalls[0]?.args.contact_ids).toHaveLength(10);
    expect(fake.sequences.every((s) => s.status === "Queued")).toBe(true);
    const rows = store.byKind("enrol");
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r.status === "queued" && r.sequenceId)).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.counts.today_after).toBe(10);
  });

  it("stops at the day's ramp cap counted from Monaco, not only from its own ledger", async () => {
    const fake = new FakeMonaco();
    seed(fake, 12);
    // 15 sequences already created today on the template (by hand or the old job).
    for (let i = 0; i < 15; i += 1) {
      fake.sequences.push({
        id: `old${i}`,
        contact_id: `x${i}`,
        campaign_id: SDR_DEFAULTS.emailCampaignId,
        template_id: SDR_DEFAULTS.emailTemplateId,
        status: "Queued",
        created_at: "2026-11-04T05:30:00-08:00",
        started_at: null,
        responded_at: null,
        meeting_booked_at: null,
        exclusion_info: null,
      });
    }
    const { ctx, store } = laneHarness("email_outbound", { monaco: fake });
    await runEmailOutbound(ctx);
    expect(store.byKind("enrol")).toHaveLength(5);

    const again = laneHarness("email_outbound", { monaco: fake, store });
    await runEmailOutbound(again.ctx);
    expect(again.report.lines).toContain("Cap reached: 20 of 20 today.");
    expect(fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign")).toHaveLength(1);
  });

  it("never enrols the same person twice across runs, and skips opted-out and screened-out people", async () => {
    const fake = new FakeMonaco();
    seed(fake, 3);
    fake.account({ id: "a9", name: "Nine" });
    fake.account({ id: "a8", name: "Neo4j" });
    fake.contact({ id: "gmail", account_id: "a9", account_name: "Nine", email: "x@gmail.com", title: "CTO" });
    fake.contact({ id: "rival", account_id: "a8", account_name: "Neo4j", email: "x@neo4j.com", title: "CTO" });
    const store = new MemoryStore();
    await store.claim({ key: "opt_out:c2", kind: "opt_out", lane: "reply_watch", runId: "r0", ptDate: "2026-11-03", contactId: "c2", status: "done" });

    const first = laneHarness("email_outbound", { monaco: fake, store, limitOverride: 1 });
    await runEmailOutbound(first.ctx);
    const second = laneHarness("email_outbound", { monaco: fake, store });
    await runEmailOutbound(second.ctx);

    const enrolled = fake.calls
      .filter((c) => c.tool === "enroll_contacts_in_campaign")
      .flatMap((c) => (Array.isArray(c.args.contact_ids) ? c.args.contact_ids : []));
    expect(enrolled.sort()).toEqual(["c1", "c3"].sort());
    expect(second.report.counts.passed_personal_domain).toBe(1);
    expect(second.report.counts.passed_competitor).toBe(1);
  });

  it("reads back after a lost response and never repeats the enrol call", async () => {
    const fake = new FakeMonaco();
    seed(fake, 2);
    fake.enrolThrowsAfterWrite = true;
    const { ctx, store, report } = laneHarness("email_outbound", { monaco: fake });
    await runEmailOutbound(ctx);
    expect(fake.calls.filter((c) => c.tool === "enroll_contacts_in_campaign")).toHaveLength(1);
    expect(store.byKind("enrol").map((r) => r.status)).toEqual(["queued", "queued"]);
    expect(report.errors[0]).toMatch(/Enrol call failed/);
  });

  it("waits for Monaco's asynchronous enrolment, and leaves an unseen one unknown for later runs", async () => {
    const fake = new FakeMonaco();
    seed(fake, 1);
    fake.enrolLag = 2;
    const { ctx, store } = laneHarness("email_outbound", { monaco: fake });
    await runEmailOutbound(ctx);
    expect(store.byKind("enrol")[0]?.status).toBe("queued");

    const slow = new FakeMonaco();
    seed(slow, 1);
    slow.enrolLag = 50;
    const late = laneHarness("email_outbound", { monaco: slow });
    await runEmailOutbound(late.ctx);
    expect(late.store.byKind("enrol")[0]?.status).toBe("unknown");
    // The next run reconciles it once Monaco shows it, without enrolling again.
    slow.enrolLag = 0;
    const next = laneHarness("email_outbound", { monaco: slow, store: late.store });
    next.ctx.runId = "run_next_123456";
    await runEmailOutbound(next.ctx);
    expect(slow.calls.filter((c) => c.tool === "enroll_contacts_in_campaign")).toHaveLength(1);
  });

  it("records Monaco's exclusions with a reason code", async () => {
    const fake = new FakeMonaco();
    seed(fake, 2);
    fake.excluded.add("c1");
    const { ctx, store } = laneHarness("email_outbound", { monaco: fake });
    await runEmailOutbound(ctx);
    const c1 = store.byKind("enrol").find((r) => r.contactId === "c1");
    expect(c1).toMatchObject({ status: "excluded", reasonCode: "account_in_nurture" });
  });

  it("writes nothing in a dry run", async () => {
    const fake = new FakeMonaco();
    seed(fake, 3);
    const { ctx, store, report } = laneHarness("email_outbound", { monaco: fake, mode: "dry_run" });
    await runEmailOutbound(ctx);
    expect(fake.writes()).toHaveLength(0);
    expect(store.rows.size).toBe(0);
    expect(report.counts.would_enrol).toBe(3);
  });

  it("stops before writing when the lane is paused mid-run", async () => {
    const fake = new FakeMonaco();
    seed(fake, 3);
    const { ctx, report } = laneHarness("email_outbound", { monaco: fake, allowed: async () => false });
    await runEmailOutbound(ctx);
    expect(fake.writes()).toHaveLength(0);
    expect(report.blockedReason).toBe("paused_mid_run");
  });
});

describe("email outbound reconciliation", () => {
  it("releases a person whose enrolment never showed up after a day", async () => {
    const fake = new FakeMonaco();
    seed(fake, 1);
    const store = new MemoryStore();
    await store.claim({
      key: `enrol:${SDR_DEFAULTS.emailCampaignId}:c1`,
      kind: "enrol",
      lane: "email_outbound",
      runId: "run_old",
      ptDate: "2026-11-03",
      status: "unknown",
      contactId: "c1",
      campaignId: SDR_DEFAULTS.emailCampaignId,
    });
    const row = store.rows.get(`enrol:${SDR_DEFAULTS.emailCampaignId}:c1`);
    if (row) row.createdAt = new Date("2026-11-03T14:00:00Z");
    const { ctx, report } = laneHarness("email_outbound", { monaco: fake, store, limitOverride: 0 });
    await runEmailOutbound(ctx);
    expect(store.rows.get(`enrol:${SDR_DEFAULTS.emailCampaignId}:c1`)).toMatchObject({
      status: "failed",
      reasonCode: "never_visible",
    });
    expect(report.counts.reconciled_never_enrolled).toBe(1);
  });
});
