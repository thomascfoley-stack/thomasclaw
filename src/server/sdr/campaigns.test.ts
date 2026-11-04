import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "./store";
import type { FakeMonaco } from "./testing/fake-monaco";
import type { MemoryStore } from "./testing/memory-store";

// Campaigns from the command center over the in-memory Monaco: the launch
// (seed audience, campaign, status, lane pointed at it), the ledger row
// that stops a second click, pause and resume, and the channel check when a
// lane is pointed at a campaign.

const state = vi.hoisted(() => ({
  fake: null as FakeMonaco | null,
  store: null as MemoryStore | null,
  settings: {
    id: "singleton",
    paused: false,
    monacoApiKey: "enc:v1:key",
    monacoMcpUrl: "https://mcp.monaco.com",
    monacoUserId: "01a07e48-13a5-7b86-96d7-a34da1ff1ff6",
    emailCampaignId: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
    emailCampaignName: null as string | null,
    emailTemplateId: "01a19d93-9430-791e-b90d-24c8dd8b24c8",
    linkedinCampaignId: "01a18ec7-c6bc-75f5-be0e-2b4632feb162",
    linkedinCampaignName: null as string | null,
    linearApiKey: null,
    updatedByEmail: null as string | null,
  },
  updates: [] as object[],
}));
const fake = () => state.fake!;
const store = () => state.store!;
const settings = state.settings;

vi.mock("~/server/clients/db", () => ({
  db: {
    sdrSettings: {
      update: vi.fn(async (args: { data: Record<string, string | null> }) => {
        state.updates.push(args.data);
        Object.assign(state.settings, args.data);
        return state.settings;
      }),
    },
    sdrLedger: {
      updateMany: vi.fn(
        async (args: { where: { key: string }; data: Partial<LedgerRow> }) => {
          const row = store().rows.get(args.where.key);
          if (row) Object.assign(row, args.data);
          return { count: row ? 1 : 0 };
        },
      ),
    },
  },
}));
vi.mock("./settings", () => ({
  getSdrSettings: async () => state.settings,
  decryptSdrKeys: () => ({ monaco: "key", linear: null }),
}));
vi.mock("./transport", () => ({
  openMonaco: async () => ({
    caller: (tool: never, args: never) => fake().caller(tool, args),
    close: async () => undefined,
  }),
}));
vi.mock("./store-db", () => ({
  dbStore: {
    claim: (row: never) => store().claim(row),
    update: (key: never, patch: never) => store().update(key, patch),
  },
}));

import { FakeMonaco as FakeMonacoClass } from "./testing/fake-monaco";
import { MemoryStore as MemoryStoreClass } from "./testing/memory-store";
import {
  assignCampaign,
  launchCampaign,
  listCampaignsView,
  setCampaignStatus,
} from "./campaigns";

beforeEach(() => {
  state.fake = new FakeMonacoClass();
  state.store = new MemoryStoreClass();
  state.updates.length = 0;
  settings.emailCampaignId = "01a19d93-cc30-7349-9afe-7f278f1a7f8c";
  settings.emailCampaignName = null;
  settings.linkedinCampaignId = "01a18ec7-c6bc-75f5-be0e-2b4632feb162";
  settings.linkedinCampaignName = null;
  fake().template({
    id: "11111111-1111-4111-8111-111111111111",
    name: "Email intro",
    steps: [{ index: 1, type: "auto_email" }],
  });
  fake().template({
    id: "22222222-2222-4222-8222-222222222222",
    name: "LinkedIn note",
    steps: [
      { index: 1, type: "auto_linkedin_connection" },
      { index: 2, type: "auto_linkedin_message" },
    ],
  });
});

describe("campaigns from the command center", () => {
  it("lists Monaco's campaigns with their template and which lane feeds them", async () => {
    fake().campaign({
      id: settings.emailCampaignId,
      name: "Thomas Email Daily",
      template_id: "11111111-1111-4111-8111-111111111111",
    });
    fake().campaign({ id: "camp_draft", name: "Draft", status: "draft" });
    const view = await listCampaignsView();
    expect(view.campaigns.map((c) => c.name)).toEqual(["Thomas Email Daily"]);
    expect(view.campaigns[0]).toMatchObject({
      templateName: "Email intro",
      usedBy: ["email_outbound"],
      status: "active",
    });
    expect(view.templates.map((t) => t.channel)).toEqual(["email", "linkedin"]);
    expect(view.operatorSenderId).toBe(fake().meId);
    expect(fake().writes()).toEqual([]);
  });

  it("launches a campaign: seed audience, the campaign routed to the operator, set active, lane pointed at it", async () => {
    const created = await launchCampaign(
      {
        name: "Email Daily Dec",
        templateId: "11111111-1111-4111-8111-111111111111",
        dailyRate: 20,
        startPaused: false,
        prioritized: false,
        endDate: null,
        assignTo: "email_outbound",
      },
      "thomas@hydradb.com",
    );
    expect(
      fake()
        .writes()
        .map((w) => w.tool),
    ).toEqual(["create_audience", "create_campaign", "update_campaign"]);
    const create = fake().calls.find((c) => c.tool === "create_campaign")!.args;
    expect(create).toMatchObject({
      name: "Email Daily Dec",
      template_id: "11111111-1111-4111-8111-111111111111",
      distribution: { mode: "percentage", sender_ids: [fake().meId] },
      autopilot_settings: {
        sender_rates: [{ sender_id: fake().meId, daily_rate_target: 20 }],
      },
    });
    expect(fake().campaigns[0]!.status).toBe("active");
    expect(created).toMatchObject({
      status: "active",
      usedBy: ["email_outbound"],
    });
    expect(settings.emailCampaignId).toBe(created.id);
    expect(settings.emailCampaignName).toBe("Email Daily Dec");
    expect(settings.emailTemplateId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    const row = [...store().rows.values()].find((r) => r.kind === "campaign");
    expect(row).toMatchObject({
      status: "done",
      campaignId: created.id,
      reasonCode: "active",
    });
  });

  it("refuses to launch the same name twice from here, before any Monaco write", async () => {
    const input = {
      name: "Once",
      templateId: "11111111-1111-4111-8111-111111111111",
      dailyRate: null,
      startPaused: true,
      prioritized: false,
      endDate: null,
      assignTo: null,
    };
    await launchCampaign(input, "thomas@hydradb.com");
    expect(fake().campaigns[0]!.status).toBe("paused");
    expect(
      fake().calls.find((c) => c.tool === "create_campaign")!.args
        .autopilot_settings,
    ).toBeUndefined();
    fake().calls = [];
    await expect(
      launchCampaign(input, "thomas@hydradb.com"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake().writes()).toEqual([]);
  });

  it("will not point the email lane at a LinkedIn campaign", async () => {
    fake().campaign({
      id: "33333333-3333-4333-8333-333333333333",
      name: "LinkedIn Q4",
      template_id: "22222222-2222-4222-8222-222222222222",
    });
    await expect(
      assignCampaign(
        "email_outbound",
        "33333333-3333-4333-8333-333333333333",
        "thomas@hydradb.com",
      ),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.updates).toEqual([]);
    const view = await assignCampaign(
      "linkedin_outbound",
      "33333333-3333-4333-8333-333333333333",
      "thomas@hydradb.com",
    );
    expect(view.usedBy).toEqual(["linkedin_outbound"]);
    expect(settings.linkedinCampaignName).toBe("LinkedIn Q4");
    expect(fake().writes()).toEqual([]);
  });

  it("pauses and resumes a campaign with one ledger row each", async () => {
    fake().campaign({
      id: "44444444-4444-4444-8444-444444444444",
      name: "Live",
    });
    const paused = await setCampaignStatus(
      "44444444-4444-4444-8444-444444444444",
      "paused",
      "thomas@hydradb.com",
    );
    expect(paused.status).toBe("paused");
    const back = await setCampaignStatus(
      "44444444-4444-4444-8444-444444444444",
      "active",
      "thomas@hydradb.com",
    );
    expect(back.status).toBe("active");
    const rows = [...store().rows.values()].filter(
      (r) => r.kind === "campaign",
    );
    expect(rows.map((r) => r.reasonCode)).toEqual(["paused", "active"]);
    expect(rows.every((r) => r.status === "done")).toBe(true);
  });
});
