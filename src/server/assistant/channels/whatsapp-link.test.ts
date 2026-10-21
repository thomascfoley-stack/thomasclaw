import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as WhatsAppClient from "~/server/clients/whatsapp";

const mocks = vi.hoisted(() => ({
  env: {
    WHATSAPP_BUSINESS_NUMBER: "+1 555 000 1234" as string | undefined,
  },
  configured: { value: true },
  codeFindUnique: vi.fn(),
  codeUpdateMany: vi.fn(),
  codeCount: vi.fn(),
  codeCreate: vi.fn(),
  identityFindUnique: vi.fn(),
  identityFindMany: vi.fn(),
  identityUpsert: vi.fn(),
  identityUpdateMany: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("~/server/clients/whatsapp", async (importOriginal) => {
  const actual = await importOriginal<typeof WhatsAppClient>();
  return { ...actual, isWhatsAppConfigured: () => mocks.configured.value };
});
vi.mock("~/server/clients/db", () => {
  const tx = {
    channelLinkCode: {
      findUnique: mocks.codeFindUnique,
      updateMany: mocks.codeUpdateMany,
      count: mocks.codeCount,
      create: mocks.codeCreate,
    },
    channelIdentity: {
      findUnique: mocks.identityFindUnique,
      findMany: mocks.identityFindMany,
      upsert: mocks.identityUpsert,
      updateMany: mocks.identityUpdateMany,
    },
  };
  return {
    db: {
      ...tx,
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

import {
  claimWhatsAppLink,
  confirmWhatsAppLink,
  createWhatsAppLinkCode,
  getWhatsAppLinkState,
  isFreshSession,
  LINK_CODE_TTL_MS,
} from "./whatsapp-link";
import { hashLinkCode } from "./link-code";

const now = new Date("2026-10-21T12:00:00.000Z");
const codeRow = {
  id: "code_1",
  instanceId: "inst_1",
  kind: "whatsapp",
  usedAt: null,
  expiresAt: new Date(now.getTime() + 60_000),
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.configured.value = true;
  mocks.codeFindUnique.mockResolvedValue(codeRow);
  mocks.codeUpdateMany.mockResolvedValue({ count: 1 });
  mocks.identityFindUnique.mockResolvedValue(null);
  mocks.identityUpsert.mockResolvedValue({});
  mocks.identityUpdateMany.mockResolvedValue({ count: 1 });
});

describe("createWhatsAppLinkCode", () => {
  it("stores only the hash and returns a pre-filled wa.me link", async () => {
    mocks.codeCount.mockResolvedValue(0);
    mocks.codeCreate.mockResolvedValue({});

    const result = await createWhatsAppLinkCode("inst_1");

    expect(result.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const data = (
      mocks.codeCreate.mock.calls[0]?.[0] as {
        data: { codeHash: string; expiresAt: Date };
      }
    ).data;
    expect(data.codeHash).toBe(
      hashLinkCode("whatsapp", result.code.replace("-", "")),
    );
    expect(JSON.stringify(mocks.codeCreate.mock.calls)).not.toContain(
      result.code.replace("-", ""),
    );
    expect(data.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      LINK_CODE_TTL_MS,
    );
    expect(result.chatLink).toBe(
      `https://wa.me/15550001234?text=${encodeURIComponent(`LINK ${result.code}`)}`,
    );
  });

  it("caps unused codes at three", async () => {
    mocks.codeCount.mockResolvedValue(3);
    await expect(createWhatsAppLinkCode("inst_1")).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
  });

  it("refuses when WhatsApp isn't configured", async () => {
    mocks.configured.value = false;
    await expect(createWhatsAppLinkCode("inst_1")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});

describe("claimWhatsAppLink", () => {
  it("spends the code and creates a pending identity, never an active one", async () => {
    const result = await claimWhatsAppLink("447700900123", "7F3K9QXA", now);

    expect(result).toEqual({ kind: "pending" });
    expect(mocks.codeUpdateMany).toHaveBeenCalledWith({
      where: { id: "code_1", usedAt: null },
      data: { usedAt: now },
    });
    const upsert = mocks.identityUpsert.mock.calls[0]?.[0] as {
      create: { status: string; instanceId: string; displayHint: string };
      update: { status: string };
    };
    expect(upsert.create).toMatchObject({
      status: "pending",
      instanceId: "inst_1",
      displayHint: "+44 •••• 123",
    });
    expect(upsert.update.status).toBe("pending");
  });

  it.each([
    ["unknown", null],
    ["used", { ...codeRow, usedAt: now }],
    ["expired", { ...codeRow, expiresAt: new Date(now.getTime() - 1) }],
    ["another channel's", { ...codeRow, kind: "signal" }],
  ])("rejects an %s code", async (_label, row) => {
    mocks.codeFindUnique.mockResolvedValue(row);

    expect(await claimWhatsAppLink("447700900123", "7F3K9QXA", now)).toEqual({
      kind: "invalid",
    });
    expect(mocks.identityUpsert).not.toHaveBeenCalled();
  });

  it("loses the race when another message spent the code first", async () => {
    mocks.codeUpdateMany.mockResolvedValue({ count: 0 });
    expect(await claimWhatsAppLink("447700900123", "7F3K9QXA", now)).toEqual({
      kind: "invalid",
    });
    expect(mocks.identityUpsert).not.toHaveBeenCalled();
  });

  it("never moves a number that is active on another account", async () => {
    mocks.identityFindUnique.mockResolvedValue({
      id: "id_9",
      instanceId: "inst_other",
      status: "active",
    });
    expect(await claimWhatsAppLink("447700900123", "7F3K9QXA", now)).toEqual({
      kind: "conflict",
    });
    expect(mocks.identityUpsert).not.toHaveBeenCalled();
  });

  it("reports a number already active on the same account", async () => {
    mocks.identityFindUnique.mockResolvedValue({
      id: "id_1",
      instanceId: "inst_1",
      status: "active",
    });
    expect(await claimWhatsAppLink("447700900123", "7F3K9QXA", now)).toEqual({
      kind: "already_linked",
    });
  });
});

describe("confirmWhatsAppLink", () => {
  it("needs a session created in the last 10 minutes", async () => {
    await expect(
      confirmWhatsAppLink(
        "inst_1",
        "id_1",
        new Date(now.getTime() - 11 * 60_000),
        now,
      ),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.identityUpdateMany).not.toHaveBeenCalled();
  });

  it("activates only this instance's pending identity, then revokes the old number", async () => {
    await confirmWhatsAppLink("inst_1", "id_1", now, now);

    const [activate, revokeOthers] = mocks.identityUpdateMany.mock.calls.map(
      ([arg]) =>
        arg as {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        },
    );
    expect(activate?.where).toMatchObject({
      id: "id_1",
      instanceId: "inst_1",
      kind: "whatsapp",
      status: "pending",
    });
    expect(activate?.data).toEqual({ status: "active", linkedAt: now });
    expect(revokeOthers?.where).toMatchObject({
      instanceId: "inst_1",
      status: "active",
      id: { not: "id_1" },
    });
  });

  it("reports an expired or foreign request as not found", async () => {
    mocks.identityUpdateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      confirmWhatsAppLink("inst_1", "id_1", now, now),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("getWhatsAppLinkState", () => {
  it("is unavailable when WhatsApp isn't configured", async () => {
    mocks.configured.value = false;
    expect(await getWhatsAppLinkState("inst_1", now)).toEqual({
      status: "unavailable",
    });
  });

  it("shows a fresh pending request before the linked number", async () => {
    mocks.identityFindMany.mockResolvedValue([
      {
        id: "id_2",
        status: "pending",
        displayHint: "+44 •••• 999",
        linkedAt: null,
        updatedAt: now,
      },
      {
        id: "id_1",
        status: "active",
        displayHint: "+44 •••• 123",
        linkedAt: now,
        updatedAt: now,
      },
    ]);
    expect(await getWhatsAppLinkState("inst_1", now)).toEqual({
      status: "pending",
      identityId: "id_2",
      displayHint: "+44 •••• 999",
      replacing: "+44 •••• 123",
    });
  });

  it("drops a pending request older than 30 minutes", async () => {
    mocks.identityFindMany.mockResolvedValue([
      {
        id: "id_2",
        status: "pending",
        displayHint: "+44 •••• 999",
        linkedAt: null,
        updatedAt: new Date(now.getTime() - 31 * 60_000),
      },
    ]);
    expect(await getWhatsAppLinkState("inst_1", now)).toEqual({
      status: "unlinked",
    });
  });
});

describe("isFreshSession", () => {
  it("allows exactly 10 minutes", () => {
    expect(isFreshSession(new Date(now.getTime() - 10 * 60_000), now)).toBe(
      true,
    );
    expect(isFreshSession(new Date(now.getTime() - 10 * 60_000 - 1), now)).toBe(
      false,
    );
  });
});
