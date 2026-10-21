import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as WhatsAppClient from "~/server/clients/whatsapp";

const mocks = vi.hoisted(() => ({
  env: { WHATSAPP_ALLOWED_NUMBERS: "447700900123" },
  eventUpdate: vi.fn(),
  eventCount: vi.fn(),
  eventDeleteMany: vi.fn(),
  eventCreate: vi.fn(),
  identityFindFirst: vi.fn(),
  identityFindUnique: vi.fn(),
  identityUpdate: vi.fn(),
  claimWhatsAppLink: vi.fn(),
  sendWhatsAppText: vi.fn(),
  setWhatsAppActive: vi.fn(),
  runWhatsAppSegment: vi.fn(),
  canUseAssistantBrief: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/db", () => ({
  db: {
    inboundEvent: {
      update: mocks.eventUpdate,
      count: mocks.eventCount,
      deleteMany: mocks.eventDeleteMany,
      create: mocks.eventCreate,
    },
    channelIdentity: {
      findFirst: mocks.identityFindFirst,
      findUnique: mocks.identityFindUnique,
      update: mocks.identityUpdate,
    },
  },
}));
vi.mock("~/server/clients/whatsapp", async (importOriginal) => {
  const actual = await importOriginal<typeof WhatsAppClient>();
  return { ...actual, sendWhatsAppText: mocks.sendWhatsAppText };
});
vi.mock("~/server/clients/redis", () => ({
  setWhatsAppActive: mocks.setWhatsAppActive,
}));
vi.mock("~/server/assistant/access", () => ({
  canUseAssistantBrief: mocks.canUseAssistantBrief,
}));
vi.mock("~/server/assistant/channels/whatsapp-link", () => ({
  WHATSAPP_KIND: "whatsapp",
  claimWhatsAppLink: mocks.claimWhatsAppLink,
}));
vi.mock("./whatsapp-segment", () => ({
  runWhatsAppSegment: mocks.runWhatsAppSegment,
}));

import { Prisma } from "~/generated/prisma/client";
import {
  handleWhatsAppMessage,
  recordInboundEvent,
  WHATSAPP_REPLIES,
} from "./inbound";

const now = new Date("2026-10-21T12:00:00.000Z");
const owner = "447700900123";

function text(body: string, from = owner) {
  return { from, id: "wamid.1", type: "text", text: { body } };
}

const activeIdentity = {
  id: "id_1",
  instanceId: "inst_1",
  instance: { user: { email: "owner@example.com", emailVerified: true } },
};

function statusSet(): string | undefined {
  const call = mocks.eventUpdate.mock.calls.at(-1)?.[0] as
    | { data: { status: string } }
    | undefined;
  return call?.data.status;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.eventUpdate.mockResolvedValue({});
  mocks.eventDeleteMany.mockResolvedValue({ count: 0 });
  mocks.eventCount.mockResolvedValue(0);
  mocks.identityFindFirst.mockResolvedValue(activeIdentity);
  mocks.identityUpdate.mockResolvedValue({});
  mocks.canUseAssistantBrief.mockReturnValue(true);
  mocks.sendWhatsAppText.mockResolvedValue(undefined);
  mocks.runWhatsAppSegment.mockResolvedValue(undefined);
});

describe("recordInboundEvent", () => {
  it("returns null for a message Meta already delivered", async () => {
    mocks.eventCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("dup", {
        code: "P2002",
        clientVersion: "7",
      }),
    );
    expect(await recordInboundEvent(text("hi"))).toBeNull();
  });

  it("stores ids only, never the text", async () => {
    mocks.eventCreate.mockResolvedValue({ id: "evt_1" });
    expect(await recordInboundEvent(text("secret plans"))).toBe("evt_1");
    expect(JSON.stringify(mocks.eventCreate.mock.calls)).not.toContain(
      "secret plans",
    );
  });
});

describe("handleWhatsAppMessage", () => {
  it("routes a linked owner's text into the Assistant thread", async () => {
    await handleWhatsAppMessage(text("What's on today?"), "evt_1", 1000, now);

    expect(mocks.setWhatsAppActive).toHaveBeenCalledWith("inst_1", "wamid.1");
    expect(mocks.runWhatsAppSegment).toHaveBeenCalledWith({
      instanceId: "inst_1",
      waId: owner,
      messageId: "wamid.1",
      text: "What's on today?",
      segment: 1,
      conversationId: null,
      sentText: false,
      invocationStartedAt: 1000,
    });
    expect(statusSet()).toBe("routed");
  });

  it("never answers a number outside the allow-list", async () => {
    await handleWhatsAppMessage(text("hi", "15550009999"), "evt_1", 1000, now);

    expect(mocks.sendWhatsAppText).not.toHaveBeenCalled();
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
    expect(statusSet()).toBe("ignored");
  });

  it("handles a link code in code, without an agent turn", async () => {
    mocks.claimWhatsAppLink.mockResolvedValue({ kind: "pending" });
    mocks.identityFindUnique.mockResolvedValue({ displayHint: "+44 •••• 123" });

    await handleWhatsAppMessage(text("LINK 7F3K-9QXA"), "evt_1", 1000, now);

    expect(mocks.claimWhatsAppLink).toHaveBeenCalledWith(
      owner,
      "7F3K9QXA",
      now,
    );
    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.linkPending("+44 •••• 123"),
    );
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
    expect(statusSet()).toBe("link_pending");
  });

  it("counts a wrong code as a failed attempt", async () => {
    mocks.claimWhatsAppLink.mockResolvedValue({ kind: "invalid" });

    await handleWhatsAppMessage(text("LINK 7F3K-9QXA"), "evt_1", 1000, now);

    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.linkInvalid,
    );
    expect(statusSet()).toBe("link_failed");
  });

  it("goes quiet after five failed codes in a day", async () => {
    mocks.eventCount.mockResolvedValue(5);

    await handleWhatsAppMessage(text("LINK 7F3K-9QXA"), "evt_1", 1000, now);

    expect(mocks.claimWhatsAppLink).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppText).not.toHaveBeenCalled();
  });

  it("points an unlinked number to the web once a day", async () => {
    mocks.identityFindFirst.mockResolvedValue(null);

    await handleWhatsAppMessage(text("hi"), "evt_1", 1000, now);
    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.notLinked,
    );

    mocks.sendWhatsAppText.mockClear();
    mocks.eventCount.mockResolvedValue(1);
    await handleWhatsAppMessage(text("hi again"), "evt_2", 1000, now);
    expect(mocks.sendWhatsAppText).not.toHaveBeenCalled();
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
  });

  it("unlinks on STOP before any agent turn", async () => {
    await handleWhatsAppMessage(text("STOP"), "evt_1", 1000, now);

    expect(mocks.identityUpdate).toHaveBeenCalledWith({
      where: { id: "id_1" },
      data: { status: "revoked", revokedAt: now },
    });
    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.unlinked,
    );
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
  });

  it("refuses accounts outside the Assistant gate", async () => {
    mocks.canUseAssistantBrief.mockReturnValue(false);

    await handleWhatsAppMessage(text("hi"), "evt_1", 1000, now);

    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.notEnabled,
    );
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
  });

  it("answers non-text messages without a turn", async () => {
    await handleWhatsAppMessage(
      { from: owner, id: "wamid.1", type: "image" },
      "evt_1",
      1000,
      now,
    );

    expect(mocks.sendWhatsAppText).toHaveBeenCalledWith(
      owner,
      WHATSAPP_REPLIES.textOnly,
    );
    expect(mocks.runWhatsAppSegment).not.toHaveBeenCalled();
  });
});
