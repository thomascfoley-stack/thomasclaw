import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: { CRON_SECRET: "cron-secret" as string | undefined },
  findIdentity: vi.fn(),
  getWhatsAppActive: vi.fn(),
  claimWhatsAppContinuation: vi.fn(),
  runWhatsAppSegment: vi.fn(),
  sendWhatsAppText: vi.fn(),
  canUseAssistantBrief:
    vi.fn<
      (
        user: { email: string; emailVerified: boolean } | null | undefined,
      ) => boolean
    >(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: { channelIdentity: { findFirst: mocks.findIdentity } },
}));
vi.mock("~/server/clients/redis", () => ({
  getWhatsAppActive: mocks.getWhatsAppActive,
  claimWhatsAppContinuation: mocks.claimWhatsAppContinuation,
}));
vi.mock("~/server/clients/whatsapp", () => ({
  sendWhatsAppText: mocks.sendWhatsAppText,
}));
vi.mock("~/server/assistant/access", () => ({
  ASSISTANT_NOT_ENABLED_MESSAGE:
    "The Assistant is not enabled for this account.",
  canUseAssistantBrief: mocks.canUseAssistantBrief,
}));
vi.mock("~/server/assistant/channels/whatsapp-link", () => ({
  WHATSAPP_KIND: "whatsapp",
}));
vi.mock("../whatsapp-segment", () => ({
  runWhatsAppSegment: mocks.runWhatsAppSegment,
}));

import { POST } from "./route";

const validBody = {
  instanceId: "inst_1",
  waId: "447700900123",
  messageId: "wamid.1",
  text: "Research all 109 rows",
  conversationId: "conv_assistant",
  sentText: false,
  segment: 2,
};

function continueRequest(
  body: Record<string, unknown> = validBody,
  authorization = "Bearer cron-secret",
): Request {
  return new Request("http://localhost/api/channels/whatsapp/continue", {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.CRON_SECRET = "cron-secret";
  mocks.findIdentity.mockResolvedValue({
    id: "id_1",
    instance: { user: { email: "owner@example.com", emailVerified: true } },
  });
  mocks.canUseAssistantBrief.mockReturnValue(true);
  mocks.sendWhatsAppText.mockResolvedValue(undefined);
  mocks.getWhatsAppActive.mockResolvedValue("wamid.1");
  mocks.claimWhatsAppContinuation.mockResolvedValue(true);
  mocks.runWhatsAppSegment.mockResolvedValue(undefined);
});

describe("POST /api/channels/whatsapp/continue", () => {
  it("rejects callers without the server secret", async () => {
    const res = await POST(continueRequest(undefined, "Bearer nope"));
    expect(res.status).toBe(401);
    expect(mocks.claimWhatsAppContinuation).not.toHaveBeenCalled();
  });

  it("fails closed when CRON_SECRET isn't set", async () => {
    mocks.env.CRON_SECRET = undefined;
    const res = await POST(continueRequest(undefined, "Bearer undefined"));
    expect(res.status).toBe(503);
  });

  it("rejects segment numbers past the chain cap", async () => {
    const res = await POST(continueRequest({ ...validBody, segment: 999 }));
    expect(res.status).toBe(400);
  });

  it("ends the chain when the number was unlinked mid-run", async () => {
    mocks.findIdentity.mockResolvedValue(null);
    const res = await POST(continueRequest());
    expect(res.status).toBe(404);
    expect(mocks.findIdentity).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          kind: "whatsapp",
          externalUserId: "447700900123",
          instanceId: "inst_1",
          status: "active",
        },
      }),
    );
  });

  it("stands down when a newer message took over", async () => {
    mocks.getWhatsAppActive.mockResolvedValue("wamid.2");
    const res = await POST(continueRequest());
    expect(res.status).toBe(200);
    expect(mocks.claimWhatsAppContinuation).not.toHaveBeenCalled();
  });

  it("starts each segment once", async () => {
    mocks.claimWhatsAppContinuation.mockResolvedValue(false);
    const res = await POST(continueRequest());
    expect(res.status).toBe(409);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("runs the next segment after answering", async () => {
    const res = await POST(continueRequest());
    expect(res.status).toBe(202);
    const run = mocks.after.mock.calls[0]?.[0] as () => Promise<void>;
    await run();
    const [params] = mocks.runWhatsAppSegment.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(params).toMatchObject(validBody);
    expect(typeof params.invocationStartedAt).toBe("number");
  });

  it("ends the chain without running once the gate no longer lets the user in", async () => {
    mocks.canUseAssistantBrief.mockReturnValue(false);
    const res = await POST(continueRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ continued: false });
    expect(mocks.canUseAssistantBrief).toHaveBeenCalledWith({
      email: "owner@example.com",
      emailVerified: true,
    });
    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      "447700900123",
      "The Assistant is not enabled for this account.",
    );
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
  });
});
