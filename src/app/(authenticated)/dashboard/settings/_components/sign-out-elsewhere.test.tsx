// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revoke: vi.fn<() => Promise<{ error: object | null }>>(),
  disconnect: vi.fn<() => Promise<object>>(),
  failed: vi.fn(),
  done: vi.fn(),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: { revokeOtherSessions: mocks.revoke },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    mcp: {
      disconnectApps: {
        useMutation: () => ({ mutateAsync: mocks.disconnect }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.failed,
  showSuccessToast: mocks.done,
}));

import { SignOutElsewhere } from "./sign-out-elsewhere";

beforeEach(() => {
  vi.resetAllMocks();
  render(<SignOutElsewhere />);
});
afterEach(cleanup);

const press = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

it("asks first, then says it is done", async () => {
  mocks.revoke.mockResolvedValue({ error: null });
  await press("Sign out everywhere else");
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "Apps connected to your memory have to connect again.",
  );
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "A Google or other account connected under Sign-in can still get in",
  );
  await press("Cancel");
  expect(mocks.revoke).not.toHaveBeenCalled();

  await press("Sign out everywhere else");
  await press("Sign out the others");
  await waitFor(() =>
    expect(mocks.done).toHaveBeenCalledWith("Signed out everywhere else"),
  );
  expect(mocks.revoke).toHaveBeenCalledOnce();
  expect(mocks.disconnect).toHaveBeenCalledOnce();
  expect(mocks.disconnect).toHaveBeenCalledAfter(mocks.revoke);
  expect(mocks.failed).not.toHaveBeenCalled();
});

it("says so when it didn't work", async () => {
  mocks.revoke.mockResolvedValueOnce({ error: {} });
  mocks.revoke.mockRejectedValueOnce(new Error("offline"));
  mocks.revoke.mockResolvedValueOnce({ error: null });
  mocks.disconnect.mockRejectedValueOnce(new Error("offline"));
  for (const times of [1, 2, 3]) {
    await press("Sign out everywhere else");
    await press("Sign out the others");
    await waitFor(() => expect(mocks.failed).toHaveBeenCalledTimes(times));
  }
  expect(mocks.disconnect).toHaveBeenCalledOnce();
  expect(mocks.done).not.toHaveBeenCalled();
});
