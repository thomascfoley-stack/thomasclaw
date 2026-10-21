import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  recall: vi.fn(),
  correct: vi.fn(),
  forget: vi.fn(),
  config: {
    ASSISTANT_BRIEF_ENABLED: "true",
    ASSISTANT_BRIEF_ALLOWED_EMAILS: "owner@example.com",
  },
}));
vi.mock("~/server/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/env", () => ({ env: mocks.config }));
vi.mock("~/server/assistant/memory/memory-service", () => ({
  saveAssistantMemory: mocks.save,
  recallAssistantMemories: mocks.recall,
  correctAssistantMemory: mocks.correct,
  forgetAssistantMemory: mocks.forget,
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

const item = {
  id: "mem_1",
  text: "x",
  bucket: "general",
  relevance: null,
  provenance: null,
  tainted: true as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
  mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
  const verification = {
    status: "verified",
    present: true,
    staleHits: 0,
    notice: null,
  };
  mocks.save.mockResolvedValue({ item, verification });
  mocks.correct.mockResolvedValue({ item, verification });
  mocks.recall.mockResolvedValue({
    query: "x",
    recalledAt: "2026-10-21T18:00:00.000Z",
    items: [item],
    unbound: 0,
  });
  mocks.forget.mockResolvedValue({
    id: "mem_1",
    forgotten: true,
    verification: {
      status: "gone",
      residualHits: 0,
      residualRelations: 0,
      notice: null,
    },
  });
});

describe("assistant memory procedures", () => {
  it("rejects unauthenticated and ungated callers before touching memory", async () => {
    for (const caller of [
      createCaller({ headers: new Headers(), session: null }),
      createCaller(context("other@example.com")),
    ]) {
      await expect(caller.saveMemory({ text: "x" })).rejects.toMatchObject({
        code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) as string,
      });
      await expect(caller.recallMemories({ query: "x" })).rejects.toMatchObject(
        {
          code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) as string,
        },
      );
      await expect(
        caller.correctMemory({ id: "mem_1", text: "y", confirm: true }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) as string,
      });
      await expect(
        caller.forgetMemory({ id: "mem_1", confirm: true }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) as string,
      });
    }
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.recall).not.toHaveBeenCalled();
    expect(mocks.correct).not.toHaveBeenCalled();
    expect(mocks.forget).not.toHaveBeenCalled();
  });

  it("binds correct and forget to the exact id the user chose, with explicit confirmation", async () => {
    const caller = createCaller(context());
    await expect(
      // @ts-expect-error the confirmation literal is the contract
      caller.forgetMemory({ id: "mem_1", confirm: false }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.forgetMemory({ id: "../x", confirm: true }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      caller.correctMemory({ id: "mem_1", text: "   ", confirm: true }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.forget).not.toHaveBeenCalled();
    expect(mocks.correct).not.toHaveBeenCalled();

    await caller.forgetMemory({ id: "mem_1", text: "old", confirm: true });
    expect(mocks.forget).toHaveBeenCalledExactlyOnceWith("user_a", {
      id: "mem_1",
      text: "old",
      confirm: true,
    });
    await caller.correctMemory({
      id: "mem_1",
      text: "y",
      previousText: "old",
      confirm: true,
    });
    expect(mocks.correct).toHaveBeenCalledExactlyOnceWith("user_a", {
      id: "mem_1",
      text: "y",
      previousText: "old",
      confirm: true,
    });
    await caller.saveMemory({ text: " remember this " });
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith("user_a", {
      text: "remember this",
    });
    await caller.recallMemories({ query: "this" });
    expect(mocks.recall).toHaveBeenCalledExactlyOnceWith("user_a", {
      query: "this",
      limit: 5,
    });
  });
});
