import { beforeEach, describe, expect, it, vi } from "vitest";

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
import { previewHashOf } from "./draft-content";
import {
  draftResponse,
  fakeLedger,
  resetFakeLedger,
} from "./testing/fake-send-env";

function respond(draft: object, profile = true) {
  mocks.execute.mockImplementation(async (slug) =>
    slug === "GMAIL_GET_PROFILE"
      ? {
          successful: profile,
          data: profile ? { emailAddress: "Me@Example.com" } : {},
          error: profile ? null : "profile unavailable",
        }
      : { successful: true, data: draft, error: null },
  );
}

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
});

describe("getDraftSendView", () => {
  it("reads the draft in full format with read slugs only, from either Composio envelope", async () => {
    for (const wrap of ["response_data", "raw"] as const) {
      respond(draftResponse({ wrap, body: "Line one\nLine two" }));
      const view = await getDraftSendView("user_a", "r-123");
      expect(view).toEqual({
        state: "ready",
        preview: {
          draftId: "r-123",
          from: "me@example.com",
          to: "Sender <sender@example.com>",
          cc: "",
          bcc: "",
          subject: "Re: Project check-in",
          body: "Line one\nLine two",
          formattedCopy: false,
          blocked: null,
          draftUrl:
            "https://mail.google.com/mail/u/?authuser=me%40example.com#drafts/feed01",
          tainted: true,
        },
        previewHash: previewHashOf({
          to: "Sender <sender@example.com>",
          cc: "",
          bcc: "",
          subject: "Re: Project check-in",
          body: "Line one\nLine two",
        }),
        lastFailure: null,
      });
    }
    expect(new Set(mocks.execute.mock.calls.map(([slug]) => slug))).toEqual(
      new Set(["GMAIL_GET_PROFILE", "GMAIL_GET_DRAFT"]),
    );
    expect(mocks.execute).toHaveBeenCalledWith(
      "GMAIL_GET_DRAFT",
      expect.objectContaining({
        userId: "trustclaw_user_a",
        connectedAccountId: "ca_mail_a",
        arguments: { user_id: "me", draft_id: "r-123", format: "full" },
      }),
    );
  });

  it("still previews without the mailbox profile", async () => {
    respond(draftResponse(), false);
    await expect(getDraftSendView("user_a", "r-123")).resolves.toMatchObject({
      state: "ready",
      preview: {
        from: null,
        draftUrl: "https://mail.google.com/mail/u/0/#drafts/feed01",
      },
    });
  });

  it("fails closed on a different draft or a shape it can't read", async () => {
    respond(draftResponse({ id: "r-999" }));
    await expect(getDraftSendView("user_a", "r-123")).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    respond({ response_data: { id: "r-123", message: { snippet: "hi" } } });
    await expect(getDraftSendView("user_a", "r-123")).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
  });

  it("answers sent and unknown drafts from the ledger without touching Gmail", async () => {
    fakeLedger.insert({
      draftId: "r-123",
      status: "sent",
      sentAt: new Date("2026-11-03T12:00:00Z"),
      sentMessageId: "beef02",
    });
    await expect(getDraftSendView("user_a", "r-123")).resolves.toEqual({
      state: "sent",
      sentAt: "2026-11-03T12:00:00.000Z",
      url: "https://mail.google.com/mail/u/0/#sent/beef02",
    });
    fakeLedger.insert({ draftId: "r-456", status: "unknown" });
    await expect(getDraftSendView("user_a", "r-456")).resolves.toMatchObject({
      state: "unknown",
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
