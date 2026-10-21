import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prep: vi.fn(),
  read: vi.fn(),
  grant: vi.fn(),
  revoke: vi.fn(),
  config: {
    ASSISTANT_BRIEF_ENABLED: "true",
    ASSISTANT_BRIEF_ALLOWED_EMAILS: "owner@example.com",
  },
}));
vi.mock("~/server/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/env", () => ({ env: mocks.config }));
vi.mock("~/server/assistant/prep/get-meeting-prep", () => ({
  getMeetingPrep: mocks.prep,
}));
vi.mock("~/server/assistant/prep/consent", () => ({
  getPrepConsent: mocks.read,
  grantPrepConsent: mocks.grant,
  revokePrepConsent: mocks.revoke,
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

const consent = {
  instanceId: "instance_a",
  currentModel: "house/kimi-k3",
  granted: null,
  active: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.ASSISTANT_BRIEF_ENABLED = "true";
  mocks.config.ASSISTANT_BRIEF_ALLOWED_EMAILS = "owner@example.com";
  mocks.read.mockResolvedValue(consent);
  mocks.grant.mockResolvedValue({
    ...consent,
    active: true,
    granted: { at: "2026-10-21T18:00:00.000Z", model: "house/kimi-k3" },
  });
  mocks.revoke.mockResolvedValue(consent);
  mocks.prep.mockResolvedValue({
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "UTC",
    windowStart: "2026-10-21T00:00:00.000Z",
    windowEnd: "2026-10-22T00:00:00.000Z",
    model: "house/kimi-k3",
    consentGrantedAt: "2026-10-21T18:00:00.000Z",
    events: { status: "ready", notice: null, count: 0 },
    mail: { status: "ready", notice: null, count: 0 },
    modelCalled: false,
    items: [],
    dropped: 0,
    tainted: true,
  });
});

describe("assistant meeting prep procedures", () => {
  it("rejects unauthenticated callers before any read or write", async () => {
    const caller = createCaller({ headers: new Headers(), session: null });
    await expect(caller.getPrepConsent()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      caller.grantPrepConsent({ model: "house/kimi-k3", agree: true }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.revokePrepConsent()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(caller.prepareMeetings()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.grant).not.toHaveBeenCalled();
    expect(mocks.prep).not.toHaveBeenCalled();
  });

  it("enforces the Assistant gate on every prep procedure", async () => {
    const caller = createCaller(context("other@example.com"));
    await expect(caller.getPrepConsent()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.grantPrepConsent({ model: "house/kimi-k3", agree: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.revokePrepConsent()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller.prepareMeetings()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.grant).not.toHaveBeenCalled();
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.prep).not.toHaveBeenCalled();
  });

  it("requires an explicit agreement and derives the user from the session", async () => {
    const caller = createCaller(context());
    await expect(
      // @ts-expect-error the literal is the point: a missing or false agreement is rejected
      caller.grantPrepConsent({ model: "house/kimi-k3", agree: false }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.grant).not.toHaveBeenCalled();
    await expect(
      caller.grantPrepConsent({ model: "house/kimi-k3", agree: true }),
    ).resolves.toMatchObject({ active: true });
    expect(mocks.grant).toHaveBeenCalledExactlyOnceWith(
      "user_a",
      "house/kimi-k3",
    );
    await expect(caller.getPrepConsent()).resolves.toEqual({
      currentModel: "house/kimi-k3",
      granted: null,
      active: false,
    });
    await caller.prepareMeetings();
    expect(mocks.prep).toHaveBeenCalledExactlyOnceWith("user_a");
    await caller.revokePrepConsent();
    expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith("user_a");
  });
});
