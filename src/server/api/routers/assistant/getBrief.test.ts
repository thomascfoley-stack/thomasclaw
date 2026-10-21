import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  brief: vi.fn(),
  config: {
    ASSISTANT_BRIEF_ENABLED: "true",
    ASSISTANT_BRIEF_ALLOWED_EMAILS: "owner@example.com",
  },
}));
vi.mock("~/server/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/env", () => ({ env: mocks.config }));
// The router now also mounts the sources procedures, whose modules build the
// Prisma client at import time; this test never touches a database.
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/assistant/brief/get-brief", () => ({
  getAssistantBrief: mocks.brief,
}));
import { createCallerFactory, type createTRPCContext } from "~/server/api/trpc";
import { assistantRouter } from "./index";

const createCaller = createCallerFactory(assistantRouter);
function context(): Awaited<ReturnType<typeof createTRPCContext>> {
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
        email: "owner@example.com",
        emailVerified: true,
        createdAt: date,
        updatedAt: date,
        username: null,
        displayUsername: null,
      },
    },
  };
}

beforeEach(() => {
  mocks.brief.mockReset();
  mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
  mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
  mocks.brief.mockResolvedValue({
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "UTC",
    windowStart: "2026-10-21T00:00:00.000Z",
    windowEnd: "2026-10-22T00:00:00.000Z",
    mail: { status: "ready", notice: null, items: [] },
    meetings: { status: "ready", notice: null, items: [] },
  });
});

describe("assistant.getBrief", () => {
  it("rejects direct unauthenticated requests before reading private sources", async () => {
    await expect(
      createCaller({ headers: new Headers(), session: null }).getBrief(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.brief).not.toHaveBeenCalled();
  });

  it("enforces the flag, verification and allow-list on the endpoint itself", async () => {
    mocks.config.ASSISTANT_BRIEF_ENABLED = "false";
    await expect(createCaller(context()).getBrief()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
    const unverified = context();
    if (unverified.session) unverified.session.user.emailVerified = false;
    await expect(createCaller(unverified).getBrief()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "other@example.com";
    await expect(createCaller(context()).getBrief()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.brief).not.toHaveBeenCalled();
  });

  it("derives the source owner from the session, with no caller-selected identity", async () => {
    await expect(createCaller(context()).getBrief()).resolves.toMatchObject({
      timezone: "UTC",
    });
    expect(mocks.brief).toHaveBeenCalledExactlyOnceWith("user_a");
  });
});
