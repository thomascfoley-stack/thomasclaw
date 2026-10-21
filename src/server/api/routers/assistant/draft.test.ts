import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  config: {
    ASSISTANT_BRIEF_ENABLED: "true",
    ASSISTANT_BRIEF_ALLOWED_EMAILS: "owner@example.com",
    ASSISTANT_DRAFTS_ENABLED: "true",
  },
}));
vi.mock("~/server/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/env", () => ({ env: mocks.config }));
vi.mock("~/server/assistant/draft/create-reply-draft", () => ({
  createReplyDraft: mocks.create,
}));
import { createCallerFactory, type createTRPCContext } from "~/server/api/trpc";
import { assistantRouter } from "./index";

const createCaller = createCallerFactory(assistantRouter);
function context(
  email = "owner@example.com",
): Awaited<ReturnType<typeof createTRPCContext>> {
  const date = new Date("2026-10-21T18:00:00Z");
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
  messageId: "abc123",
  subject: "Re: hi",
  body: "Thanks",
  confirm: true as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
  mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
  mocks.config.ASSISTANT_DRAFTS_ENABLED = "true";
  mocks.create.mockResolvedValue({
    outcome: "unknown",
    notice: "synthetic",
    tainted: true,
  });
});

describe("assistant.createReplyDraft", () => {
  it("rejects unauthenticated and ungated callers before any write", async () => {
    await expect(
      createCaller({ headers: new Headers(), session: null }).createReplyDraft(
        input,
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      createCaller(context("other@example.com")).createReplyDraft(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.config.ASSISTANT_BRIEF_ENABLED = "false";
    await expect(
      createCaller(context()).createReplyDraft(input),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    // The brief gate alone is not enough: the write has its own flag.
    mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
    mocks.config.ASSISTANT_DRAFTS_ENABLED = "false";
    await expect(
      createCaller(context()).createReplyDraft(input),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    mocks.config.ASSISTANT_DRAFTS_ENABLED = undefined as unknown as string;
    await expect(
      createCaller(context()).createReplyDraft(input),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("requires the explicit confirmation and a Gmail message id, and binds the user to the session", async () => {
    const caller = createCaller(context());
    await expect(
      // @ts-expect-error the confirmation literal is the contract
      caller.createReplyDraft({ ...input, confirm: false }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.createReplyDraft({ ...input, messageId: "../not-an-id" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.createReplyDraft({ ...input, body: "   " }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(mocks.create).not.toHaveBeenCalled();
    await expect(caller.createReplyDraft(input)).resolves.toMatchObject({
      outcome: "unknown",
    });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith("user_a", input);
  });
});
