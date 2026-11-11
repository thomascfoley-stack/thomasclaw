import { describe, expect, it } from "vitest";
import {
  SDR_LANE_CONFIG,
  SDR_LANE_MONACO_TOOLS,
  SDR_OPERATOR_MONACO_TOOLS,
} from "./config";
import { createMonacoClient, SdrPolicyError } from "./monaco";
import { FakeMonaco } from "./testing/fake-monaco";

const CAMPAIGN = "01a19d93-cc30-7349-9afe-7f278f1a7f8c";
const OTHER = "01a17f6a-0000-0000-0000-000000000000";

function client(
  lane: keyof typeof SDR_LANE_CONFIG,
  fake: FakeMonaco,
  dryRun = false,
) {
  return createMonacoClient(fake.caller, {
    lane,
    tools: SDR_LANE_CONFIG[lane].monacoTools,
    campaignIds: lane === "email_outbound" ? [CAMPAIGN] : [],
    sequenceActions: SDR_LANE_CONFIG[lane].sequenceActions,
    dryRun,
  });
}

describe("the fixed Monaco tool list", () => {
  it("never includes a send, SQL, merge, delete or campaign/template edit tool", () => {
    for (const banned of [
      "send_message",
      "execute_sql",
      "merge_contacts",
      "merge_accounts",
      "delete_contact",
      "delete_account",
      "update_campaign",
      "create_campaign",
      "update_sequence_step",
      "update_sequence_template",
      "create_sequence_template",
      "add_contacts_to_audience",
    ]) {
      expect(SDR_LANE_MONACO_TOOLS as readonly string[]).not.toContain(banned);
    }
  });

  it("keeps the command center's campaign tools off every lane's list", async () => {
    for (const lane of Object.values(SDR_LANE_CONFIG)) {
      for (const tool of SDR_OPERATOR_MONACO_TOOLS) {
        expect(lane.monacoTools as readonly string[]).not.toContain(tool);
      }
    }
    const fake = new FakeMonaco();
    const client = createMonacoClient(fake.caller, {
      lane: "email_outbound",
      tools: SDR_LANE_CONFIG.email_outbound.monacoTools,
      campaignIds: [CAMPAIGN],
      sequenceActions: ["enqueue"],
      dryRun: false,
    });
    await expect(
      client.createCampaign({
        name: "x",
        templateId: "t",
        audienceIds: ["a"],
        senderId: "u",
        dailyRate: null,
        prioritized: false,
        endDate: null,
      }),
    ).rejects.toBeInstanceOf(SdrPolicyError);
    await expect(
      client.setCampaignStatus(CAMPAIGN, "paused"),
    ).rejects.toBeInstanceOf(SdrPolicyError);
    expect(fake.calls).toHaveLength(0);
  });

  it("gives each lane only the tools it needs", () => {
    expect(SDR_LANE_CONFIG.daily_report.monacoTools).toEqual([
      "get_me",
      "list_sequences",
    ]);
    expect(SDR_LANE_CONFIG.reply_watch.monacoTools).not.toContain(
      "enroll_contacts_in_campaign",
    );
    expect(SDR_LANE_CONFIG.email_outbound.monacoTools).not.toContain(
      "upsert_contact",
    );
    expect(SDR_LANE_CONFIG.reply_watch.sequenceActions).toEqual(["stop"]);
    expect(SDR_LANE_CONFIG.linkedin_outbound.sequenceActions).toEqual([
      "enqueue",
    ]);
  });
});

describe("createMonacoClient policy", () => {
  it("refuses a tool outside the lane's list before calling Monaco", async () => {
    const fake = new FakeMonaco();
    const report = client("daily_report", fake);
    await expect(report.setDoNotContact("c1")).rejects.toBeInstanceOf(
      SdrPolicyError,
    );
    await expect(
      report.enrollContacts({
        campaignId: CAMPAIGN,
        audienceName: "x",
        contactIds: ["c1"],
      }),
    ).rejects.toBeInstanceOf(SdrPolicyError);
    expect(fake.calls).toHaveLength(0);
  });

  it("refuses another campaign and a sequence action the lane may not apply", async () => {
    const fake = new FakeMonaco();
    const email = client("email_outbound", fake);
    await expect(
      email.enrollContacts({
        campaignId: OTHER,
        audienceName: "x",
        contactIds: ["c1"],
      }),
    ).rejects.toThrow(/not the email_outbound lane's campaign/);
    await expect(
      email.updateSequence({ sequenceId: "s", action: "stop" }),
    ).rejects.toThrow(/not allowed/);
    expect(fake.calls).toHaveLength(0);
  });

  it("refuses every write in a dry run", async () => {
    const fake = new FakeMonaco();
    const email = client("email_outbound", fake, true);
    await expect(
      email.enrollContacts({
        campaignId: CAMPAIGN,
        audienceName: "x",
        contactIds: ["c1"],
      }),
    ).rejects.toThrow(/dry run/);
    await expect(email.getMe()).resolves.toEqual({
      userId: fake.meId,
      email: "thomas@hydradb.com",
    });
  });

  it("parses Monaco's live response shapes", async () => {
    const fake = new FakeMonaco();
    fake.contact({ id: "c1", account_id: "a1", email: "jo@acme.io" });
    const watch = createMonacoClient(fake.caller, {
      lane: "reply_watch",
      tools: SDR_LANE_CONFIG.reply_watch.monacoTools,
      campaignIds: [],
      sequenceActions: ["stop"],
      dryRun: false,
    });
    expect((await watch.getContact("c1")).email).toBe("jo@acme.io");

    // A real list_sequences row (read 2026-11-03), display-cased status.
    const live = createMonacoClient(
      async () => ({
        data: [
          {
            id: "01a1a2d1-40e0-7fbb-8f4c-c3a7925bf7aa",
            contact_id: "019e1d6f-3e0b-73d5-a64a-9df3cc385252",
            name: "Thomas Email Daily",
            status: "Queued",
            template_id: "01a19d93-9430-791e-b90d-24c8dd8b24c8",
            created_at: "2026-11-03T11:09:45.448566-08:00",
            updated_at: "2026-11-03T11:10:32.112954-08:00",
            last_interaction: null,
            enqueued_at: "2026-11-03T11:10:32.104008-08:00",
            started_at: null,
            responded_at: null,
            meeting_booked_at: null,
            sender_id: "01a07e48-13a5-7b86-96d7-a34da1ff1ff6",
            exclusion_info: null,
          },
        ],
        pagination: { page: 1, page_size: 2, total_count: 79, total_pages: 40 },
        meta: { timestamp: "2026-11-03T12:34:08.243408-08:00" },
      }),
      {
        lane: "daily_report",
        tools: ["list_sequences"],
        campaignIds: [],
        sequenceActions: [],
        dryRun: false,
      },
    );
    const page = await live.listSequences({});
    expect(page.totalCount).toBe(79);
    expect(page.rows[0]?.status).toBe("Queued");
    expect(await live.countSequences([])).toBe(79);
  });

  it("will not count a cap against a response without a total", async () => {
    const noTotal = createMonacoClient(async () => ({ data: [] }), {
      lane: "daily_report",
      tools: ["list_sequences"],
      campaignIds: [],
      sequenceActions: [],
      dryRun: false,
    });
    await expect(noTotal.countSequences([])).rejects.toThrow(/total_count/);
  });
});
