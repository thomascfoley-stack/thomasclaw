import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  view: vi.fn(),
  findConversation: vi.fn(),
  config: {
    ASSISTANT_BRIEF_ENABLED: "true" as string | undefined,
    ASSISTANT_BRIEF_ALLOWED_EMAILS: "owner@example.com" as string | undefined,
    ASSISTANT_DRAFTS_ENABLED: "true" as string | undefined,
    ASSISTANT_SENDS_ENABLED: "true" as string | undefined,
  },
}));
vi.mock("~/server/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findFirst: mocks.findConversation } },
}));
vi.mock("~/env", () => ({ env: mocks.config }));
vi.mock("~/server/assistant/send/send-draft", () => ({
  sendAssistantDraft: mocks.send,
}));
vi.mock("~/server/assistant/send/draft-preview", () => ({
  getDraftSendView: mocks.view,
}));
import { createCallerFactory, type createTRPCContext } from "~/server/api/trpc";
import { assistantRouter } from "./index";

const createCaller = createCallerFactory(assistantRouter);
function context(
  email = "owner@example.com",
): Awaited<ReturnType<typeof createTRPCContext>> {
  const date = new Date("2026-11-03T18:00:00Z");
  return {
    headers: new Headers(),
    session: {
      session: {
        id: "session_a",
        userId: "user_a",
        token: "synthetic-token",
        expiresAt: date,
        createdAt: date,
        updatedAt: date,
      },
      user: {
        id: "user_a",
        name: "Owner",
        email,
        emailVerified: true,
        createdAt: date,
        updatedAt: date,
        username: null,
        displayUsername: null,
      },
    },
  };
}

const input = {
  draftId: "r-123",
  previewHash: "a".repeat(64),
  confirm: true as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
  mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
  mocks.config.ASSISTANT_DRAFTS_ENABLED = "true";
  mocks.config.ASSISTANT_SENDS_ENABLED = "true";
  mocks.send.mockResolvedValue({
    outcome: "failed",
    notice: "synthetic",
  });
  mocks.view.mockResolvedValue({
    state: "sending",
    since: "2026-11-03T18:00:00.000Z",
  });
});

describe("assistant.send", () => {
  it("refuses unauthenticated callers and every gate that is off, before any Gmail work", async () => {
    await expect(
      createCaller({ headers: new Headers(), session: null }).send.sendDraft(
        input,
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      createCaller(context("other@example.com")).send.sendDraft(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const flag of [
      "ASSISTANT_SENDS_ENABLED",
      "ASSISTANT_DRAFTS_ENABLED",
      "ASSISTANT_BRIEF_ENABLED",
    ] as const) {
      mocks.config[flag] = "false";
      await expect(
        createCaller(context()).send.sendDraft(input),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        createCaller(context()).send.getView({ draftId: "r-123" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      mocks.config[flag] = "true";
    }
    mocks.config.ASSISTANT_SENDS_ENABLED = undefined;
    await expect(
      createCaller(context()).send.sendDraft(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it("requires the confirmation, a draft id and a preview hash, and binds the session user", async () => {
    const caller = createCaller(context());
    await expect(
      // @ts-expect-error the confirmation literal is the contract
      caller.send.sendDraft({ ...input, confirm: false }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.send.sendDraft({ ...input, draftId: "../not-a-draft" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.send.sendDraft({ ...input, previewHash: "short" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.send).not.toHaveBeenCalled();

    await expect(caller.send.sendDraft(input)).resolves.toMatchObject({
      outcome: "failed",
    });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith("user_a", input);
    await expect(
      caller.send.getView({ draftId: "r-123" }),
    ).resolves.toMatchObject({ state: "sending" });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("user_a", "r-123");
  });

  it("shows the Send button only in the caller's own Assistant thread, behind the gate", async () => {
    const caller = createCaller(context());
    mocks.findConversation.mockResolvedValue({ id: "conv_a" });
    await expect(
      caller.send.getAccess({ conversationId: "conv_a" }),
    ).resolves.toEqual({ enabled: true });
    expect(mocks.findConversation).toHaveBeenCalledWith({
      where: {
        id: "conv_a",
        kind: "assistant",
        instance: { userId: "user_a" },
      },
      select: { id: true },
    });

    mocks.findConversation.mockResolvedValue(null);
    await expect(
      caller.send.getAccess({ conversationId: "conv_chat" }),
    ).resolves.toEqual({ enabled: false });

    mocks.findConversation.mockClear();
    mocks.config.ASSISTANT_SENDS_ENABLED = "false";
    await expect(
      caller.send.getAccess({ conversationId: "conv_a" }),
    ).resolves.toEqual({ enabled: false });
    expect(mocks.findConversation).not.toHaveBeenCalled();
  });
});
