import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  create: vi.fn(),
  toolkits: vi.fn(),
  execute: vi.fn<
    (
      slug: string,
      body: {
        userId: string;
        connectedAccountId: string;
        arguments: Record<string, string | number | boolean>;
      },
    ) => Promise<{ successful: boolean; data: object; error: string | null }>
  >(),
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: mocks.context,
}));
vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-send-env")).fakeLedger,
}));
import { getDraftSendView } from "./draft-preview";
import { SEND_STALE_MS } from "./ledger";
import { SEND_CALL_MS, sendAssistantDraft } from "./send-draft";
import {
  draftResponse,
  fakeLedger,
  resetFakeLedger,
} from "./testing/fake-send-env";

type SendResult = { successful: boolean; data: object; error: string | null };

function respond(
  options: {
    draft?: () => object;
    send?: () => Promise<SendResult>;
  } = {},
) {
  mocks.execute.mockImplementation(async (slug) => {
    if (slug === "GMAIL_GET_PROFILE") {
      return {
        successful: true,
        data: { emailAddress: "me@example.com" },
        error: null,
      };
    }
    if (slug === "GMAIL_GET_DRAFT") {
      return {
        successful: true,
        data: (options.draft ?? (() => draftResponse()))(),
        error: null,
      };
    }
    return (
      options.send ??
      (async () => ({
        successful: true,
        data: { id: "beef02", threadId: "thread-9", labelIds: ["SENT"] },
        error: null,
      }))
    )();
  });
}

const sends = () =>
  mocks.execute.mock.calls.filter(([slug]) => slug === "GMAIL_SEND_DRAFT");

async function previewHash(): Promise<string> {
  const view = await getDraftSendView("user_a", "r-123");
  if (view.state !== "ready") throw new Error(`not ready: ${view.state}`);
  return view.previewHash;
}

const send = (previewHash: string, now?: Date) =>
  sendAssistantDraft(
    "user_a",
    { draftId: "r-123", previewHash, confirm: true },
    now,
  );

beforeEach(() => {
  vi.clearAllMocks();
  resetFakeLedger();
  mocks.context.mockResolvedValue({
    client: { create: mocks.create, tools: { execute: mocks.execute } },
    composioUserId: "trustclaw_user_a",
    instanceId: "instance_a",
  });
  mocks.create.mockResolvedValue({ toolkits: mocks.toolkits });
  mocks.toolkits.mockResolvedValue({
    items: [
      {
        slug: "gmail",
        connection: { isActive: true, connectedAccount: { id: "ca_mail_a" } },
      },
    ],
  });
  respond();
});
afterEach(() => vi.useRealTimers());

describe("sendAssistantDraft", () => {
  it("re-reads the draft, claims the row, sends once as the user and records it", async () => {
    const hash = await previewHash();
    mocks.execute.mockClear();

    const result = await send(hash);

    expect(result).toEqual({
      outcome: "sent",
      sentAt: expect.any(String) as string,
      url: "https://mail.google.com/mail/u/?authuser=me%40example.com#sent/beef02",
      alreadySent: false,
    });
    expect(mocks.execute.mock.calls.map(([slug]) => slug).sort()).toEqual([
      "GMAIL_GET_DRAFT",
      "GMAIL_GET_PROFILE",
      "GMAIL_SEND_DRAFT",
    ]);
    for (const [, body] of mocks.execute.mock.calls) {
      expect(body.userId).toBe("trustclaw_user_a");
      expect(body.connectedAccountId).toBe("ca_mail_a");
    }
    expect(sends()[0]?.[1].arguments).toEqual({
      user_id: "me",
      draft_id: "r-123",
    });
    expect(fakeLedger.rows).toEqual([
      expect.objectContaining({
        instanceId: "instance_a",
        userId: "user_a",
        draftId: "r-123",
        threadId: "thread-9",
        previewHash: hash,
        status: "sent",
        sendingAt: expect.any(Date) as Date,
        sentAt: expect.any(Date) as Date,
        sentMessageId: "beef02",
        error: null,
        attempts: 1,
      }),
    ]);
  });

  it("never sends a draft twice: a later tap answers from the ledger, a concurrent one is refused", async () => {
    const hash = await previewHash();
    const [first, second] = await Promise.all([send(hash), send(hash)]);
    expect(sends()).toHaveLength(1);
    expect([first.outcome, second.outcome].sort()).toEqual([
      "in_progress",
      "sent",
    ]);

    mocks.execute.mockClear();
    await expect(send(hash)).resolves.toMatchObject({
      outcome: "sent",
      alreadySent: true,
    });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(fakeLedger.rows).toHaveLength(1);
  });

  it("refuses a changed draft, returns the fresh preview, and claims nothing", async () => {
    const hash = await previewHash();
    respond({
      draft: () => draftResponse({ to: "someone-else@example.com" }),
    });

    const result = await send(hash);

    expect(result.outcome).toBe("changed");
    if (result.outcome !== "changed") return;
    expect(result.view.preview.to).toBe("someone-else@example.com");
    expect(result.view.previewHash).not.toBe(hash);
    expect(sends()).toHaveLength(0);
    expect(fakeLedger.rows).toHaveLength(0);

    await expect(send(result.view.previewHash)).resolves.toMatchObject({
      outcome: "sent",
    });
    expect(sends()).toHaveLength(1);
  });

  it("records a timed-out send as unknown and never sends it again", async () => {
    const hash = await previewHash();
    vi.useFakeTimers();
    respond({ send: () => new Promise(() => undefined) });
    const pending = send(hash);
    await vi.advanceTimersByTimeAsync(SEND_CALL_MS + 1);
    await expect(pending).resolves.toMatchObject({ outcome: "unknown" });
    vi.useRealTimers();
    expect(fakeLedger.rows[0]).toMatchObject({ status: "unknown" });

    respond();
    mocks.execute.mockClear();
    await expect(send(hash)).resolves.toMatchObject({ outcome: "unknown" });
    await expect(getDraftSendView("user_a", "r-123")).resolves.toMatchObject({
      state: "unknown",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("treats an ambiguous provider answer as unknown", async () => {
    const hash = await previewHash();
    respond({
      send: async () => ({
        successful: false,
        data: {},
        error: "503 Backend Error",
      }),
    });
    await expect(send(hash)).resolves.toMatchObject({ outcome: "unknown" });
    expect(fakeLedger.rows[0]).toMatchObject({
      status: "unknown",
      error: "gmail_unconfirmed",
    });
  });

  it("lets the user retry a send Gmail provably refused, on the same row", async () => {
    const hash = await previewHash();
    respond({
      send: async () => ({
        successful: false,
        data: {},
        error: "Request failed with status code 400: Invalid To header",
      }),
    });
    await expect(send(hash)).resolves.toMatchObject({ outcome: "failed" });
    expect(fakeLedger.rows[0]).toMatchObject({
      status: "failed",
      error: "gmail_refused",
    });
    await expect(getDraftSendView("user_a", "r-123")).resolves.toMatchObject({
      state: "ready",
      lastFailure: expect.any(String) as string,
    });

    respond();
    await expect(send(hash)).resolves.toMatchObject({ outcome: "sent" });
    expect(sends()).toHaveLength(2);
    expect(fakeLedger.rows).toHaveLength(1);
    expect(fakeLedger.rows[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("treats an error raised before the request ran as a provable failure", async () => {
    const hash = await previewHash();
    respond({
      send: async () => {
        const error = new Error("Tool not found");
        error.name = "ComposioToolNotFoundError";
        throw error;
      },
    });
    await expect(send(hash)).resolves.toMatchObject({ outcome: "failed" });
    expect(fakeLedger.rows[0]).toMatchObject({
      status: "failed",
      error: "refused:ComposioToolNotFoundError",
    });
  });

  it("turns a claim that died after its marker into unknown, and reclaims one that died before it", async () => {
    const hash = await previewHash();
    const now = new Date("2026-11-03T12:00:00Z");
    const old = new Date(now.getTime() - SEND_STALE_MS - 1);
    fakeLedger.insert({
      draftId: "r-123",
      status: "sending",
      claimToken: "dead",
      claimedAt: old,
      sendingAt: old,
    });
    mocks.execute.mockClear();
    await expect(send(hash, now)).resolves.toMatchObject({
      outcome: "unknown",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(fakeLedger.rows[0]).toMatchObject({
      status: "unknown",
      error: "interrupted",
    });

    resetFakeLedger();
    fakeLedger.insert({
      draftId: "r-123",
      status: "sending",
      claimToken: "dead",
      claimedAt: old,
      sendingAt: null,
    });
    await expect(send(hash, now)).resolves.toMatchObject({ outcome: "sent" });
    expect(sends()).toHaveLength(1);
    expect(fakeLedger.rows[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("leaves a live claim alone without reading or sending", async () => {
    const now = new Date("2026-11-03T12:00:00Z");
    fakeLedger.insert({
      draftId: "r-123",
      status: "sending",
      claimToken: "live",
      claimedAt: new Date(now.getTime() - 5_000),
      sendingAt: new Date(now.getTime() - 4_000),
    });
    await expect(send("a".repeat(64), now)).resolves.toMatchObject({
      outcome: "in_progress",
    });
    await expect(
      getDraftSendView("user_a", "r-123", now),
    ).resolves.toMatchObject({ state: "sending" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("refuses drafts the preview can't show, and gone drafts, before claiming", async () => {
    respond({ draft: () => draftResponse({ attachment: true }) });
    const view = await getDraftSendView("user_a", "r-123");
    expect(view).toMatchObject({
      state: "ready",
      preview: { blocked: { reason: "attachments" } },
    });
    if (view.state !== "ready") return;
    await expect(send(view.previewHash)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });

    mocks.execute.mockImplementation(async (slug) => ({
      successful: slug === "GMAIL_GET_PROFILE",
      data: { emailAddress: "me@example.com" },
      error:
        slug === "GMAIL_GET_PROFILE"
          ? null
          : "Requested entity was not found. (404)",
    }));
    await expect(send(view.previewHash)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(sends()).toHaveLength(0);
    expect(fakeLedger.rows).toHaveLength(0);
  });

  it("requires a connected Gmail account before any call", async () => {
    mocks.toolkits.mockResolvedValue({
      items: [{ slug: "gmail", connection: { isActive: false } }],
    });
    await expect(send("a".repeat(64))).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(fakeLedger.rows).toHaveLength(0);
  });
});
