// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Ways = {
  email: string;
  username: string | null;
  allowedDomains?: string;
  providers: {
    id: string;
    label: string;
    accounts: { id: string; email: string | null; canDisconnect: boolean }[];
  }[];
};
type Answer = { error: { message?: string } | null };

const mocks = vi.hoisted(() => ({
  query: "",
  ways: undefined as Ways | undefined,
  link: vi.fn<(options: object) => Promise<Answer>>(),
  unlink: vi.fn<(options: object) => Promise<Answer>>(),
  invalidate: vi.fn(() => Promise.resolve()),
  failed: vi.fn(),
  done: vi.fn(),
  scroll: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: { linkSocial: mocks.link, unlinkAccount: mocks.unlink },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      trustclaw: { getSignInWays: { invalidate: mocks.invalidate } },
    }),
    trustclaw: {
      getSignInWays: {
        useQuery: () => ({
          data: mocks.ways,
          isLoading: !mocks.ways,
          error: null,
        }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.failed,
  showSuccessToast: mocks.done,
}));

import { SignInSettings } from "./sign-in-settings";

const google = (...emails: (string | null)[]) => ({
  id: "google",
  label: "Google",
  accounts: emails.map((email, i) => ({
    id: `g${i}`,
    email,
    canDisconnect: true,
  })),
});
const ada = { email: "ada@example.com", username: "ada" };
const ACCOUNT = "/dashboard/settings?tab=account";

function open(ways: Ways | undefined, query = "tab=account") {
  mocks.ways = ways;
  mocks.query = query;
  cleanup();
  render(<SignInSettings />);
}
const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = mocks.scroll;
  mocks.link.mockResolvedValue({ error: null });
  mocks.unlink.mockResolvedValue({ error: null });
});
afterEach(cleanup);

it("offers only what applies", () => {
  open(undefined);
  expect(screen.queryByText("Password")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();

  // The site has no Google sign-in.
  open({ ...ada, providers: [] });
  expect(screen.getByText("username ada")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();

  open({ ...ada, providers: [google()] });
  expect(button("Connect Google")).toBeEnabled();
  expect(document.body).toHaveTextContent(
    "Sign in with Google too. Any Google account will do, whatever its email.",
  );
  expect(mocks.scroll).not.toHaveBeenCalled();

  open({ ...ada, allowedDomains: "@corp.test", providers: [google()] });
  expect(document.body).toHaveTextContent(
    "Sign in with Google too. It takes an account on @corp.test.",
  );

  open({ ...ada, providers: [google("me@gmail.com")] });
  expect(button("Connect Google")).toBeNull();
  expect(button("Disconnect")).toBeEnabled();
  expect(screen.getByText("me@gmail.com")).toBeInTheDocument();

  const only = google(ada.email);
  only.accounts[0]!.canDisconnect = false;
  open({ ...ada, username: null, providers: [only] });
  expect(screen.queryByText("Password")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(
    screen.getByText(
      "You can't sign in with a password, so this stays connected.",
    ),
  ).toBeInTheDocument();
});

it("goes to Google and back to this section", async () => {
  open({ ...ada, providers: [google()] });
  await userEvent.click(screen.getByText("Connect Google"));
  expect(mocks.link).toHaveBeenCalledWith({
    provider: "google",
    callbackURL: `${ACCOUNT}&connected=google`,
    errorCallbackURL: `${ACCOUNT}&connect=google`,
  });
  expect(button("Connect Google")).toBeDisabled();
});

it("can be pressed again when Google didn't open", async () => {
  mocks.link.mockRejectedValue(new Error("offline"));
  open({ ...ada, providers: [google()] });
  await userEvent.click(screen.getByText("Connect Google"));
  await waitFor(() => expect(mocks.failed).toHaveBeenCalled());
  expect(button("Connect Google")).toBeEnabled();
});

it("says how connecting went", () => {
  const back = (query: string, connected = false, allowedDomains = "") => {
    const providers = [connected ? google("me@gmail.com") : google()];
    open({ ...ada, allowedDomains, providers }, `tab=account&${query}`);
    return (screen.queryByRole("alert") ?? screen.queryByRole("status"))
      ?.textContent;
  };
  expect(back("connected=google", true)).toBe(
    "Google is connected. You can sign in with it from now on.",
  );
  expect(mocks.scroll).toHaveBeenCalledTimes(1);
  // Opened again after disconnecting.
  expect(back("connected=google")).toBeUndefined();
  // Sent here to connect one, while another already is.
  expect(back("connect=google", true)).toBeUndefined();
  expect(mocks.scroll).toHaveBeenCalledTimes(3);
  const failed = (code: string, domains?: string) =>
    back(`connect=google&error=${code}`, false, domains);
  // As the way out on the first setup page is called.
  const taken = failed("account_already_linked_to_different_user");
  expect(taken).toContain('"Already use Claw with a password?"');
  // It isn't there while that account has one.
  expect(taken).toContain("Delete its agent");
  expect(failed("unable_to_link_account", "@corp.test")).toContain(
    "It takes a confirmed @corp.test address",
  );
  const other = failed("internal_server_error");
  const known = [
    "access_denied",
    "account_already_linked_to_different_user",
    "unable_to_link_account",
    "state_mismatch",
  ].map((code) => failed(code));
  expect(new Set([...known, other]).size).toBe(5);
  expect(back("error=please_restart_the_process")).toBe(
    failed("state_mismatch"),
  );
});

it("disconnects after asking, and says so when it can't", async () => {
  open({ ...ada, providers: [google("me@gmail.com")] });
  await userEvent.click(screen.getByText("Disconnect"));
  expect(mocks.unlink).not.toHaveBeenCalled();
  const confirm = () =>
    userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await confirm();
  expect(mocks.unlink).toHaveBeenCalledWith({
    providerId: "google",
    accountId: "g0",
  });
  await waitFor(() =>
    expect(mocks.done).toHaveBeenCalledWith("Google disconnected"),
  );
  expect(mocks.invalidate).toHaveBeenCalled();

  mocks.unlink.mockResolvedValue({ error: { message: "Not now" } });
  open({ ...ada, providers: [google("me@gmail.com")] });
  await userEvent.click(screen.getByText("Disconnect"));
  await confirm();
  await waitFor(() => expect(mocks.failed).toHaveBeenCalledWith("Not now"));
});

it("says what the sign-in page does with it after disconnecting", async () => {
  const told = async (ways: Ways) => {
    open(ways);
    await userEvent.click(screen.getAllByText("Disconnect")[0]!);
    return screen.getByRole("alertdialog").textContent;
  };
  expect(await told({ ...ada, providers: [google(ada.email)] })).toContain(
    "You'll sign in with your username and password. Choosing Google on the sign-in page connects it again.",
  );
  const different = await told({ ...ada, providers: [google("me@gmail.com")] });
  expect(different).toContain(
    "To use me@gmail.com again, connect it here. Choosing it on the sign-in page won't open this account, but can start a new one.",
  );
  const unknown = await told({ ...ada, providers: [google(null)] });
  expect(unknown).toContain("To use Google again, connect it here.");
  expect(unknown).not.toContain("sign-in page");
  const two = { ...ada, username: null, providers: [google("a@a.a", "b@b.b")] };
  expect(await told(two)).toContain(
    "You'll sign in with the other account shown here.",
  );
});
