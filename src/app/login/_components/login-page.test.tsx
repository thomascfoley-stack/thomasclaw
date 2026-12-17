// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  signUp: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: {
    signIn: { username: mocks.signIn },
    signUp: { email: mocks.signUp },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.toast,
}));

import { LoginPage } from "./login-page";

async function signIn(next?: string, username = "ada") {
  const user = userEvent.setup();
  render(<LoginPage next={next} />);
  await user.type(screen.getByLabelText("Username"), username);
  await user.type(screen.getByLabelText("Password"), "test-password");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(mocks.signIn).toHaveBeenCalled());
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.signIn.mockResolvedValue({ error: null });
  vi.stubGlobal("location", {
    origin: "https://claw.example",
    replace: mocks.replace,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("signing in", () => {
  // The router would show what it kept from before sign-in.
  it("loads the next page from scratch", async () => {
    await signIn("/dashboard/settings?tab=models");
    expect(mocks.replace).toHaveBeenCalledWith(
      "https://claw.example/dashboard/settings?tab=models",
    );
  });

  it("never leaves the site", async () => {
    await signIn("/\\evil.example/dashboard");
    expect(mocks.replace).toHaveBeenCalledWith(
      "https://claw.example/dashboard",
    );
  });

  it("stays here when the password is wrong", async () => {
    mocks.signIn.mockResolvedValue({ error: { message: "Wrong password" } });
    await signIn();
    expect(mocks.toast).toHaveBeenCalledWith("Wrong password");
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("ignores the space a phone adds after the username", async () => {
    await signIn(undefined, "ada ");
    expect(mocks.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ username: "ada" }),
    );
  });
});

describe("registering", () => {
  it("shows what is wrong without the server's field names", async () => {
    mocks.signUp.mockResolvedValue({
      error: { message: "[body.email] Invalid email address" },
    });
    const user = userEvent.setup();
    render(<LoginPage defaultTab="register" />);
    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.type(screen.getByLabelText("Email"), "x@y");
    await user.type(screen.getByLabelText("Username"), "ada ");
    await user.type(screen.getByLabelText("Password"), "test-password");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith("Invalid email address"),
    );
    expect(mocks.signUp.mock.calls[0]?.[0]).toMatchObject({ username: "ada" });
  });
});

describe("coming back from Google without getting in", () => {
  const told = (props: Parameters<typeof LoginPage>[0]) => {
    render(<LoginPage googleEnabled {...props} />);
    const text = document.body.textContent;
    cleanup();
    return text;
  };

  it("says how to connect Google to an account with a password", () => {
    const errorCode = "unable_to_link_account";
    const advice =
      "Sign in with those, then connect Google in Settings, under Account.";
    expect(told({ errorCode })).toContain(advice);
    expect(told({ errorCode, allowedDomainsLabel: "@corp.test" })).toContain(
      advice,
    );
    // Where passwords are off there is no signing in with one first.
    expect(
      told({
        errorCode,
        allowedDomainsLabel: "@corp.test",
        passwordSignUpDisabled: true,
      }),
    ).toContain("Sign-in is limited to @corp.test accounts.");
  });

  it("says who can help when somebody else used the address", () => {
    render(<LoginPage googleEnabled errorCode="unable_to_link_account" />);
    expect(document.body).toHaveTextContent(
      "If you didn't make that account, write to the contact on the privacy page.",
    );
    expect(screen.getByRole("link", { name: "privacy page" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(document.body).not.toHaveTextContent("@");
  });

  it("says to try again when it took too long", () => {
    expect(told({ errorCode: "please_restart_the_process" })).toContain(
      "That took too long or was started twice. Try again.",
    );
  });

  it("says what is missing when Google hasn't confirmed the address", () => {
    const errorCode = "unverified_email";
    const advice = "That account's email isn't confirmed yet";
    expect(told({ errorCode })).toContain(advice);
    expect(told({ errorCode, allowedDomainsLabel: "@corp.test" })).toContain(
      advice,
    );
    // Under the domain lock it is a Google account outside the company's.
    expect(
      told({
        errorCode,
        allowedDomainsLabel: "@corp.test",
        passwordSignUpDisabled: true,
      }),
    ).toContain("Sign-in is limited to @corp.test accounts.");
  });
});

describe("after leaving an empty account that Google made", () => {
  const next = "/dashboard/settings?tab=account&connect=google";
  const google = () =>
    screen.queryByRole("button", { name: "Continue with Google" });

  it("says how to go on, without the button that makes another", () => {
    render(<LoginPage googleEnabled next={next} />);
    expect(document.body).toHaveTextContent(
      "Sign in with your username and password, then connect Google in Settings.",
    );
    expect(google()).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
    cleanup();

    render(<LoginPage googleEnabled vercelEnabled next={next} />);
    expect(google()).toBeNull();
    expect(screen.getByText("Continue with Vercel")).toBeInTheDocument();
    expect(screen.getByText("or")).toBeInTheDocument();
  });

  it("is as usual everywhere else", () => {
    for (const props of [
      { next: "/dashboard/settings?tab=account" },
      // Signed out later, with Google connected.
      { next: "/dashboard/settings?tab=account&connected=google" },
      // Nobody has a password here.
      { next, ssoOnly: true },
    ]) {
      render(<LoginPage googleEnabled {...props} />);
      expect(google()).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("then connect");
      cleanup();
    }
  });
});
