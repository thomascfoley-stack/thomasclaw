// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resetPassword: vi.fn(),
  showErrorToast: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("token=abc"),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: { resetPassword: mocks.resetPassword },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.showErrorToast,
  showSuccessToast: vi.fn(),
}));

import { ResetPasswordForm } from "./reset-password-form";

function submit() {
  render(<ResetPasswordForm />);
  for (const label of ["New password", "Confirm new password"]) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: "a-new-password" },
    });
  }
  fireEvent.click(screen.getByRole("button", { name: "Update password" }));
}

beforeEach(() => vi.resetAllMocks());

describe("ResetPasswordForm", () => {
  it("says when the link no longer works and offers a way back", async () => {
    mocks.resetPassword.mockResolvedValue({
      error: { code: "INVALID_TOKEN", message: "Invalid token" },
    });
    submit();
    expect(await screen.findByText(/invalid or has expired/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to login" })).toBeTruthy();
  });

  it("can be used again after any other refusal", async () => {
    mocks.resetPassword.mockResolvedValue({
      error: { code: "PASSWORD_TOO_LONG", message: "Password too long" },
    });
    submit();
    const button = await screen.findByRole("button", {
      name: "Update password",
    });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(mocks.showErrorToast).toHaveBeenCalledWith("Password too long");
  });
});
