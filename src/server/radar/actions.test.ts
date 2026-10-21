import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as RadarSlackModule from "~/server/clients/radar-slack";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock("~/server/clients/radar-slack", async (orig) => ({
  ...(await orig<typeof RadarSlackModule>()),
  ...(await import("./testing/harness")).slackMock,
}));
const composioMock = vi.hoisted(() => ({
  execute:
    vi.fn<
      (
        slug: string,
        body: { userId: string; arguments: Record<string, string | boolean> },
      ) => Promise<{ successful: boolean; data: unknown; error: string | null }>
    >(),
  getComposioForUser: vi.fn<(userId: string) => Promise<unknown>>(),
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: composioMock.getComposioForUser,
}));

import { RadarSlackError } from "~/server/clients/radar-slack";
import type { SlackSharePayload } from "./action-payloads";
import {
  approveAction,
  cancelAction,
  createAction,
  executeRadarActionOnce,
  listCompanyActions,
  previewHashOf,
} from "./actions";
import { fakeDb } from "./testing/fake-db";
import { slackMock } from "./testing/harness";

// The action ledger (docs/radar-redesign-plan.md 6.1): one approval, one
// send, a definite failure released for another try, an unknown outcome
// never resent.

const ME = { userId: "user_me", email: "me@example.com" };
const OTHER = { userId: "user_other", email: "other@example.com" };

const message: SlackSharePayload["message"] = {
  fallbackText: "Radar: Acme Example",
  blocks: [
    { type: "header", text: { type: "plain_text", text: "Acme Example" } },
    { type: "section", text: { type: "mrkdwn", text: "Why: 2 competitors" } },
  ],
};

function payload(as: SlackSharePayload["as"] = "me"): SlackSharePayload {
  return { channelId: "C0123456789", channelLabel: "#radar", as, message };
}

async function draft(as: SlackSharePayload["as"] = "me") {
  const row = await createAction({
    kind: "slack_share",
    riskClass: "r3",
    status: "draft",
    companyId: "company_1",
    payload: payload(as),
    summary: "Post Acme Example to #radar",
    actor: ME,
    previewHash: previewHashOf(JSON.stringify(message)),
  });
  return row;
}

beforeEach(() => {
  fakeDb.reset();
  fakeDb.seed("radarCompany", { id: "company_1", name: "Acme Example" });
  slackMock.sendRadarSlackMessage.mockReset();
});

describe("approveAction", () => {
  it("refuses a stale preview, a foreign actor and a non-draft", async () => {
    const row = await draft();
    expect(
      await approveAction({
        actionId: row.id,
        actor: ME,
        previewHash: "0".repeat(64),
      }),
    ).toMatchObject({ ok: false, code: "PRECONDITION_FAILED" });
    expect(
      await approveAction({
        actionId: row.id,
        actor: OTHER,
        previewHash: row.previewHash ?? "",
      }),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const ok = await approveAction({
      actionId: row.id,
      actor: ME,
      previewHash: row.previewHash ?? "",
    });
    expect(ok.ok).toBe(true);
    expect(
      await approveAction({
        actionId: row.id,
        actor: ME,
        previewHash: row.previewHash ?? "",
      }),
    ).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(
      await approveAction({
        actionId: "nope",
        actor: ME,
        previewHash: "a".repeat(64),
      }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("executeRadarActionOnce", () => {
  it("sends an approved action exactly once, as the actor's own Slack", async () => {
    const row = await draft("me");
    await approveAction({
      actionId: row.id,
      actor: ME,
      previewHash: row.previewHash ?? "",
    });
    slackMock.sendRadarSlackMessage.mockResolvedValue({
      ts: "1700000000.000100",
    });

    const [first, second] = await Promise.all([
      executeRadarActionOnce(row.id),
      executeRadarActionOnce(row.id),
    ]);
    const outcomes = [first.outcome, second.outcome].sort();
    expect(outcomes).toEqual(["sent", "skipped"]);
    expect(slackMock.sendRadarSlackMessage).toHaveBeenCalledTimes(1);
    const [sender, sent] = slackMock.sendRadarSlackMessage.mock.calls[0] ?? [];
    expect(sender).toEqual({ appUserId: "user_me", channelId: "C0123456789" });
    expect(sent?.fallbackText).toBe("Radar: Acme Example");

    const [view] = await listCompanyActions("company_1");
    expect(view).toMatchObject({
      status: "sent",
      externalId: "1700000000.000100",
      kind: "slack_share",
      actorEmail: "me@example.com",
    });
    expect(await executeRadarActionOnce(row.id)).toEqual({
      outcome: "skipped",
      reason: "not_approved",
    });
  });

  it("posts as the configured Radar sender when asked, and fails closed without one", async () => {
    const row = await draft("sender");
    await approveAction({
      actionId: row.id,
      actor: ME,
      previewHash: row.previewHash ?? "",
    });
    expect(await executeRadarActionOnce(row.id)).toEqual({
      outcome: "released",
      error: "no_sender",
    });
    const [back] = await listCompanyActions("company_1");
    expect(back?.status).toBe("approved");
    expect(back?.error).toBe("no_sender");

    // getRadarSettings upserted the singleton above; point its sender.
    await fakeDb.radarSettings.update({
      where: { id: "singleton" },
      data: {
        slackSenderUserId: "user_example_sender",
        slackSenderEmail: "sender@example.com",
      },
    });
    slackMock.sendRadarSlackMessage.mockResolvedValue({ ts: "1.2" });
    expect(await executeRadarActionOnce(row.id)).toEqual({
      outcome: "sent",
      externalId: "1.2",
    });
    expect(slackMock.sendRadarSlackMessage.mock.calls[0]?.[0]).toEqual({
      appUserId: "user_example_sender",
      channelId: "C0123456789",
    });
  });

  it("releases a definite failure for a later try and freezes an unknown outcome", async () => {
    const a = await draft();
    await approveAction({
      actionId: a.id,
      actor: ME,
      previewHash: a.previewHash ?? "",
    });
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("not in channel", "not_in_channel", "not_delivered"),
    );
    expect(await executeRadarActionOnce(a.id)).toEqual({
      outcome: "released",
      error: "not_in_channel",
    });
    slackMock.sendRadarSlackMessage.mockResolvedValueOnce({ ts: "9.9" });
    expect((await executeRadarActionOnce(a.id)).outcome).toBe("sent");

    const b = await draft();
    await approveAction({
      actionId: b.id,
      actor: ME,
      previewHash: b.previewHash ?? "",
    });
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new Error("socket hang up"),
    );
    expect(await executeRadarActionOnce(b.id)).toEqual({
      outcome: "unknown",
      error: "Error",
    });
    expect(await executeRadarActionOnce(b.id)).toEqual({
      outcome: "skipped",
      reason: "not_approved",
    });
    const views = await listCompanyActions("company_1");
    expect(views.find((v) => v.id === b.id)?.status).toBe("unknown");
    expect(slackMock.sendRadarSlackMessage).toHaveBeenCalledTimes(3);
  });
});

describe("email drafts through Gmail", () => {
  async function emailDraft(to: string | null) {
    return createAction({
      kind: "email_draft",
      riskClass: "r1",
      status: "draft",
      companyId: "company_1",
      payload: {
        to,
        subject: "Your post on recall",
        body: "Hi Priya",
        rationale: "answers her post",
      },
      summary: "Email draft to Priya",
      actor: ME,
      previewHash: previewHashOf("Your post on recall\n\nHi Priya"),
    });
  }

  beforeEach(() => {
    composioMock.execute.mockReset();
    composioMock.getComposioForUser.mockReset();
    composioMock.getComposioForUser.mockResolvedValue({
      client: { tools: { execute: composioMock.execute } },
      composioUserId: "trustclaw_user_me",
      instanceId: "inst_me",
    });
  });

  it("creates the draft in the actor's Gmail once and records its id", async () => {
    const row = await emailDraft("priya@example.com");
    await approveAction({
      actionId: row.id,
      actor: ME,
      previewHash: row.previewHash ?? "",
    });
    composioMock.execute.mockResolvedValue({
      successful: true,
      data: { id: "r-draft-1" },
      error: null,
    });
    expect(await executeRadarActionOnce(row.id)).toEqual({
      outcome: "sent",
      externalId: "r-draft-1",
    });
    const [slug, body] = composioMock.execute.mock.calls[0] ?? [];
    expect(slug).toBe("GMAIL_CREATE_EMAIL_DRAFT");
    expect(body).toEqual({
      userId: "trustclaw_user_me",
      arguments: {
        recipient_email: "priya@example.com",
        subject: "Your post on recall",
        body: "Hi Priya",
        is_html: false,
      },
      dangerouslySkipVersionCheck: true,
    });
    expect(await executeRadarActionOnce(row.id)).toEqual({
      outcome: "skipped",
      reason: "not_approved",
    });
  });

  it("releases when the recipient is missing or Gmail is not connected, freezes on a network error", async () => {
    const noTo = await emailDraft(null);
    await approveAction({
      actionId: noTo.id,
      actor: ME,
      previewHash: noTo.previewHash ?? "",
    });
    expect(await executeRadarActionOnce(noTo.id)).toEqual({
      outcome: "released",
      error: "no_recipient",
    });
    expect(composioMock.execute).not.toHaveBeenCalled();

    const row = await emailDraft("priya@example.com");
    await approveAction({
      actionId: row.id,
      actor: ME,
      previewHash: row.previewHash ?? "",
    });
    composioMock.execute.mockResolvedValueOnce({
      successful: false,
      data: null,
      error: "No connected account found for gmail",
    });
    const released = await executeRadarActionOnce(row.id);
    expect(released.outcome).toBe("released");
    composioMock.execute.mockRejectedValueOnce(new Error("ECONNRESET"));
    const unknown = await executeRadarActionOnce(row.id);
    expect(unknown.outcome).toBe("unknown");
    const views = await listCompanyActions("company_1");
    expect(views.find((v) => v.id === row.id)?.status).toBe("unknown");
  });
});

describe("cancelAction and manual rows", () => {
  it("cancels a draft only for its actor, and lists manual touches with their kind", async () => {
    const row = await draft();
    expect(
      await cancelAction({ actionId: row.id, actor: OTHER }),
    ).toMatchObject({
      ok: false,
    });
    expect(await cancelAction({ actionId: row.id, actor: ME })).toEqual({
      ok: true,
    });
    await createAction({
      kind: "linkedin_touch",
      riskClass: "r2",
      status: "done_manually",
      companyId: "company_1",
      personId: "person_1",
      payload: {
        touch: "like",
        personName: "Priya Example",
        url: null,
        text: null,
      },
      summary: "Like the post · Priya Example",
      actor: ME,
    });
    const views = await listCompanyActions("company_1");
    expect(views.map((v) => [v.kind, v.status, v.touch])).toEqual([
      ["linkedin_touch", "done_manually", "like"],
      ["slack_share", "cancelled", null],
    ]);
    expect(views[0]?.sentAt).not.toBeNull();
  });
});
