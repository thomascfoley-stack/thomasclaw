// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runOnce: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      trustclaw: {
        getCronJobs: { invalidate: vi.fn() },
        getAgentWork: { invalidate: vi.fn() },
        getAutoRuns: { invalidate: vi.fn() },
      },
    }),
    trustclaw: {
      runCronJobOnce: {
        useMutation: ({ onSuccess }: { onSuccess: (job: object) => void }) => ({
          isPending: false,
          mutateAsync: async (input: object) => {
            mocks.runOnce(input);
            onSuccess({ expression: "2027-12-20T15:30:00", enabled: true });
          },
        }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showSuccessToast: mocks.toast,
  trpcToastOnError: vi.fn(),
}));

import { OnlyOnceButton } from "./only-once-button";

afterEach(cleanup);

describe("OnlyOnceButton", () => {
  it("sets a yearly task to run once and says when", async () => {
    render(
      <OnlyOnceButton
        jobId="job_1"
        expression="30 15 20 12 *"
        disabled={false}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Only once" }));
    expect(mocks.runOnce).toHaveBeenCalledWith({ jobId: "job_1" });
    expect(mocks.toast).toHaveBeenCalledWith(
      "Runs once, on Dec 20, 2027 at 3:30 PM, then turns off.",
    );
  });

  it.each(["0 9 * * 1", "0 9 * * *", "2027-12-20T15:30:00"])(
    "isn't offered for %s",
    (expression) => {
      render(
        <OnlyOnceButton jobId="job_1" expression={expression} disabled={false} />,
      );
      expect(screen.queryByRole("button")).toBeNull();
    },
  );
});
