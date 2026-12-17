// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getInstance: { useQuery: () => ({ data: undefined, isLoading: false }) },
      completeOnboarding: {
        useMutation: () => ({ mutateAsync: mocks.complete }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.toast,
  trpcToastOnError: vi.fn(),
}));
vi.mock("./onboarding", () => ({
  Onboarding: (props: { onComplete: () => void; finishing: boolean }) => (
    <button disabled={props.finishing} onClick={props.onComplete}>
      Finish
    </button>
  ),
}));

import { OnboardingClient } from "./onboarding-client";

async function finish() {
  render(
    <OnboardingClient
      hasExistingInstance
      hasOnboardingState={false}
      emptyAccount={null}
    />,
  );
  fireEvent.click(screen.getByRole("button"));
  await act(() => vi.advanceTimersByTimeAsync(0));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal("location", { replace: mocks.replace });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("finishing setup", () => {
  it("loads the app, and stops waiting if it never opens", async () => {
    mocks.complete.mockResolvedValue({ success: true });
    await finish();
    expect(mocks.replace).toHaveBeenCalledWith("/dashboard");
    expect(screen.getByRole("button")).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.getByRole("button")).toBeEnabled();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it("stays in setup when the answers couldn't be saved", async () => {
    mocks.complete.mockRejectedValue(new Error("no"));
    await finish();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toBeEnabled();
  });
});
