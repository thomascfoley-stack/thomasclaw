import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as NextServer from "next/server";

const SECRET = "app-secret-0123456789abcdef";
const VERIFY = "verify-token-0123456789";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: {
    WHATSAPP_ENABLED: "true" as string | undefined,
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "pnid_1",
    WHATSAPP_APP_SECRET: "app-secret-0123456789abcdef",
    WHATSAPP_VERIFY_TOKEN: "verify-token-0123456789",
    WHATSAPP_ALLOWED_NUMBERS: "447700900123",
  },
  recordInboundEvent: vi.fn(),
  handleWhatsAppMessage: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof NextServer>();
  return { ...actual, after: mocks.after };
});
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("./inbound", () => ({
  recordInboundEvent: mocks.recordInboundEvent,
  handleWhatsAppMessage: mocks.handleWhatsAppMessage,
}));

import { GET, POST } from "./route";

function payload(from = "447700900123", phoneNumberId = "pnid_1") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba_1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId },
              messages: [
                { from, id: "wamid.1", type: "text", text: { body: "hi" } },
              ],
            },
          },
        ],
      },
    ],
  };
}

function signedPost(body: string, secret = SECRET): Request {
  return new Request("http://localhost/api/channels/whatsapp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
    body,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.WHATSAPP_ENABLED = "true";
  mocks.recordInboundEvent.mockResolvedValue("evt_1");
  mocks.handleWhatsAppMessage.mockResolvedValue(undefined);
});

describe("GET /api/channels/whatsapp", () => {
  it("echoes the challenge for our verify token", async () => {
    const res = await GET(
      new Request(
        `http://localhost/api/channels/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`,
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("12345");
  });

  it("refuses any other token", async () => {
    const res = await GET(
      new Request(
        "http://localhost/api/channels/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345",
      ),
    );
    expect(res.status).toBe(403);
  });

  it("is off unless WHATSAPP_ENABLED is true", async () => {
    mocks.env.WHATSAPP_ENABLED = undefined;
    const res = await GET(
      new Request(
        `http://localhost/api/channels/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`,
      ),
    );
    expect(res.status).toBe(503);
  });
});

describe("POST /api/channels/whatsapp", () => {
  it("rejects a body not signed with the app secret", async () => {
    const body = JSON.stringify(payload());
    const res = await POST(signedPost(body, "another-secret-0123456789"));

    expect(res.status).toBe(401);
    expect(mocks.recordInboundEvent).not.toHaveBeenCalled();
  });

  it("records the message before the ACK and handles it after", async () => {
    const res = await POST(signedPost(JSON.stringify(payload())));

    expect(res.status).toBe(200);
    expect(mocks.recordInboundEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: "wamid.1", from: "447700900123" }),
    );
    expect(mocks.after).toHaveBeenCalledTimes(1);
    const run = mocks.after.mock.calls[0]?.[0] as () => Promise<void>;
    await run();
    expect(mocks.handleWhatsAppMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "wamid.1" }),
      "evt_1",
      expect.any(Number),
    );
  });

  it("treats a Meta retry as already handled", async () => {
    mocks.recordInboundEvent.mockResolvedValue(null);

    const res = await POST(signedPost(JSON.stringify(payload())));

    expect(res.status).toBe(200);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("drops senders outside the allow-list without storing anything", async () => {
    const res = await POST(signedPost(JSON.stringify(payload("15550009999"))));

    expect(res.status).toBe(200);
    expect(mocks.recordInboundEvent).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("ignores messages addressed to another business number", async () => {
    const res = await POST(
      signedPost(JSON.stringify(payload("447700900123", "pnid_other"))),
    );

    expect(res.status).toBe(200);
    expect(mocks.recordInboundEvent).not.toHaveBeenCalled();
  });
});
