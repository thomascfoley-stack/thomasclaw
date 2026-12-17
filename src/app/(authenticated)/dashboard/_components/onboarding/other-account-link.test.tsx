// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  remove: vi.fn<() => Promise<object>>(),
  leave: vi.fn<(to: string) => void>(),
}));
vi.mock("../log-out", () => ({ leaveSignedOut: mocks.leave }));
vi.mock("~/clients/trpc", () => {
  const useMutation = () => ({ mutateAsync: vi.fn(() => Promise.resolve()) });
  return {
    trpc: {
      useUtils: () => ({}),
      trustclaw: {
        getStatus: { useQuery: () => ({ data: undefined }) },
        createInstance: { useMutation },
        saveOnboardingState: { useMutation },
        removeEmptyAccount: {
          useMutation: () => ({ mutateAsync: mocks.remove }),
        },
      },
    },
  };
});
vi.mock("./onboarding-claw-logo", () => ({ OnboardingClawLogo: () => null }));
vi.mock("./model-step", () => ({ ModelStep: () => null }));
vi.mock("./integrations-step", () => ({ IntegrationsStep: () => null }));
vi.mock("./telegram-step", () => ({ TelegramStep: () => null }));

import { Onboarding } from "./onboarding";

const LINK = "Already use Claw with a password?";

function open(props: Partial<Parameters<typeof Onboarding>[0]> = {}) {
  cleanup();
  render(
    <Onboarding
      onComplete={vi.fn()}
      finishing={false}
      emptyAccount="google"
      {...props}
    />,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.remove.mockResolvedValue({ success: true });
});
afterEach(cleanup);

it("is on the first page an empty account that Google made sees, only", async () => {
  open();
  expect(screen.getByText(LINK)).toBeInTheDocument();
  await userEvent.type(screen.getByRole("textbox"), "Luna{Enter}");
  await waitFor(() => expect(screen.queryByText(LINK)).toBeNull());

  // Setup opens where it was left.
  const answers = {
    name: "Luna",
    writingStyle: null,
    funWritingStyle: null,
    personality: null,
    emoji: null,
    lore: "",
  };
  open({ savedState: { ...answers, currentStep: "lore" } });
  expect(screen.getByText(LINK)).toBeInTheDocument();
  await userEvent.click(screen.getByText("Back"));
  await waitFor(() => expect(screen.queryByText(LINK)).toBeNull());

  open({ hasExistingInstance: true });
  expect(screen.queryByText(LINK)).toBeNull();
  open({ emptyAccount: null });
  expect(screen.queryByText(LINK)).toBeNull();
});

it("asks, removes the account and goes to sign in and connect Google", async () => {
  open();
  await userEvent.click(screen.getByText(LINK));
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "Sign in with your username and password next, then connect Google in Settings, under Account.",
  );
  expect(mocks.remove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("Remove this account"));
  expect(mocks.remove).toHaveBeenCalledTimes(1);
  expect(mocks.leave).toHaveBeenCalledWith(
    `/login?next=${encodeURIComponent("/dashboard/settings?tab=account&connect=google")}`,
  );
});

it("stays when the account wasn't removed", async () => {
  mocks.remove.mockRejectedValue(new Error("no"));
  open();
  await userEvent.click(screen.getByText(LINK));
  await userEvent.click(screen.getByText("Remove this account"));
  expect(mocks.leave).not.toHaveBeenCalled();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
});
