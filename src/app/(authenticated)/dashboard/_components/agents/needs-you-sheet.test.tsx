// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  fetching: { current: false },
  flags: { current: [] as object[] },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    trustclaw: {
      getNeedsYou: {
        useQuery: () => ({
          data: { flags: mocks.flags.current },
          isLoading: false,
          isFetching: mocks.fetching.current,
          error: null,
          refetch: mocks.refetch,
        }),
      },
      resolveAgentFlag: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));

import { NeedsYouSheet } from "./needs-you-sheet";

const NOTHING = /Nothing is waiting on you/;

afterEach(() => {
  cleanup();
  mocks.flags.current = [];
});

describe("NeedsYouSheet", () => {
  it("looks again when opened, and doesn't claim it is empty meanwhile", async () => {
    const user = userEvent.setup();
    mocks.fetching.current = true;
    const { rerender } = render(
      <NeedsYouSheet count={1} onOpenAgent={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: /Needs you/ }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(NOTHING)).toBeNull();

    mocks.fetching.current = false;
    rerender(<NeedsYouSheet count={1} onOpenAgent={vi.fn()} />);
    expect(screen.getByText(NOTHING)).toBeInTheDocument();
  });

  it("gets out of the way when an agent is opened", async () => {
    const user = userEvent.setup();
    const onOpenAgent = vi.fn();
    mocks.flags.current = [
      {
        id: "flag_1",
        title: "Approve the budget",
        detail: null,
        createdAt: new Date(),
        conversation: {
          id: "conv_lena",
          title: "Lena",
          agentRole: null,
          agentColor: null,
          agentShape: null,
        },
      },
    ];
    render(<NeedsYouSheet count={1} onOpenAgent={onOpenAgent} />);
    await user.click(screen.getByRole("button", { name: /Needs you/ }));
    await user.click(screen.getByRole("button", { name: "Open agent" }));

    expect(onOpenAgent).toHaveBeenCalledWith("conv_lena");
    expect(screen.queryByText("Approve the budget")).toBeNull();
  });
});
