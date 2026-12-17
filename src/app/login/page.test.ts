import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn<() => { passwordSignUpDisabled: boolean }>(),
  session: vi.fn<() => Promise<object | null>>(),
  redirect: vi.fn<(path: string) => never>(),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.session } },
  loginGateConfig: mocks.gate,
  signupRestrictionMessage: () => "",
}));
vi.mock("~/server/clients/db", () => ({
  db: { user: { count: () => Promise.resolve(3) } },
}));
vi.mock("./_components/login-page", () => ({ LoginPage: () => null }));

import Page, { generateMetadata } from "./page";

const open = async (search: {
  tab?: string;
  next?: string;
  error?: string;
}) => {
  const page = await Page({ searchParams: Promise.resolve(search) });
  return (page.props as { defaultTab?: string }).defaultTab;
};
const invite = "/dashboard/office/join/join_abc";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(null);
  mocks.gate.mockReturnValue({ passwordSignUpDisabled: false });
});

it("opens on Register for an invite to a space", async () => {
  expect(await open({ next: invite })).toBe("register");
  const metadata = await generateMetadata({
    searchParams: Promise.resolve({ next: invite }),
  });
  expect(metadata.title).toBe("Create account");
  expect(await open({ next: "/dashboard/settings" })).toBeUndefined();
  expect(await open({ next: `//evil.example${invite}` })).toBeUndefined();
  expect(await open({ next: invite, tab: "login" })).toBeUndefined();
});

it("opens on signing in where nobody can register", async () => {
  mocks.gate.mockReturnValue({ passwordSignUpDisabled: true });
  expect(await open({ next: invite })).toBeUndefined();
});

it("takes somebody who is signed in straight to the invite", async () => {
  mocks.session.mockResolvedValue({ user: {} });
  mocks.redirect.mockImplementation(() => {
    throw new Error("redirected");
  });
  await expect(open({ next: invite })).rejects.toThrow("redirected");
  expect(mocks.redirect).toHaveBeenCalledWith(invite);
});

it("takes somebody whose way back from Google got lost to Settings", async () => {
  mocks.session.mockResolvedValue({ user: {} });
  mocks.redirect.mockImplementation(() => {
    throw new Error("redirected");
  });
  for (const error of ["state_mismatch", "please_restart_the_process"]) {
    await expect(open({ error })).rejects.toThrow("redirected");
    expect(mocks.redirect).toHaveBeenLastCalledWith(
      `/dashboard/settings?tab=account&error=${error}`,
    );
  }
  await expect(open({ error: "access_denied" })).rejects.toThrow("redirected");
  expect(mocks.redirect).toHaveBeenLastCalledWith("/dashboard");
});
