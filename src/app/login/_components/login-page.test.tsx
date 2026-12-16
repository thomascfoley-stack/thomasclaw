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
