import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getComposioForUser: vi.fn(),
}));
vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: mocks.getComposioForUser,
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getAuthLink } from "./getAuthLink";
import { getToolkits } from "./getToolkits";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;
const caller = createCallerFactory(router({ getAuthLink, getToolkits }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const answer = (status: number, composioUserId: string) => {
  mocks.create.mockRejectedValue(
    Object.assign(new Error("Composio said no"), { status }),
  );
  mocks.getComposioForUser.mockResolvedValue({
    client: { create: mocks.create },
    composioUserId,
  });
  return caller.getToolkits({ limit: 20 });
};

beforeEach(() => vi.resetAllMocks());

describe("getToolkits when Composio turns the key away", () => {
  it("asks for a new key when it is the user's own", async () => {
    await expect(answer(401, "user_1")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "Composio refused your API key. Replace it in Settings.",
    });
  });

  it("asks for it as well when connecting an app", async () => {
    await answer(403, "user_1").catch(() => undefined);
    await expect(caller.getAuthLink({ toolkit: "gmail" })).rejects.toThrow(
      "Composio refused your API key",
    );
  });

  it("doesn't blame the user's key for the site's key or an outage", async () => {
    const other = { code: "INTERNAL_SERVER_ERROR" };
    await expect(answer(401, "trustclaw_user_1")).rejects.toMatchObject(other);
    await expect(answer(503, "user_1")).rejects.toMatchObject(other);
  });
});

it("only names logos the browser will load", async () => {
  const logos = ["https://logos.composio.dev/api/gmail", undefined].concat(
    "https://cdn.example/slack.svg",
    "http://logos.composio.dev/api/x",
    "https://logos.composio.dev.evil.example/x.svg",
  );
  const items = logos.map((logo, i) => ({
    slug: `app${i}`,
    name: "App",
    logo,
  }));
  mocks.getComposioForUser.mockResolvedValue({
    client: { create: async () => ({ toolkits: async () => ({ items }) }) },
    composioUserId: "user_1",
  });
  const answered = await caller.getToolkits({ limit: 20 });
  expect(answered.items.map(({ logo }) => logo)).toEqual([
    "https://logos.composio.dev/api/gmail",
    "https://logos.composio.dev/api/app1",
    "https://logos.composio.dev/api/app2",
    "https://logos.composio.dev/api/app3",
    "https://logos.composio.dev/api/app4",
  ]);
});
