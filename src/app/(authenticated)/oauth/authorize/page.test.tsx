import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hydra: false }));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ host: "claw.example" })),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: { mcp: { authorize: { useMutation: () => ({}) } } },
}));
vi.mock("~/server/auth", () => ({
  auth: {
    api: {
      getSession: () =>
        Promise.resolve({ user: { email: "ana@example.test" } }),
    },
  },
}));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => mocks.hydra,
}));
vi.mock("~/server/api/routers/trustclaw/agent/tools/hydra-search", () => ({
  searchEverything: vi.fn(),
}));
vi.mock("~/server/company/access", () => ({
  companyName: () => "Example",
  isCompanyMember: () => false,
}));
vi.mock("~/server/mcp/authorize-request", () => ({
  checkAuthorizeRequest: () =>
    Promise.resolve({
      ok: true,
      request: {
        clientName: "Claude",
        redirectUri: "https://claude.ai/callback",
      },
    }),
}));

import OAuthAuthorizePage from "./page";

const page = async () =>
  renderToStaticMarkup(
    await OAuthAuthorizePage({
      searchParams: Promise.resolve({
        response_type: "code",
        client_id: "client",
        redirect_uri: "https://claude.ai/callback",
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      }),
    }),
  );

beforeEach(() => {
  mocks.hydra = false;
});

// The person decides by this list.
it("promises an app only what this site can search", async () => {
  const html = await page();
  expect(html).toContain("Search your knowledge: uploaded files, saved links,");
  expect(html).not.toMatch(/synced|Slack|meeting/);
  mocks.hydra = true;
  expect(await page()).toContain("synced email, calendar, Slack");
});
