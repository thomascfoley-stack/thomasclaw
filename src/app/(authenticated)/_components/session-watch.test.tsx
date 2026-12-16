// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  leaveForLogin: vi.fn(),
  leavePage: vi.fn(),
}));
vi.mock("~/clients/auth/react", () => ({
  authClient: { useSession: mocks.useSession },
}));
vi.mock("~/lib/leave-page", () => ({
  leaveForLogin: mocks.leaveForLogin,
  leavePage: mocks.leavePage,
}));

import { SessionWatch } from "./session-watch";

const answer = (userId: string | null, error: Error | null = null) =>
  mocks.useSession.mockReturnValue({
    data: userId && { user: { id: userId } },
    isPending: false,
    error,
  });

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});

afterEach(cleanup);

describe("SessionWatch", () => {
  it("leaves once the person has logged out somewhere else", () => {
    answer("ada");
    const { rerender } = render(<SessionWatch userId="ada" />);
    expect(mocks.leaveForLogin).not.toHaveBeenCalled();
    answer(null);
    rerender(<SessionWatch userId="ada" />);
    expect(mocks.leaveForLogin).toHaveBeenCalled();
  });

  it("stays when the question wasn't answered", () => {
    answer(null, new Error("Failed to fetch"));
    render(<SessionWatch userId="ada" />);
    expect(mocks.leaveForLogin).not.toHaveBeenCalled();
  });

  it("opens the app afresh when somebody else signed in", () => {
    answer("bob");
    render(<SessionWatch userId="ada" />);
    expect(mocks.leavePage).toHaveBeenCalledWith("/dashboard");
  });

  it("keeps drafts for the same person only", () => {
    answer("ada");
    render(<SessionWatch userId="ada" />);
    sessionStorage.setItem("trustclaw-draft:chat", "a private draft");
    cleanup();
    render(<SessionWatch userId="ada" />);
    expect(sessionStorage.getItem("trustclaw-draft:chat")).toBe(
      "a private draft",
    );
    cleanup();
    answer("bob");
    render(<SessionWatch userId="bob" />);
    expect(sessionStorage.getItem("trustclaw-draft:chat")).toBeNull();
  });

  it("starts empty after a log-out, whatever arrived since", () => {
    sessionStorage.setItem("trustclaw-draft:chat", "a private draft");
    answer("bob");
    render(<SessionWatch userId="bob" />);
    expect(sessionStorage.getItem("trustclaw-draft:chat")).toBeNull();
  });
});
