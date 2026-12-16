// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  standup: {
    current: { lockedAt: null as Date | null, lastRunAt: new Date(0) },
  },
  historyInvalidate: vi.fn(),
}));
vi.mock("~/clients/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false }) };
  const ritual = { enabled: true, nextRunAt: null, lastError: null };
  const queries: Record<string, object> = {
    getAgentTeam: {
      useQuery: () => ({
        data: {
          standup: { ...ritual, jobId: "job_standup" },
          review: { ...ritual, jobId: "job_review" },
          roomId: "conv_standup",
          weekKeys: [],
          agents: [],
        },
        isLoading: false,
        error: null,
      }),
    },
    getCronJobs: {
      useQuery: ({ jobId }: { jobId?: string }) => ({
        data:
          jobId === "job_standup"
            ? { items: [mocks.standup.current] }
            : undefined,
      }),
    },
  };
  return {
    trpc: {
      useUtils: () => ({
        trustclaw: new Proxy(
          {},
          {
            get: (_target, name) => ({
              invalidate:
                name === "getHistory" ? mocks.historyInvalidate : vi.fn(),
            }),
          },
        ),
      }),
      trustclaw: new Proxy(
        {},
        { get: (_target, name) => queries[String(name)] ?? mutation },
      ),
    },
  };
});
vi.mock("../use-setup-notices", () => ({ useSetupNotices: () => [] }));

import { TeamSheet } from "./team-sheet";

afterEach(cleanup);

it("brings the standup's post to the open Standup room after the sheet closed", async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const { rerender } = render(<TeamSheet onOpen={onOpen} />);
  await user.click(screen.getByRole("button", { name: /Team/ }));

  mocks.standup.current = { lockedAt: new Date(), lastRunAt: new Date(0) };
  rerender(<TeamSheet onOpen={onOpen} />);
  expect(screen.getByRole("button", { name: "Running" })).toBeDisabled();

  await user.click(
    screen.getByRole("button", { name: "Open the Standup room" }),
  );
  expect(onOpen).toHaveBeenCalledWith("conv_standup");
  expect(mocks.historyInvalidate).not.toHaveBeenCalled();

  mocks.standup.current = { lockedAt: null, lastRunAt: new Date() };
  rerender(<TeamSheet onOpen={onOpen} />);
  expect(mocks.historyInvalidate).toHaveBeenCalledTimes(1);
});
